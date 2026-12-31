export interface RelayEnv {
  MCP_RELAY_DO: DurableObjectNamespace;
  REQUEST_TIMEOUT_MS?: string;
}

export const TOKEN_HASH_HEADER = "X-Nitirekso-Token-Hash";
export const RELAY_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;

interface SocketAttachment {
  tokenHash: string;
}

interface McpResponseFrame {
  type: "mcp_response";
  correlationId: string;
  status?: number;
  contentType?: string;
  body?: string;
}

interface PendingRequest {
  ws: WebSocket;
  timeoutId: ReturnType<typeof setTimeout>;
  resolve: (response: Response) => void;
}

function parseRequestTimeoutMs(raw: string | undefined): number {
  if (!raw) return DEFAULT_REQUEST_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_REQUEST_TIMEOUT_MS;
  }
  return Math.floor(parsed);
}

export function isValidRelayId(relayId: string): boolean {
  return RELAY_ID_PATTERN.test(relayId);
}

export function isValidTokenHash(tokenHash: string | null): tokenHash is string {
  return tokenHash !== null && TOKEN_HASH_PATTERN.test(tokenHash);
}

export function extractBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

export function jsonRpcError(
  status: number,
  code: number,
  message: string,
  extraHeaders?: Record<string, string>,
): Response {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...extraHeaders,
  };
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code, message },
    }),
    { status, headers },
  );
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function readSocketTokenHash(ws: WebSocket): string | null {
  const raw = ws.deserializeAttachment() as Partial<SocketAttachment> | null;
  if (!raw || typeof raw.tokenHash !== "string") return null;
  return isValidTokenHash(raw.tokenHash) ? raw.tokenHash : null;
}

function normalizeHttpStatus(status: unknown): number {
  if (typeof status !== "number" || !Number.isInteger(status)) return 200;
  return status >= 100 && status <= 599 ? status : 200;
}

export class McpRelaySession implements DurableObject {
  private readonly pending = new Map<string, PendingRequest>();
  private readonly requestTimeoutMs: number;
  private rateWindowStartMs = 0;
  private rateWindowCount = 0;

  constructor(
    private readonly ctx: DurableObjectState,
    env: RelayEnv,
  ) {
    this.requestTimeoutMs = parseRequestTimeoutMs(env.REQUEST_TIMEOUT_MS);
    // Auto-response ping/pong agar DO tetap hibernasi saat desktop idle.
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname.startsWith("/connect/")) {
      return this.handleConnect(request);
    }

    if (request.method === "POST" && /^\/r\/[^/]+\/mcp$/.test(url.pathname)) {
      return this.handleMcpRequest(request);
    }

