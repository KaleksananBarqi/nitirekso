import { beforeEach, afterEach, describe, expect, it } from "vitest";
import worker, { type Env } from "./index";
import { McpRelaySession } from "./relay-do";

interface RecordedClose {
  code?: number;
  reason?: string;
}

class FakeWebSocket {
  readonly sent: string[] = [];
  readonly closes: RecordedClose[] = [];
  closed = false;
  private attachment: unknown = null;
  peer: FakeWebSocket | null = null;
  onMessage?: (data: string | ArrayBuffer) => void;

  send(data: string | ArrayBuffer): void {
    if (this.closed) {
      throw new Error("WebSocket is closed");
    }
    if (typeof data === "string") {
      this.sent.push(data);
    }
    if (this.peer && !this.peer.closed) {
      this.peer.onMessage?.(data);
    }
  }

  close(code?: number, reason?: string): void {
    if (this.closed) return;
    this.closed = true;
    this.closes.push({ code, reason });
    if (this.peer && !this.peer.closed) {
      this.peer.closed = true;
      this.peer.closes.push({ code, reason });
    }
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return this.attachment === null ? null : structuredClone(this.attachment);
  }
}

class FakeWebSocketRequestResponsePair {
  constructor(
    public readonly request: string,
    public readonly response: string,
  ) {}
}

class FakeDurableObjectState {
  readonly accepted: FakeWebSocket[] = [];
  autoResponse: FakeWebSocketRequestResponsePair | null = null;
  storagePutCalls = 0;
  readonly storage: DurableObjectStorage;
  private instance: McpRelaySession | null = null;

  constructor(private readonly name: string) {
    const self = this;
    this.storage = {
      async put() {
        self.storagePutCalls += 1;
        throw new Error("Zero-storage violation: storage.put must never be called");
      },
      async get() {
        return undefined;
      },
      async delete() {
        return false;
      },
      async list() {
        return new Map();
      },
    } as unknown as DurableObjectStorage;
  }

  bindInstance(instance: McpRelaySession): void {
    this.instance = instance;
  }

  acceptWebSocket(ws: WebSocket): void {
    const fakeWs = ws as unknown as FakeWebSocket;
    this.accepted.push(fakeWs);
    fakeWs.onMessage = (data) => {
      if (data === this.autoResponse?.request) {
        // Simulasi auto-response Cloudflare tanpa membangunkan DO.
        if (fakeWs.peer && !fakeWs.peer.closed) {
          fakeWs.peer.onMessage?.(this.autoResponse.response);
        }
        return;
      }
      void this.instance?.webSocketMessage(ws, data);
    };
  }

  getWebSockets(): WebSocket[] {
    return this.accepted.filter((ws) => !ws.closed) as unknown as WebSocket[];
  }

  setWebSocketAutoResponse(pair?: WebSocketRequestResponsePair): void {
    this.autoResponse = pair
      ? (pair as unknown as FakeWebSocketRequestResponsePair)
      : null;
  }

  get id(): DurableObjectId {
    return {
      toString: () => `do-${this.name}`,
      equals: (other: DurableObjectId) => other.toString() === `do-${this.name}`,
      name: this.name,
    };
  }

  getName(): string {
    return this.name;
  }
}

interface RelayHarness {
  env: Env;
  wakeCalls: number;
  getState(relayId: string): FakeDurableObjectState | undefined;
  getInstance(relayId: string): McpRelaySession | undefined;
  totalStoragePutCalls(): number;
}

function createHarness(envOverrides: Partial<Env> = {}): RelayHarness {
  const states = new Map<string, FakeDurableObjectState>();
  const instances = new Map<string, McpRelaySession>();
  const harness: RelayHarness = {
    env: undefined as unknown as Env,
    wakeCalls: 0,
    getState: (relayId) => states.get(relayId),
    getInstance: (relayId) => instances.get(relayId),
    totalStoragePutCalls: () => {
      let total = 0;
      for (const state of states.values()) {
        total += state.storagePutCalls;
      }
      return total;
    },
  };

  const namespace = {
    idFromName(name: string): DurableObjectId {
      return {
        toString: () => `do-${name}`,
        equals: (other: DurableObjectId) => other.toString() === `do-${name}`,
        name,
      };
    },
    get(id: DurableObjectId): DurableObjectStub {
      const name = id.name ?? id.toString().replace(/^do-/, "");
      return {
        id,
        name,
        async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
          harness.wakeCalls += 1;
          let state = states.get(name);
          let instance = instances.get(name);
          if (!state || !instance) {
            state = new FakeDurableObjectState(name);
            instance = new McpRelaySession(
              state as unknown as DurableObjectState,
              harness.env,
            );
            state.bindInstance(instance);
            states.set(name, state);
            instances.set(name, instance);
          }
          const req = input instanceof Request ? input : new Request(input, init);
          return instance.fetch(req);
        },
      } as unknown as DurableObjectStub;
    },
  } as unknown as DurableObjectNamespace;

  harness.env = {
    MCP_RELAY_DO: namespace,
    ...envOverrides,
  };

  return harness;
}

