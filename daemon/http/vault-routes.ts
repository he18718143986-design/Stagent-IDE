import type http from "node:http";
import { VaultError } from "../vault";
import type { VaultRuntime } from "../vault/vault-runtime";

export interface VaultRouteHost {
  readonly repoRoot: string;
  isAuthorized(req: http.IncomingMessage): boolean;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
  vaultRuntime: VaultRuntime;
}

export async function handleVaultRoutes(
  host: VaultRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<boolean> {
  // TASK-L.14：凭据保险库 HTTP（永不返回明文值）
  if (method === "GET" && pathname === "/api/vault") {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    try {
      const vault = host.vaultRuntime.get();
      const names = vault ? await vault.listNames() : [];
      host.sendJson(res, 200, {
        names,
        backend: vault?.backendKind ?? null,
      });
    } catch (err) {
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  if (method === "PUT" && pathname.startsWith("/api/vault/")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    const name = decodeURIComponent(pathname.slice("/api/vault/".length));
    try {
      const body = (await host.readJsonBody(req)) as { value?: string };
      if (typeof body.value !== "string") {
        host.sendJson(res, 400, {
          error: "value is required",
          code: "E_VAULT_NAME_INVALID",
        });
        return true;
      }
      const vault = await host.vaultRuntime.ensureForWrite();
      await vault.setSecret(name, body.value);
      host.sendJson(res, 200, { ok: true, name });
    } catch (err) {
      if (err instanceof VaultError) {
        const status =
          err.code === "E_VAULT_VALUE_TOO_SHORT" ||
          err.code === "E_VAULT_NAME_INVALID"
            ? 400
            : 404;
        host.sendJson(res, status, { error: err.message, code: err.code });
        return true;
      }
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  if (method === "DELETE" && pathname.startsWith("/api/vault/")) {
    if (!host.isAuthorized(req)) {
      host.sendJson(res, 401, { error: "Unauthorized" });
      return true;
    }
    const name = decodeURIComponent(pathname.slice("/api/vault/".length));
    try {
      const vault = host.vaultRuntime.get();
      if (vault) await vault.deleteSecret(name);
      host.sendJson(res, 200, { ok: true, name });
    } catch (err) {
      if (err instanceof VaultError) {
        host.sendJson(res, 400, { error: err.message, code: err.code });
        return true;
      }
      host.sendJson(res, 500, { error: (err as Error).message });
    }
    return true;
  }

  return false;
}
