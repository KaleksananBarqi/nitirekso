export interface RelayEnv {
  MCP_RELAY_DO: DurableObjectNamespace;
  REQUEST_TIMEOUT_MS?: string;
}

export const TOKEN_HASH_HEADER = "X-Nitirekso-Token-Hash";
export const RELAY_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/;
export const CONNECT_PATH_PATTERN = /^\/connect\/([^/]+)$/;
export const MCP_PATH_PATTERN = /^\/r\/([^/]+)\/mcp$/;

export function isValidRelayId(relayId: string): boolean {
  return RELAY_ID_PATTERN.test(relayId);
}

export function isValidTokenHash(tokenHash: string | null): tokenHash is string {
  return tokenHash !== null && TOKEN_HASH_PATTERN.test(tokenHash);
}

export function isWebSocketUpgrade(request: Request): boolean {
  return request.headers.get("Upgrade")?.toLowerCase() === "websocket";
}

export function extractConnectRelayId(pathname: string): string | null {
  const match = CONNECT_PATH_PATTERN.exec(pathname);
  return match?.[1] ?? null;
}

export function extractMcpRelayId(pathname: string): string | null {
  const match = MCP_PATH_PATTERN.exec(pathname);
  return match?.[1] ?? null;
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
