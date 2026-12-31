// Generated via mcp-relay: npm run build:bundle - jangan edit manual.

// src/shared.ts
var TOKEN_HASH_HEADER = "X-Nitirekso-Token-Hash";
var RELAY_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
var TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/;
var CONNECT_PATH_PATTERN = /^\/connect\/([^/]+)$/;
var MCP_PATH_PATTERN = /^\/r\/([^/]+)\/mcp$/;
function isValidRelayId(relayId) {
  return RELAY_ID_PATTERN.test(relayId);
}
function isValidTokenHash(tokenHash) {
  return tokenHash !== null && TOKEN_HASH_PATTERN.test(tokenHash);
}
function isWebSocketUpgrade(request) {
  return request.headers.get("Upgrade")?.toLowerCase() === "websocket";
}
function extractConnectRelayId(pathname) {
  const match = CONNECT_PATH_PATTERN.exec(pathname);
  return match?.[1] ?? null;
}
function extractMcpRelayId(pathname) {
  const match = MCP_PATH_PATTERN.exec(pathname);
  return match?.[1] ?? null;
}
function extractBearerToken(header) {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
function jsonRpcError(status, code, message, extraHeaders) {
  const headers = {
    "content-type": "application/json",
    ...extraHeaders
  };
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code, message }
    }),
    { status, headers }
  );
}

// src/relay-do.ts
var RATE_LIMIT_WINDOW_MS = 6e4;
var RATE_LIMIT_MAX_REQUESTS = 60;
var DEFAULT_REQUEST_TIMEOUT_MS = 25e3;
function parseRequestTimeoutMs(raw) {
  if (!raw) return DEFAULT_REQUEST_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_REQUEST_TIMEOUT_MS;
  }
  return Math.floor(parsed);
}
async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
function readSocketTokenHash(ws) {
  const raw = ws.deserializeAttachment();
  if (!raw || typeof raw.tokenHash !== "string") return null;
  return isValidTokenHash(raw.tokenHash) ? raw.tokenHash : null;
}
function normalizeHttpStatus(status) {
  if (typeof status !== "number" || !Number.isInteger(status)) return 200;
  return status >= 100 && status <= 599 ? status : 200;
}
var McpRelaySession = class {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.requestTimeoutMs = parseRequestTimeoutMs(env.REQUEST_TIMEOUT_MS);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong")
    );
  }
  ctx;
  pending = /* @__PURE__ */ new Map();
  requestTimeoutMs;
  rateWindowStartMs = 0;
  rateWindowCount = 0;
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && extractConnectRelayId(url.pathname) !== null) {
      return this.handleConnect(request);
    }
    if (request.method === "POST" && extractMcpRelayId(url.pathname) !== null) {
      return this.handleMcpRequest(request);
    }
    return Response.json({ error: "Not Found" }, { status: 404 });
  }
  async webSocketMessage(ws, message) {
    if (typeof message !== "string") return;
    if (message === "ping") {
      try {
        ws.send("pong");
      } catch {
      }
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }
    if (parsed.type !== "mcp_response" || typeof parsed.correlationId !== "string") {
      return;
    }
    const entry = this.pending.get(parsed.correlationId);
    if (!entry || entry.ws !== ws) return;
    this.pending.delete(parsed.correlationId);
    clearTimeout(entry.timeoutId);
    const status = normalizeHttpStatus(parsed.status);
    const contentType = typeof parsed.contentType === "string" && parsed.contentType.length > 0 ? parsed.contentType : "application/json";
    const body = status === 204 || status === 304 ? null : typeof parsed.body === "string" ? parsed.body : "";
    entry.resolve(
      new Response(body, {
        status,
        headers: { "content-type": contentType }
      })
    );
  }
  async webSocketClose(ws, code, reason, _wasClean) {
    this.failPendingForSocket(ws, "nitirekso desktop disconnected");
    try {
      ws.close(code, reason);
    } catch {
    }
  }
  async webSocketError(ws, _error) {
    this.failPendingForSocket(ws, "nitirekso desktop connection error");
  }
  handleConnect(request) {
    if (!isWebSocketUpgrade(request)) {
      return Response.json(
        { error: "Expected WebSocket upgrade" },
        { status: 400 }
      );
    }
    const tokenHash = request.headers.get(TOKEN_HASH_HEADER);
    if (!isValidTokenHash(tokenHash)) {
      return Response.json(
        { error: "Invalid X-Nitirekso-Token-Hash header" },
        { status: 401 }
      );
    }
    const existingSockets = this.ctx.getWebSockets();
    for (const existing of existingSockets) {
      const existingHash = readSocketTokenHash(existing);
      if (existingHash && !constantTimeEqual(existingHash, tokenHash)) {
        return Response.json(
          { error: "Unauthorized" },
          { status: 401 }
        );
      }
    }
    for (const existing of existingSockets) {
      this.failPendingForSocket(existing, "nitirekso desktop reconnected");
      try {
        existing.close(1e3, "Replaced by new connection");
      } catch {
      }
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    const attachment = { tokenHash };
    server.serializeAttachment(attachment);
    return new Response(null, {
      status: 101,
      webSocket: client
    });
  }
  async handleMcpRequest(request) {
    const activeSockets = this.ctx.getWebSockets();
    const activeWs = activeSockets[activeSockets.length - 1];
    if (!activeWs) {
      return jsonRpcError(503, -32e3, "nitirekso desktop is offline");
    }
    const bearerToken = extractBearerToken(request.headers.get("Authorization"));
    if (!bearerToken) {
      return jsonRpcError(401, -32001, "Missing or invalid Bearer token");
    }
    const storedHash = readSocketTokenHash(activeWs);
    if (!storedHash) {
      return jsonRpcError(503, -32e3, "nitirekso desktop session is invalid");
    }
    const incomingHash = await sha256Hex(bearerToken);
    if (!constantTimeEqual(incomingHash, storedHash)) {
      return jsonRpcError(401, -32001, "Unauthorized");
    }
    const retryAfterSec = this.checkRateLimit(Date.now());
    if (retryAfterSec !== null) {
      return jsonRpcError(429, -32e3, "Rate limit exceeded", {
        "Retry-After": String(retryAfterSec)
      });
    }
    const body = await request.text();
    const correlationId = crypto.randomUUID();
    return new Promise((resolve) => {
      const timeoutId = setTimeout(() => {
        if (!this.pending.delete(correlationId)) return;
        resolve(
          jsonRpcError(504, -32e3, "Gateway timeout waiting for nitirekso desktop")
        );
      }, this.requestTimeoutMs);
      this.pending.set(correlationId, { ws: activeWs, timeoutId, resolve });
      try {
        activeWs.send(
          JSON.stringify({
            type: "mcp_request",
            correlationId,
            bearerToken,
            body
          })
        );
      } catch {
        this.pending.delete(correlationId);
        clearTimeout(timeoutId);
        resolve(jsonRpcError(503, -32e3, "nitirekso desktop is offline"));
      }
    });
  }
  checkRateLimit(nowMs) {
    if (this.rateWindowStartMs === 0 || nowMs - this.rateWindowStartMs >= RATE_LIMIT_WINDOW_MS) {
      this.rateWindowStartMs = nowMs;
      this.rateWindowCount = 1;
      return null;
    }
    if (this.rateWindowCount >= RATE_LIMIT_MAX_REQUESTS) {
      const remainingMs = this.rateWindowStartMs + RATE_LIMIT_WINDOW_MS - nowMs;
      return Math.max(1, Math.ceil(remainingMs / 1e3));
    }
    this.rateWindowCount += 1;
    return null;
  }
  failPendingForSocket(ws, message) {
    for (const [correlationId, entry] of this.pending.entries()) {
      if (entry.ws !== ws) continue;
      this.pending.delete(correlationId);
      clearTimeout(entry.timeoutId);
      entry.resolve(jsonRpcError(503, -32e3, message));
    }
  }
};

