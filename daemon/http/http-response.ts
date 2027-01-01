import type http from "node:http";

/** Preserve the daemon's existing 1 MiB JSON request-body contract. */
export function readJsonRequestBody(
  req: http.IncomingMessage,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let raw = "";
    const limit = 1024 * 1024;
    req.on("data", (chunk: Buffer) => {
      raw += chunk.toString("utf-8");
      if (raw.length > limit) {
        reject(new Error("Request body exceeds 1 MiB limit"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

/** Preserve the daemon's existing JSON response headers and serialization. */
export function writeJsonResponse(
  res: http.ServerResponse,
  status: number,
  body: unknown,
): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Preserve the existing contract-action error/status mapping. */
export function sendContractActionError(
  res: http.ServerResponse,
  err: unknown,
  sendJson: (status: number, body: unknown) => void,
): void {
  const error = err as Error & { code?: string };
  const conflict =
    error?.code === "E_INVALID_STATE_TRANSITION" ||
    error?.code === "E_CONCURRENT_OPERATION" ||
    error?.code === "E_ILLEGAL_NODE_TRANSITION" ||
    error?.code === "E_UPSTREAM_NOT_ILLUMINATED" ||
    error?.code === "E_REPLAY_CONFLICT";
  sendJson(conflict ? 409 : 400, {
    error: error?.message ?? String(err),
    ...(error?.code === undefined ? {} : { code: error.code }),
  });
}