    return Response.json({ error: "Not Found" }, { status: 404 });
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message !== "string") return;
    if (message === "ping") {
      try {
        ws.send("pong");
      } catch {
        // Abaikan jika koneksi sudah tertutup.
      }
      return;
    }

    let parsed: Partial<McpResponseFrame>;
    try {
      parsed = JSON.parse(message) as Partial<McpResponseFrame>;
    } catch {
      return;
    }

    if (
      parsed.type !== "mcp_response" ||
      typeof parsed.correlationId !== "string"
    ) {
      return;
    }

    const entry = this.pending.get(parsed.correlationId);
    if (!entry || entry.ws !== ws) return;

    this.pending.delete(parsed.correlationId);
    clearTimeout(entry.timeoutId);
    const status = normalizeHttpStatus(parsed.status);
    const contentType =
      typeof parsed.contentType === "string" && parsed.contentType.length > 0
        ? parsed.contentType
        : "application/json";
    const body =
      status === 204 || status === 304
        ? null
        : typeof parsed.body === "string"
          ? parsed.body
          : "";

    entry.resolve(
      new Response(body, {
        status,
        headers: { "content-type": contentType },
      }),
    );
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    this.failPendingForSocket(ws, "nitirekso desktop disconnected");
    try {
      ws.close(code, reason);
    } catch {
      // Koneksi sudah selesai ditutup.
    }
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    this.failPendingForSocket(ws, "nitirekso desktop connection error");
  }

  private handleConnect(request: Request): Response {
    const upgradeHeader = request.headers.get("Upgrade");
    if (upgradeHeader?.toLowerCase() !== "websocket") {
      return Response.json(
        { error: "Expected WebSocket upgrade" },
        { status: 400 },
      );
    }

    const tokenHash = request.headers.get(TOKEN_HASH_HEADER);
    if (!isValidTokenHash(tokenHash)) {
      return Response.json(
        { error: "Invalid X-Nitirekso-Token-Hash header" },
        { status: 401 },
      );
    }

    // Tutup seluruh koneksi desktop lama agar tidak ada socket hantu.
    for (const existing of this.ctx.getWebSockets()) {
      this.failPendingForSocket(existing, "nitirekso desktop reconnected");
      try {
        existing.close(1000, "Replaced by new connection");
      } catch {
        // Koneksi lama mungkin sudah tertutup lebih dulu.
      }
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server);
    const attachment: SocketAttachment = { tokenHash };
    server.serializeAttachment(attachment);

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  private async handleMcpRequest(request: Request): Promise<Response> {
    const activeSockets = this.ctx.getWebSockets();
    const activeWs = activeSockets[activeSockets.length - 1];
    if (!activeWs) {
      return jsonRpcError(503, -32000, "nitirekso desktop is offline");
    }

    const bearerToken = extractBearerToken(request.headers.get("Authorization"));
    if (!bearerToken) {
      return jsonRpcError(401, -32001, "Missing or invalid Bearer token");
    }

    const storedHash = readSocketTokenHash(activeWs);
    if (!storedHash) {
      return jsonRpcError(503, -32000, "nitirekso desktop session is invalid");
    }

    const incomingHash = await sha256Hex(bearerToken);
    if (!constantTimeEqual(incomingHash, storedHash)) {
      return jsonRpcError(401, -32001, "Unauthorized");
    }

    const retryAfterSec = this.checkRateLimit(Date.now());
    if (retryAfterSec !== null) {
      return jsonRpcError(429, -32000, "Rate limit exceeded", {
        "Retry-After": String(retryAfterSec),
      });
    }

    const body = await request.text();
    const correlationId = crypto.randomUUID();

    return new Promise<Response>((resolve) => {
      const timeoutId = setTimeout(() => {
        if (!this.pending.delete(correlationId)) return;
        resolve(
          jsonRpcError(504, -32000, "Gateway timeout waiting for nitirekso desktop"),
        );
      }, this.requestTimeoutMs);

      this.pending.set(correlationId, { ws: activeWs, timeoutId, resolve });
      try {
        activeWs.send(
          JSON.stringify({
            type: "mcp_request",
            correlationId,
            bearerToken,
            body,
          }),
        );
      } catch {
        this.pending.delete(correlationId);
        clearTimeout(timeoutId);
        resolve(jsonRpcError(503, -32000, "nitirekso desktop is offline"));
      }
    });
  }

  private checkRateLimit(nowMs: number): number | null {
    if (
      this.rateWindowStartMs === 0 ||
      nowMs - this.rateWindowStartMs >= RATE_LIMIT_WINDOW_MS
    ) {
      this.rateWindowStartMs = nowMs;
      this.rateWindowCount = 1;
      return null;
    }

    if (this.rateWindowCount >= RATE_LIMIT_MAX_REQUESTS) {
      const remainingMs = this.rateWindowStartMs + RATE_LIMIT_WINDOW_MS - nowMs;
      return Math.max(1, Math.ceil(remainingMs / 1000));
    }

    this.rateWindowCount += 1;
    return null;
  }

  private failPendingForSocket(ws: WebSocket, message: string): void {
    for (const [correlationId, entry] of this.pending.entries()) {
      if (entry.ws !== ws) continue;
      this.pending.delete(correlationId);
      clearTimeout(entry.timeoutId);
      entry.resolve(jsonRpcError(503, -32000, message));
    }
  }
}