// src/index.ts
var MAX_BODY_BYTES = 262144;
async function readBoundedBody(request) {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    const trimmed = contentLength.trim();
    const parsedLength = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
    if (!Number.isSafeInteger(parsedLength) || parsedLength > MAX_BODY_BYTES) {
      return null;
    }
  }
  if (!request.body) {
    return new Uint8Array(0);
  }
  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}
var worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json(
        { ok: true, service: "nitirekso-mcp-relay" },
        { status: 200 }
      );
    }
    const connectRelayId = extractConnectRelayId(url.pathname);
    if (connectRelayId !== null && request.method === "GET") {
      if (!isValidRelayId(connectRelayId)) {
        return Response.json({ error: "Invalid relayId" }, { status: 400 });
      }
      if (!isWebSocketUpgrade(request)) {
        return Response.json(
          { error: "Expected WebSocket upgrade" },
          { status: 400 }
        );
      }
      const tokenHash = request.headers.get(TOKEN_HASH_HEADER);
      if (!isValidTokenHash(tokenHash)) {
        return Response.json(
          { error: "Invalid X-Nitirekso-Token-Hash header" },
          { status: 401 }
        );
      }
      const stub = env.MCP_RELAY_DO.get(env.MCP_RELAY_DO.idFromName(connectRelayId));
      return stub.fetch(request);
    }
    const mcpRelayId = extractMcpRelayId(url.pathname);
    if (mcpRelayId !== null && request.method === "POST") {
      if (!isValidRelayId(mcpRelayId)) {
        return jsonRpcError(400, -32600, "Invalid relayId");
      }
      const bearerToken = extractBearerToken(request.headers.get("Authorization"));
      if (!bearerToken) {
        return jsonRpcError(401, -32001, "Missing or invalid Bearer token");
      }
      const bodyBytes = await readBoundedBody(request);
      if (bodyBytes === null) {
        return jsonRpcError(413, -32600, "Payload exceeds 256 KB limit");
      }
      const forwardHeaders = new Headers(request.headers);
      forwardHeaders.delete("content-length");
      const stub = env.MCP_RELAY_DO.get(env.MCP_RELAY_DO.idFromName(mcpRelayId));
      return stub.fetch(
        new Request(request.url, {
          method: "POST",
          headers: forwardHeaders,
          body: bodyBytes
        })
      );
    }
    return Response.json({ error: "Not Found" }, { status: 404 });
  }
};
var index_default = worker;
export {
  McpRelaySession,
  index_default as default
};
