import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  generateEvidenceKeyPair,
  resetDefaultKeyPairCache,
  savePrivateKeyWith0400,
} from "../../daemon/pipeline/evidence-signer";
import { safeRmSync } from "./tmp";

/**
 * 为单条/单套测试分配独立的 Ed25519 Evidence 签名密钥目录（位于仓库外临时目录，满足 0400 与路径隔离），
 * 避免并行 Vitest worker 竞争 ~/.stagent/keys/ 下的全局默认密钥对导致间歇验签失败。
 */
export function useIsolatedEvidenceSignerKeys(prefix = "stagent-test-keys-"): {
  keyDir: string;
  privateKeyPath: string;
  publicKeyPath: string;
  cleanup: () => void;
} {
  const prevPriv = process.env["STAGENT_EVIDENCE_PRIVATE_KEY_PATH"];
  const prevPub = process.env["STAGENT_EVIDENCE_PUBLIC_KEY_PATH"];

  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const privateKeyPath = path.join(keyDir, "evidence-ed25519.pem");
  const publicKeyPath = path.join(keyDir, "evidence-ed25519.pub.pem");
  const pair = generateEvidenceKeyPair();
  savePrivateKeyWith0400(privateKeyPath, pair.privateKeyPem);
  fs.writeFileSync(publicKeyPath, pair.publicKeyPem, "utf8");

  process.env["STAGENT_EVIDENCE_PRIVATE_KEY_PATH"] = privateKeyPath;
  process.env["STAGENT_EVIDENCE_PUBLIC_KEY_PATH"] = publicKeyPath;
  resetDefaultKeyPairCache();

  return {
    keyDir,
    privateKeyPath,
    publicKeyPath,
    cleanup: () => {
      if (prevPriv === undefined) {
        delete process.env["STAGENT_EVIDENCE_PRIVATE_KEY_PATH"];
      } else {
        process.env["STAGENT_EVIDENCE_PRIVATE_KEY_PATH"] = prevPriv;
      }
      if (prevPub === undefined) {
        delete process.env["STAGENT_EVIDENCE_PUBLIC_KEY_PATH"];
      } else {
        process.env["STAGENT_EVIDENCE_PUBLIC_KEY_PATH"] = prevPub;
      }
      resetDefaultKeyPairCache();
      safeRmSync(keyDir);
    },
  };
}
