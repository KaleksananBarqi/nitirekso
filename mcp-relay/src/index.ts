import {
  McpRelaySession,
  TOKEN_HASH_HEADER,
  extractBearerToken,
  isValidRelayId,
  isValidTokenHash,
  jsonRpcError,
  type RelayEnv,
} from "./relay-do";

export { McpRelaySession };
export type Env = RelayEnv;

const CONNECT_PATH = /^\/connect\/([^/]+)$/;
const MCP_PATH = /^\/r\/([^/]+)\/mcp$/;
const MAX_BODY_BYTES = 262_144;

async function readBoundedBody(request: Request): Promise<Uint8Array | null> {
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
  const chunks: Uint8Array[] = [];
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

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json(
        { ok: true, service: "nitirekso-mcp-relay" },
        { status: 200 },
      );
    }

    const connectMatch = CONNECT_PATH.exec(url.pathname);
    if (connectMatch && request.method === "GET") {
      const relayId = connectMatch[1] ?? "";
      if (!isValidRelayId(relayId)) {
        return Response.json({ error: "Invalid relayId" }, { status: 400 });
      }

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

      const stub = env.MCP_RELAY_DO.get(env.MCP_RELAY_DO.idFromName(relayId));
      return stub.fetch(request);
    }

    const mcpMatch = MCP_PATH.exec(url.pathname);
    if (mcpMatch && request.method === "POST") {
      const relayId = mcpMatch[1] ?? "";
      if (!isValidRelayId(relayId)) {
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
      const stub = env.MCP_RELAY_DO.get(env.MCP_RELAY_DO.idFromName(relayId));
      return stub.fetch(
        new Request(request.url, {
          method: "POST",
          headers: forwardHeaders,
          body: bodyBytes,
        }),
      );
    }

    return Response.json({ error: "Not Found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

export default worker;
