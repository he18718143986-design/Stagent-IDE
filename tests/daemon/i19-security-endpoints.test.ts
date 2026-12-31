import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDaemon, type StagentDaemon } from "../../daemon/server";
import { E_INVALID_CONTRACT_ID } from "../../src/lib/contract.schema";
import { safeRmSync } from "../helpers/tmp";

describe("I-19 (AUD-SEC-01 / AUD-SEC-02 / CORS / I-01 HTTP boundary)", () => {
  let repoRoot: string;
  let daemon: StagentDaemon;
  let baseUrl: string;
  let token: string;
  // 每个用例用独立端口段：Windows 上 fetch(undici) 会复用上一个用例已关闭 daemon 的
  // keep-alive 连接（同 host:port），导致下一个用例 ECONNRESET。换端口即换连接池。
  // Reserve the whole block in test-port-map; each boot consumes one 10-port slot.
  const I19_TEST_PORT_RESERVATION = {
    startPort: 38200,
    endPort: 38299,
  } as const;
  let bootIndex = 0;

  beforeEach(async () => {
    repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-i19-sec-"));
    const portSlot = bootIndex++ % 10;
    const startPort = I19_TEST_PORT_RESERVATION.startPort + portSlot * 10;
    const endPort = startPort + 9;
    daemon = createDaemon({
      repoRoot,
      startPort,
      endPort,
      host: "127.0.0.1",
      version: "0.1.0-test",
      enableCrashRecovery: false,
    });
    const info = await daemon.start();
    baseUrl = `http://127.0.0.1:${info.port}`;
    token = daemon.getSessionToken() ?? "";
    expect(token.length).toBeGreaterThan(0);
  });

  afterEach(async () => {
    await daemon.stop().catch(() => undefined);
    safeRmSync(repoRoot);
  });

  it("AUD-SEC-01: POST /api/session/relaunch returns 410 Gone and never discloses sessionToken", async () => {
    const res = await fetch(`${baseUrl}/api/session/relaunch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(410);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("E_SESSION_RELAUNCH_DISABLED");
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(token);
    expect(body).not.toHaveProperty("sessionToken");
    expect(body).not.toHaveProperty("launchUrl");
    expect(body).not.toHaveProperty("token");
  });

  it("AUD-SEC-01: non-POST methods on /api/session/relaunch return 405 Method Not Allowed", async () => {
    for (const method of ["GET", "PUT", "DELETE"]) {
      const res = await fetch(`${baseUrl}/api/session/relaunch`, { method });
      expect(res.status, `method=${method}`).toBe(405);
      const text = await res.text();
      expect(text).not.toContain(token);
    }
  });

  it("AUD-SEC-02: GET /health returns only minimal status without leaking internal runtime metadata", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["status"]);
    expect(body.status).toBe("ok");
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(repoRoot);
    expect(raw).not.toContain(token);
    expect(body).not.toHaveProperty("pid");
    expect(body).not.toHaveProperty("port");
    expect(body).not.toHaveProperty("repoRoot");
    expect(body).not.toHaveProperty("currentBranch");
    expect(body).not.toHaveProperty("activeContracts");
  });

  it("AUD-SEC-02: GET /api/status rejects unauthenticated and invalid-token requests with 401", async () => {
    const unauth = await fetch(`${baseUrl}/api/status`);
    expect(unauth.status).toBe(401);
    const unauthText = await unauth.text();
    expect(unauthText).not.toContain(repoRoot);
    expect(unauthText).not.toContain(token);

    const badToken = await fetch(`${baseUrl}/api/status`, {
      headers: { Authorization: "Bearer definitely-wrong-token" },
    });
    expect(badToken.status).toBe(401);
    const badText = await badToken.text();
    expect(badText).not.toContain(repoRoot);

    const ok = await fetch(`${baseUrl}/api/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.repoRoot).toBe(path.resolve(repoRoot));
    expect(typeof body.pid).toBe("number");
    expect(typeof body.port).toBe("number");
    expect(Array.isArray(body.activeContracts)).toBe(true);
    expect(JSON.stringify(body)).not.toContain(token);
  });

  it("Origin/CORS boundary: allows loopback Origins, omits ACAO for untrusted external Origins, and records current Allow-Methods", async () => {
    const evilOrigin = "https://evil.example.com";
    const evilRes = await fetch(`${baseUrl}/api/status`, {
      method: "OPTIONS",
      headers: {
        Origin: evilOrigin,
        "Access-Control-Request-Method": "POST",
      },
    });
    expect(evilRes.headers.get("access-control-allow-origin")).toBeNull();

    const evilHealth = await fetch(`${baseUrl}/health`, {
      headers: { Origin: evilOrigin },
    });
    expect(evilHealth.headers.get("access-control-allow-origin")).toBeNull();

    const localOrigin = "http://127.0.0.1:3000";
    const localPre = await fetch(`${baseUrl}/api/status`, {
      method: "OPTIONS",
      headers: {
        Origin: localOrigin,
        "Access-Control-Request-Method": "GET",
      },
    });
    expect(localPre.status).toBe(204);
    expect(localPre.headers.get("access-control-allow-origin")).toBe(
      localOrigin,
    );
    expect(localPre.headers.get("vary")).toContain("Origin");
    // F-14 baseline observation: DELETE is currently NOT listed until I-14 is authorized
    expect(localPre.headers.get("access-control-allow-methods")).toBe(
      "GET,POST,OPTIONS",
    );
  });

  it("I-01 HTTP boundary: rejects encoded path-traversal contract IDs with 400 E_INVALID_CONTRACT_ID", async () => {
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
    const encodedBadIds = ["%2e%2e%2fevil", "..%5cevil", "bad%00id", "con"];
    for (const encoded of encodedBadIds) {
      const getRes = await fetch(`${baseUrl}/api/contracts/${encoded}`, {
        headers,
      });
      expect(getRes.status, `GET ${encoded}`).toBe(400);
      const getBody = (await getRes.json()) as { code?: string };
      expect(getBody.code).toBe(E_INVALID_CONTRACT_ID);

      const vioRes = await fetch(
        `${baseUrl}/api/contracts/${encoded}/gateway-violation`,
        { headers },
      );
      expect(vioRes.status, `GET violation ${encoded}`).toBe(400);
      const vioBody = (await vioRes.json()) as { code?: string };
      expect(vioBody.code).toBe(E_INVALID_CONTRACT_ID);

      const scopeRes = await fetch(
        `${baseUrl}/api/contracts/${encoded}/scope-revision`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ writable_paths: ["src/a.ts"] }),
        },
      );
      expect(scopeRes.status, `POST scope-revision ${encoded}`).toBe(400);
      const scopeBody = (await scopeRes.json()) as { code?: string };
      expect(scopeBody.code).toBe(E_INVALID_CONTRACT_ID);
    }

    const postBad = await fetch(`${baseUrl}/api/contracts`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        contract: {
          contract_id: "../escape",
          schema_version: "1.3.0",
        },
      }),
    });
    expect(postBad.status).toBe(400);
  });
});
