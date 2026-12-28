import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ConcurrencyError,
  contractLockPath,
  resetContractLocks,
  withContractLock,
} from "../../daemon/core/contract-mutex";

function runChild(
  script: string,
  env: Record<string, string>,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "-e", script], {
      cwd: process.cwd(),
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("contract-mutex (AUD-P0-02)", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-lock-test-"));
    resetContractLocks(tmpDir);
  });

  afterEach(() => {
    resetContractLocks(tmpDir);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("contractLockPath sanitization", () => {
    it("accepts safe contract IDs inside .stagent/locks", () => {
      const resolved = contractLockPath(tmpDir, "contract-123_abc.v1");
      const locksDir = path.join(path.resolve(tmpDir), ".stagent", "locks");
      expect(resolved).toBe(path.join(locksDir, "contract-123_abc.v1.lock"));
      expect(resolved.startsWith(locksDir + path.sep)).toBe(true);
    });

    it.each([
      "",
      "   ",
      ".",
      "..",
      "../evil",
      "a/b",
      "a\\b",
      "bad\0id",
      "../../etc/passwd",
      "id with space",
      "id:colon",
      "id;semi",
    ])("rejects unsafe contractId %j", (badId) => {
      expect(() => contractLockPath(tmpDir, badId)).toThrow(
        /INVALID_CONTRACT_ID/,
      );
    });
  });

  describe("disk lock lease renewal and ownership verification", () => {
    it("renews acquiredAt while task runs past TTL and blocks second holder", async () => {
      const lockPath = contractLockPath(tmpDir, "renew-test");
      let initialAcquiredAt = 0;
      let renewedAcquiredAt = 0;

      await withContractLock(
        lockPath,
        async () => {
          const initial = JSON.parse(fs.readFileSync(lockPath, "utf-8")) as {
            pid: number;
            acquiredAt: number;
            ownerId: string;
          };
          initialAcquiredAt = initial.acquiredAt;
          expect(initial.pid).toBe(process.pid);
          expect(typeof initial.ownerId).toBe("string");
          expect(initial.ownerId.length).toBeGreaterThanOrEqual(16);

          // Wait longer than ttlMs (200ms) while heartbeat (40ms) keeps renewing
          await sleep(320);

          const renewed = JSON.parse(fs.readFileSync(lockPath, "utf-8")) as {
            acquiredAt: number;
            ownerId: string;
          };
          renewedAcquiredAt = renewed.acquiredAt;
          expect(renewed.ownerId).toBe(initial.ownerId);
        },
        { ttlMs: 200, heartbeatMs: 40 },
      );

      expect(renewedAcquiredAt).toBeGreaterThan(initialAcquiredAt);
      expect(fs.existsSync(lockPath)).toBe(false);
    });

    it("does not overwrite or delete a replacement lock after ownership loss (new inode)", async () => {
      const lockPath = contractLockPath(tmpDir, "ownership-loss-inode");
      const replacementPayload = {
        pid: process.pid,
        acquiredAt: Date.now() + 60_000,
        ownerId: "new-owner-deadbeef",
      };

      await withContractLock(
        lockPath,
        async () => {
          // Simulate another holder taking over via atomic rename (new inode)
          const tmpSwap = `${lockPath}.swap`;
          fs.writeFileSync(
            tmpSwap,
            JSON.stringify(replacementPayload),
            "utf-8",
          );
          fs.renameSync(tmpSwap, lockPath);

          // Give heartbeat multiple chances to fire and notice ownership loss
          await sleep(160);

          const current = JSON.parse(fs.readFileSync(lockPath, "utf-8")) as {
            ownerId: string;
            acquiredAt: number;
          };
          expect(current.ownerId).toBe(replacementPayload.ownerId);
          expect(current.acquiredAt).toBe(replacementPayload.acquiredAt);
        },
        { ttlMs: 200, heartbeatMs: 30 },
      );

      // finally must NOT unlink the new holder's lock file
      expect(fs.existsSync(lockPath)).toBe(true);
      const after = JSON.parse(fs.readFileSync(lockPath, "utf-8")) as {
        ownerId: string;
      };
      expect(after.ownerId).toBe(replacementPayload.ownerId);
    });

    it("does not overwrite or delete a lock modified in place with different ownerId (same inode)", async () => {
      const lockPath = contractLockPath(tmpDir, "ownership-loss-inplace");
      const hijackedPayload = {
        pid: process.pid,
        acquiredAt: Date.now() + 60_000,
        ownerId: "hijacker-owner-1234",
      };

      await withContractLock(
        lockPath,
        async () => {
          // Overwrite same inode directly
          fs.writeFileSync(lockPath, JSON.stringify(hijackedPayload), "utf-8");
          await sleep(160);

          const current = JSON.parse(fs.readFileSync(lockPath, "utf-8")) as {
            ownerId: string;
            acquiredAt: number;
          };
          expect(current.ownerId).toBe(hijackedPayload.ownerId);
          expect(current.acquiredAt).toBe(hijackedPayload.acquiredAt);
        },
        { ttlMs: 200, heartbeatMs: 30 },
      );

      expect(fs.existsSync(lockPath)).toBe(true);
      const after = JSON.parse(fs.readFileSync(lockPath, "utf-8")) as {
        ownerId: string;
      };
      expect(after.ownerId).toBe(hijackedPayload.ownerId);
    });

    it("does not follow symlink replacement during renewal", async () => {
      const lockPath = contractLockPath(tmpDir, "symlink-renew");
      const victimPath = path.join(tmpDir, "victim.txt");
      fs.writeFileSync(victimPath, "SAFE_ORIGINAL", "utf-8");

      await withContractLock(
        lockPath,
        async () => {
          fs.unlinkSync(lockPath);
          fs.symlinkSync(victimPath, lockPath);
          await sleep(160);
        },
        { ttlMs: 200, heartbeatMs: 30 },
      );

      expect(fs.readFileSync(victimPath, "utf-8")).toBe("SAFE_ORIGINAL");
    });
  });

  describe("dual-process competition", () => {
    it("blocks a second live process past TTL while first process renews the lease", async () => {
      const lockPath = contractLockPath(tmpDir, "dual-proc-renew");
      const readyFile = path.join(tmpDir, "holder.ready");
      const releaseFile = path.join(tmpDir, "holder.release");

      const holderScript = `
        import fs from "node:fs";
        import { withContractLock } from "./daemon/core/contract-mutex.ts";
        const lockPath = process.env.LOCK_PATH;
        const readyFile = process.env.READY_FILE;
        const releaseFile = process.env.RELEASE_FILE;
        await withContractLock(lockPath, async () => {
          fs.writeFileSync(readyFile, String(process.pid), "utf-8");
          while (!fs.existsSync(releaseFile)) {
            await new Promise((r) => setTimeout(r, 20));
          }
        }, { ttlMs: 220, heartbeatMs: 40 });
        console.log("HOLDER_OK");
      `;

      const contenderScript = `
        import { withContractLock, ConcurrencyError } from "./daemon/core/contract-mutex.ts";
        const lockPath = process.env.LOCK_PATH;
        try {
          await withContractLock(lockPath, async () => {
            console.log("CONTENDER_ACQUIRED_UNEXPECTEDLY");
          }, { ttlMs: 220, heartbeatMs: 40 });
          process.exit(2);
        } catch (err) {
          if (err instanceof ConcurrencyError) {
            console.log("CONTENDER_BLOCKED");
            process.exit(0);
          }
          console.error(err);
          process.exit(3);
        }
      `;

      const holderPromise = runChild(holderScript, {
        LOCK_PATH: lockPath,
        READY_FILE: readyFile,
        RELEASE_FILE: releaseFile,
      });

      // Wait until holder acquires the lock
      const deadline = Date.now() + 10_000;
      while (!fs.existsSync(readyFile) && Date.now() < deadline) {
        await sleep(25);
      }
      expect(fs.existsSync(readyFile)).toBe(true);

      // Sleep beyond TTL (220ms) so ONLY active lease renewal keeps the lock alive
      await sleep(360);

      const contender = await runChild(contenderScript, {
        LOCK_PATH: lockPath,
      });
      expect(contender.code).toBe(0);
      expect(contender.stdout.trim()).toBe("CONTENDER_BLOCKED");

      // Release holder and verify clean unlock
      fs.writeFileSync(releaseFile, "go", "utf-8");
      const holder = await holderPromise;
      expect(holder.code).toBe(0);
      expect(holder.stdout.trim()).toBe("HOLDER_OK");
      expect(fs.existsSync(lockPath)).toBe(false);

      // Subsequent acquisition succeeds
      await expect(
        withContractLock(lockPath, async () => "ok", {
          ttlMs: 220,
          heartbeatMs: 40,
        }),
      ).resolves.toBe("ok");
    }, 25_000);

    it("allows exactly one winner when two processes race simultaneously", async () => {
      const lockPath = contractLockPath(tmpDir, "dual-proc-race");
      const goFile = path.join(tmpDir, "race.go");

      const racerScript = `
        import fs from "node:fs";
        import { withContractLock, ConcurrencyError } from "./daemon/core/contract-mutex.ts";
        const lockPath = process.env.LOCK_PATH;
        const goFile = process.env.GO_FILE;
        while (!fs.existsSync(goFile)) {
          await new Promise((r) => setTimeout(r, 5));
        }
        try {
          await withContractLock(lockPath, async () => {
            await new Promise((r) => setTimeout(r, 250));
          }, { ttlMs: 2000, heartbeatMs: 100 });
          console.log("WON");
        } catch (err) {
          if (err instanceof ConcurrencyError) {
            console.log("LOST");
          } else {
            console.error(err);
            process.exit(2);
          }
        }
      `;

      const p1 = runChild(racerScript, {
        LOCK_PATH: lockPath,
        GO_FILE: goFile,
      });
      const p2 = runChild(racerScript, {
        LOCK_PATH: lockPath,
        GO_FILE: goFile,
      });

      // Let both children boot tsx and spin on goFile
      await sleep(800);
      fs.writeFileSync(goFile, "1", "utf-8");

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1.code).toBe(0);
      expect(r2.code).toBe(0);
      const outcomes = [r1.stdout.trim(), r2.stdout.trim()].sort();
      expect(outcomes).toEqual(["LOST", "WON"]);
      expect(fs.existsSync(lockPath)).toBe(false);
    }, 25_000);
  });
});