const NativeResponse = globalThis.Response;
const NativeWebSocketPair = (globalThis as Record<string, unknown>).WebSocketPair;
const NativeAutoResponsePair = (globalThis as Record<string, unknown>)
  .WebSocketRequestResponsePair;

function installCloudflareGlobals(): void {
  // Node.js undici menolak Response dengan status 101; stub hanya untuk upgrade WebSocket.
  class WorkerCompatibleResponse extends NativeResponse {
    override readonly webSocket: WebSocket | null = null;

    constructor(body?: BodyInit | null, init?: ResponseInit) {
      if (init?.status === 101) {
        super(null, { ...init, status: 200 });
        Object.defineProperty(this, "status", { value: 101 });
        Object.defineProperty(this, "ok", { value: false });
        this.webSocket = (init as { webSocket?: WebSocket | null }).webSocket ?? null;
        return;
      }
      super(body, init);
    }
  }

  class FakeWebSocketPair {
    0: FakeWebSocket;
    1: FakeWebSocket;
    constructor() {
      const client = new FakeWebSocket();
      const server = new FakeWebSocket();
      client.peer = server;
      server.peer = client;
      this[0] = client;
      this[1] = server;
    }
  }

  Object.defineProperty(globalThis, "Response", {
    value: WorkerCompatibleResponse,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "WebSocketPair", {
    value: FakeWebSocketPair,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "WebSocketRequestResponsePair", {
    value: FakeWebSocketRequestResponsePair,
    configurable: true,
    writable: true,
  });
}

function restoreGlobals(): void {
  Object.defineProperty(globalThis, "Response", {
    value: NativeResponse,
    configurable: true,
    writable: true,
  });
  if (NativeWebSocketPair === undefined) {
    delete (globalThis as Record<string, unknown>).WebSocketPair;
  } else {
    Object.defineProperty(globalThis, "WebSocketPair", {
      value: NativeWebSocketPair,
      configurable: true,
      writable: true,
    });
  }
  if (NativeAutoResponsePair === undefined) {
    delete (globalThis as Record<string, unknown>).WebSocketRequestResponsePair;
  } else {
    Object.defineProperty(globalThis, "WebSocketRequestResponsePair", {
      value: NativeAutoResponsePair,
      configurable: true,
      writable: true,
    });
  }
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getClientSocket(res: Response): FakeWebSocket {
  const ws = (res as Response & { webSocket?: FakeWebSocket }).webSocket;
  if (!ws) {
    throw new Error("Expected 101 response with webSocket");
  }
  return ws;
}

describe("nitirekso-mcp-relay", () => {
  beforeEach(() => {
    installCloudflareGlobals();
  });

  afterEach(() => {
    restoreGlobals();
  });

  it("GET /health mengembalikan 200 ok dan nama layanan", async () => {
    const harness = createHarness();
    const res = await worker.fetch(
      new Request("https://relay.example.com/health"),
      harness.env,
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      service: "nitirekso-mcp-relay",
    });
    expect(harness.wakeCalls).toBe(0);
  });

  it("GET /connect/:relayId menolak request tanpa Upgrade websocket", async () => {
    const harness = createHarness();
    const tokenHash = await sha256Hex("secret-token");
    const res = await worker.fetch(
      new Request("https://relay.example.com/connect/relay-1", {
        headers: {
          "X-Nitirekso-Token-Hash": tokenHash,
        },
      }),
      harness.env,
    );

    expect(res.status).toBe(400);
    expect(harness.wakeCalls).toBe(0);
  });

  it("GET /connect/:relayId menolak X-Nitirekso-Token-Hash yang tidak valid dengan 401", async () => {
    const harness = createHarness();
    const invalidHashes = [
      "",
      "too-short",
      "A".repeat(64), // huruf besar tidak valid
      "g".repeat(64), // bukan hex
    ];

    for (const hash of invalidHashes) {
      const headers: Record<string, string> = { Upgrade: "websocket" };
      if (hash) {
        headers["X-Nitirekso-Token-Hash"] = hash;
      }
      const res = await worker.fetch(
        new Request("https://relay.example.com/connect/relay-1", { headers }),
        harness.env,
      );
      expect(res.status).toBe(401);
    }

    expect(harness.wakeCalls).toBe(0);
  });

  it("GET /connect/:relayId menerima handshake valid dan menggantikan koneksi lama dengan kode 1000", async () => {
    const harness = createHarness();
    const tokenHash = await sha256Hex("secret-token");

    const firstRes = await worker.fetch(
      new Request("https://relay.example.com/connect/relay-1", {
        headers: {
          Upgrade: "websocket",
          "X-Nitirekso-Token-Hash": tokenHash,
        },
      }),
      harness.env,
    );
    expect(firstRes.status).toBe(101);
    const firstClient = getClientSocket(firstRes);

    // Uji auto-response heartbeat ping -> pong.
    let pongReceived: string | ArrayBuffer | undefined;
    firstClient.onMessage = (msg) => {
      pongReceived = msg;
    };
    firstClient.send("ping");
    expect(pongReceived).toBe("pong");

    // Sambung ulang menggantikan koneksi lama dengan kode 1000.
    const secondRes = await worker.fetch(
      new Request("https://relay.example.com/connect/relay-1", {
        headers: {
          Upgrade: "websocket",
          "X-Nitirekso-Token-Hash": tokenHash,
        },
      }),
      harness.env,
    );
    expect(secondRes.status).toBe(101);
    expect(firstClient.closed).toBe(true);
    expect(firstClient.closes[0]).toEqual({
      code: 1000,
      reason: "Replaced by new connection",
    });

    const state = harness.getState("relay-1");
    expect(state?.getWebSockets()).toHaveLength(1);
    expect(harness.totalStoragePutCalls()).toBe(0);
  });

  it("GET /connect/:relayId menolak pengambilalihan dengan tokenHash berbeda (401) tanpa menutup socket aktif", async () => {
    const harness = createHarness();
    const token = "legitimate-desktop-token";
    const tokenHash = await sha256Hex(token);
    const attackerHash = await sha256Hex("attacker-token");

    const firstRes = await worker.fetch(
      new Request("https://relay.example.com/connect/relay-guard", {
        headers: {
          Upgrade: "websocket",
          "X-Nitirekso-Token-Hash": tokenHash,
        },
      }),
      harness.env,
    );
    expect(firstRes.status).toBe(101);
    const originalSocket = getClientSocket(firstRes);

    originalSocket.onMessage = (raw) => {
      if (typeof raw !== "string") return;
      const frame = JSON.parse(raw) as { type: string; correlationId: string };
      if (frame.type === "mcp_request") {
        originalSocket.send(
          JSON.stringify({
            type: "mcp_response",
            correlationId: frame.correlationId,
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ jsonrpc: "2.0", id: 7, result: { ok: true } }),
          }),
        );
      }
    };

    // Percobaan takeover dengan tokenHash valid tetapi berbeda wajib ditolak 401.
    const hijackRes = await worker.fetch(
      new Request("https://relay.example.com/connect/relay-guard", {
        headers: {
          Upgrade: "websocket",
          "X-Nitirekso-Token-Hash": attackerHash,
        },
      }),
      harness.env,
    );
    expect(hijackRes.status).toBe(401);
    expect(originalSocket.closed).toBe(false);
    expect(originalSocket.closes).toHaveLength(0);
    expect(harness.getState("relay-guard")?.getWebSockets()).toHaveLength(1);

    // Socket asli tetap mampu melayani request MCP.
    const mcpRes = await worker.fetch(
      new Request("https://relay.example.com/r/relay-guard/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping" }),
      }),
      harness.env,
    );
    expect(mcpRes.status).toBe(200);
    expect(await mcpRes.json()).toEqual({ jsonrpc: "2.0", id: 7, result: { ok: true } });
    expect(harness.totalStoragePutCalls()).toBe(0);
  });

  it("POST /r/:relayId/mcp mengembalikan 200 dengan balasan JSON-RPC dari desktop", async () => {
    const harness = createHarness();
    const token = "nitirekso-test-bearer-token";
    const tokenHash = await sha256Hex(token);

    const connectRes = await worker.fetch(
      new Request("https://relay.example.com/connect/relay-roundtrip", {
        headers: {
          Upgrade: "websocket",
          "X-Nitirekso-Token-Hash": tokenHash,
        },
      }),
      harness.env,
    );
    const desktopSocket = getClientSocket(connectRes);
    const receivedFrames: Array<Record<string, unknown>> = [];

    desktopSocket.onMessage = (raw) => {
      if (typeof raw !== "string") return;
      const frame = JSON.parse(raw) as {
        type: string;
        correlationId: string;
        bearerToken: string;
        body: string;
      };
      receivedFrames.push(frame);
      if (frame.type === "mcp_request") {
        desktopSocket.send(
          JSON.stringify({
            type: "mcp_response",
            correlationId: frame.correlationId,
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }),
          }),
        );
      }
    };

    const requestBody = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const mcpRes = await worker.fetch(
      new Request("https://relay.example.com/r/relay-roundtrip/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: requestBody,
      }),
      harness.env,
    );

    expect(mcpRes.status).toBe(200);
    expect(mcpRes.headers.get("content-type")).toBe("application/json");
    expect(await mcpRes.json()).toEqual({ jsonrpc: "2.0", id: 1, result: { tools: [] } });
    expect(receivedFrames).toHaveLength(1);
    expect(receivedFrames[0]).toMatchObject({
      type: "mcp_request",
      bearerToken: token,
      body: requestBody,
    });
    expect(typeof receivedFrames[0]?.correlationId).toBe("string");
    expect(harness.totalStoragePutCalls()).toBe(0);
  });

  it("POST /r/:relayId/mcp mengembalikan 401 saat Bearer token hilang atau salah", async () => {
    const harness = createHarness();
    const tokenHash = await sha256Hex("expected-token");

    await worker.fetch(
      new Request("https://relay.example.com/connect/relay-auth", {
        headers: {
          Upgrade: "websocket",
          "X-Nitirekso-Token-Hash": tokenHash,
        },
      }),
      harness.env,
    );

    const missingRes = await worker.fetch(
      new Request("https://relay.example.com/r/relay-auth/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
      harness.env,
    );
    expect(missingRes.status).toBe(401);

    const wrongRes = await worker.fetch(
      new Request("https://relay.example.com/r/relay-auth/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer wrong-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
      harness.env,
    );
    expect(wrongRes.status).toBe(401);
  });

  it("POST /r/:relayId/mcp mengembalikan 503 JSON-RPC saat desktop offline", async () => {
    const harness = createHarness();
    const res = await worker.fetch(
      new Request("https://relay.example.com/r/relay-offline/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer some-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
      harness.env,
    );

    expect(res.status).toBe(503);
    const payload = (await res.json()) as {
      jsonrpc: string;
      error: { message: string };
    };
    expect(payload.jsonrpc).toBe("2.0");
    expect(payload.error.message).toMatch(/offline/i);
  });

  it("POST /r/:relayId/mcp menolak payload > 256 KB dengan 413 sebelum membangunkan DO", async () => {
    const harness = createHarness();
    const oversized = "x".repeat(262_145);

    // Kasus 1: Content-Length melebihi batas.
    const byHeaderRes = await worker.fetch(
      new Request("https://relay.example.com/r/relay-size/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer some-token",
          "Content-Type": "application/json",
          "Content-Length": String(262_145),
        },
        body: oversized,
      }),
      harness.env,
    );
    expect(byHeaderRes.status).toBe(413);
    expect(harness.wakeCalls).toBe(0);

    // Kasus 2: Streaming body tanpa Content-Length (atau tidak akurat).
    const chunk = new TextEncoder().encode(oversized);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk.subarray(0, 150_000));
        controller.enqueue(chunk.subarray(150_000));
        controller.close();
      },
    });
    const reqInit: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers: {
        Authorization: "Bearer some-token",
        "Content-Type": "application/json",
      },
      body: stream,
      duplex: "half",
    };
    const byStreamRes = await worker.fetch(
      new Request("https://relay.example.com/r/relay-size/mcp", reqInit),
      harness.env,
    );
    expect(byStreamRes.status).toBe(413);
    expect(harness.wakeCalls).toBe(0);
  });

  it("POST /r/:relayId/mcp menerapkan rate limit 60 req/menit per relayId dengan header Retry-After", async () => {
    const harness = createHarness();
    const token = "rate-limit-token";
    const tokenHash = await sha256Hex(token);

    const connectAutoReply = async (relayId: string) => {
      const connectRes = await worker.fetch(
        new Request(`https://relay.example.com/connect/${relayId}`, {
          headers: {
            Upgrade: "websocket",
            "X-Nitirekso-Token-Hash": tokenHash,
          },
        }),
        harness.env,
      );
      const sock = getClientSocket(connectRes);
      sock.onMessage = (raw) => {
        if (typeof raw !== "string") return;
        const frame = JSON.parse(raw) as { type: string; correlationId: string };
        if (frame.type === "mcp_request") {
          sock.send(
            JSON.stringify({
              type: "mcp_response",
              correlationId: frame.correlationId,
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }),
            }),
          );
        }
      };
    };

    await connectAutoReply("relay-rl-a");
    await connectAutoReply("relay-rl-b");

    for (let i = 0; i < 60; i += 1) {
      const res = await worker.fetch(
        new Request("https://relay.example.com/r/relay-rl-a/mcp", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: i, method: "ping" }),
        }),
        harness.env,
      );
      expect(res.status).toBe(200);
    }

    const limitedRes = await worker.fetch(
      new Request("https://relay.example.com/r/relay-rl-a/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 61, method: "ping" }),
      }),
      harness.env,
    );
    expect(limitedRes.status).toBe(429);
    const retryAfter = Number(limitedRes.headers.get("Retry-After"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);

    // relayId lain memiliki kuota terpisah.
    const otherRes = await worker.fetch(
      new Request("https://relay.example.com/r/relay-rl-b/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
      harness.env,
    );
    expect(otherRes.status).toBe(200);
  });

  it("POST /r/:relayId/mcp mengembalikan 504 JSON-RPC saat desktop timeout", async () => {
    const harness = createHarness({ REQUEST_TIMEOUT_MS: "25" });
    const token = "timeout-token";
    const tokenHash = await sha256Hex(token);

    await worker.fetch(
      new Request("https://relay.example.com/connect/relay-timeout", {
        headers: {
          Upgrade: "websocket",
          "X-Nitirekso-Token-Hash": tokenHash,
        },
      }),
      harness.env,
    );

    const res = await worker.fetch(
      new Request("https://relay.example.com/r/relay-timeout/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      harness.env,
    );

    expect(res.status).toBe(504);
    const payload = (await res.json()) as {
      jsonrpc: string;
      error: { message: string };
    };
    expect(payload.jsonrpc).toBe("2.0");
    expect(payload.error.message).toMatch(/timeout/i);
    expect(harness.totalStoragePutCalls()).toBe(0);
  });

  it("POST /r/:relayId/mcp gagal dengan 503 saat WebSocket ditutup ketika request pending", async () => {
    const harness = createHarness({ REQUEST_TIMEOUT_MS: "5000" });
    const token = "disconnect-token";
    const tokenHash = await sha256Hex(token);

    await worker.fetch(
      new Request("https://relay.example.com/connect/relay-close", {
        headers: {
          Upgrade: "websocket",
          "X-Nitirekso-Token-Hash": tokenHash,
        },
      }),
      harness.env,
    );

    const state = harness.getState("relay-close");
    const instance = harness.getInstance("relay-close");
    const serverWs = state?.getWebSockets()[0];
    expect(serverWs).toBeDefined();

    const pendingPromise = worker.fetch(
      new Request("https://relay.example.com/r/relay-close/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      harness.env,
    );

    // Beri kesempatan mikrotask menyelesaikan SHA-256 dan mendaftarkan pending request.
    await new Promise((resolve) => setTimeout(resolve, 10));
    await instance?.webSocketClose(serverWs as WebSocket, 1001, "going away", true);

    const res = await pendingPromise;
    expect(res.status).toBe(503);
    expect(harness.totalStoragePutCalls()).toBe(0);
  });
});
