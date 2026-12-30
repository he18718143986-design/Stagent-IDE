import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  E_INVALID_CONTRACT_ID,
  MAX_CONTRACT_ID_LENGTH,
  contractIdSchema,
  createContractDraft,
  isSafeContractId,
  softwareContractSchema,
} from "../../src/lib/contract.schema";
import {
  ContractStore,
  InvalidContractIdError,
} from "../../daemon/pipeline/contract-store";

const VALID_IDS = [
  "c1",
  "legacy",
  "CTR-1",
  "c-p01a-3",
  "contract_legacy_p170",
  "contract_1796382160293_2ujcu",
  "test-contract-001",
  "a".repeat(MAX_CONTRACT_ID_LENGTH),
];

const INVALID_IDS = [
  "",
  ".",
  "..",
  "../escape",
  "../../etc/passwd",
  "..\\escape",
  "foo/bar",
  "foo\\bar",
  "/abs/path",
  "C:\\Windows\\System32\\cmd",
  "%2e%2e%2fpwn",
  "a%2fb",
  "a%5cb",
  "contract\0evil",
  "contract with space",
  "contract\nnewline",
  "contract.json",
  "．．/escape",
  "con",
  "NUL",
  "com1",
  "lpt9",
  "a".repeat(MAX_CONTRACT_ID_LENGTH + 1),
];

describe("I-01 / F-01: contract_id path boundary hardening", () => {
  let repoRoot: string;
  let outsideDir: string;
  let store: ContractStore;

  beforeEach(() => {
    repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-i01-repo-"));
    outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-i01-outside-"));
    store = new ContractStore(repoRoot);
  });

  afterEach(() => {
    fs.rmSync(repoRoot, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  it("accepts legacy and standard contract_id formats in both Schema and Store", () => {
    for (const id of VALID_IDS) {
      expect(isSafeContractId(id), `isSafeContractId(${id})`).toBe(true);
      expect(contractIdSchema.safeParse(id).success).toBe(true);
      const draft = createContractDraft({
        title: `Valid ${id}`,
        description: "legacy compatibility test",
        acceptanceCriteria: ["passes validation"],
        writablePaths: ["src/example.ts"],
      });
      const candidate = softwareContractSchema.parse({
        ...draft,
        contract_id: id,
      });
      const saved = store.save(candidate);
      expect(saved.contract_id).toBe(id);
      const loaded = store.get(id);
      expect(loaded?.contract_id).toBe(id);
      const fp = store.filePath(id);
      expect(path.dirname(fp)).toBe(path.resolve(store.directory));
      expect(path.basename(fp)).toBe(`${id}.json`);
    }
  });

  it("rejects traversal, absolute, encoded, control, reserved, and overlong IDs at Schema and Store layers with zero side effects", () => {
    const beforeRepo = fs.readdirSync(repoRoot, { recursive: true });
    const beforeOutside = fs.readdirSync(outsideDir, { recursive: true });
    const beforeContracts = fs.readdirSync(store.directory);

    for (const badId of INVALID_IDS) {
      expect(
        isSafeContractId(badId),
        `isSafeContractId(${JSON.stringify(badId)})`,
      ).toBe(false);
      expect(
        contractIdSchema.safeParse(badId).success,
        `schema(${JSON.stringify(badId)})`,
      ).toBe(false);

      expect(() => store.filePath(badId)).toThrowError(InvalidContractIdError);
      try {
        store.filePath(badId);
      } catch (err) {
        expect((err as InvalidContractIdError).code).toBe(
          E_INVALID_CONTRACT_ID,
        );
      }

      expect(() => store.getWithMigration(badId)).toThrowError(
        InvalidContractIdError,
      );
      expect(store.get(badId)).toBeNull();

      const draft = createContractDraft({
        title: "Bad contract",
        description: "must fail before write",
        acceptanceCriteria: ["rejected"],
        writablePaths: ["src/example.ts"],
      });
      expect(() => store.save({ ...draft, contract_id: badId })).toThrow();
    }

    expect(fs.readdirSync(repoRoot, { recursive: true })).toEqual(beforeRepo);
    expect(fs.readdirSync(outsideDir, { recursive: true })).toEqual(
      beforeOutside,
    );
    expect(fs.readdirSync(store.directory)).toEqual(beforeContracts);
  });

  it("rejects direct Store.filePath escape targeting an outside absolute file", () => {
    const targetOutside = path.join(outsideDir, "sentinel");
    expect(() => store.filePath(targetOutside)).toThrowError(
      InvalidContractIdError,
    );
    expect(fs.existsSync(`${targetOutside}.json`)).toBe(false);
  });

  it("rejects pre-existing symlink inside contracts directory without reading or overwriting target", () => {
    if (process.platform === "win32") return;
    const outsideSecret = path.join(outsideDir, "secret.json");
    const sentinel = JSON.stringify({ sentinel: "do-not-touch" });
    fs.writeFileSync(outsideSecret, sentinel, "utf8");

    const symlinkId = "symlink-escape-test";
    const symlinkPath = path.join(store.directory, `${symlinkId}.json`);
    fs.symlinkSync(outsideSecret, symlinkPath);

    expect(() => store.filePath(symlinkId)).toThrowError(
      InvalidContractIdError,
    );
    expect(() => store.getWithMigration(symlinkId)).toThrowError(
      InvalidContractIdError,
    );
    expect(store.get(symlinkId)).toBeNull();

    const draft = createContractDraft({
      title: "Symlink overwrite attempt",
      description: "must fail closed",
      acceptanceCriteria: ["rejected"],
      writablePaths: ["src/example.ts"],
    });
    expect(() => store.save({ ...draft, contract_id: symlinkId })).toThrowError(
      InvalidContractIdError,
    );

    expect(fs.readFileSync(outsideSecret, "utf8")).toBe(sentinel);
  });
});
