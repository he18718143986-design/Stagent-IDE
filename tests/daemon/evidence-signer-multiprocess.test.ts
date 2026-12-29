import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const signerModule = fileURLToPath(
  new URL("../../daemon/pipeline/evidence-signer.ts", import.meta.url),
);

function runSigner(env: NodeJS.ProcessEnv): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "-e", `import { ensureDefaultKeyPair } from ${JSON.stringify(signerModule)}; const pair = ensureDefaultKeyPair(); process.stdout.write(pair.publicKeyPem);`],
      { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("evidence signer cross-process initialization", () => {
  let root: string | undefined;

  afterEach(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  it("serializes independent Node processes onto one durable keypair", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-signer-multiprocess-"));
    const env = {
      STAGENT_EVIDENCE_PRIVATE_KEY_PATH: path.join(root, "keys", "private.pem"),
      STAGENT_EVIDENCE_PUBLIC_KEY_PATH: path.join(root, "keys", "public.pem"),
    };
    const results = await Promise.all(Array.from({ length: 8 }, () => runSigner(env)));
    expect(results.every((result) => result.code === 0)).toBe(true);
    expect(new Set(results.map((result) => result.stdout)).size).toBe(1);
    expect(fs.existsSync(env.STAGENT_EVIDENCE_PRIVATE_KEY_PATH)).toBe(true);
    expect(fs.existsSync(env.STAGENT_EVIDENCE_PUBLIC_KEY_PATH)).toBe(true);
    if (process.platform !== "win32") {
      expect(fs.statSync(env.STAGENT_EVIDENCE_PRIVATE_KEY_PATH).mode & 0o777).toBe(0o400);
    }
  });

  it("fails closed when another initializer holds the lock past the acquisition deadline", async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-signer-lock-timeout-"));
    const keyDir = path.join(root, "keys");
    fs.mkdirSync(keyDir, { recursive: true });
    fs.writeFileSync(path.join(keyDir, ".evidence-ed25519.init.lock"), "held by test");
    const result = await runSigner({
      STAGENT_EVIDENCE_PRIVATE_KEY_PATH: path.join(keyDir, "private.pem"),
      STAGENT_EVIDENCE_PUBLIC_KEY_PATH: path.join(keyDir, "public.pem"),
    });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("E_SIGNER_LOCK_TIMEOUT");
    expect(fs.existsSync(path.join(keyDir, "private.pem"))).toBe(false);
    expect(fs.existsSync(path.join(keyDir, "public.pem"))).toBe(false);
  }, 10_000);
});
