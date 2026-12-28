import { describe, it, expect } from "vitest";
import {
  assertAliasExtraArgsAllowed,
  CommandPolicyError,
} from "../../daemon/runner/command-policy";

describe("command-policy: assertAliasExtraArgsAllowed (AUD-P1-03)", () => {
  it.each([
    {
      executable: "node",
      templateArgs: ["--require", "foo.js"],
      extraArgs: ["evil.js"],
    },
    { executable: "node", templateArgs: ["-r", "tsx"], extraArgs: ["evil.ts"] },
    {
      executable: "node",
      templateArgs: ["--import", "./hook.mjs"],
      extraArgs: ["evil.mjs"],
    },
    {
      executable: "node",
      templateArgs: ["--loader", "./loader.mjs"],
      extraArgs: ["evil.mjs"],
    },
    {
      executable: "node",
      templateArgs: ["-e", "console.log(1)"],
      extraArgs: ["extra"],
    },
    { executable: "node", templateArgs: ["--eval", "1"], extraArgs: ["extra"] },
    { executable: "node", templateArgs: ["-p", "1+1"], extraArgs: ["extra"] },
    {
      executable: "node",
      templateArgs: ["-C", "development"],
      extraArgs: ["evil.js"],
    },
    {
      executable: "python3",
      templateArgs: ["-c", "print(1)"],
      extraArgs: ["extra"],
    },
    {
      executable: "python3",
      templateArgs: ["-W", "ignore"],
      extraArgs: ["evil.py"],
    },
    {
      executable: "bash",
      templateArgs: ["-o", "pipefail"],
      extraArgs: ["evil.sh"],
    },
    { executable: "node", templateArgs: ["--"], extraArgs: ["evil.js"] },
    { executable: "node", templateArgs: [], extraArgs: ["evil.js"] },
  ])(
    "rejects $executable $templateArgs with extraArgs $extraArgs as BARE_INTERPRETER",
    ({ executable, templateArgs, extraArgs }) => {
      try {
        assertAliasExtraArgsAllowed({ executable, templateArgs, extraArgs });
        expect.unreachable("Expected CommandPolicyError");
      } catch (err) {
        expect(err).toBeInstanceOf(CommandPolicyError);
        expect((err as CommandPolicyError).violation).toBe("BARE_INTERPRETER");
      }
    },
  );

  it.each([
    {
      executable: "node",
      templateArgs: ["scripts/ok.js"],
      extraArgs: ["arg1"],
    },
    {
      executable: "node",
      templateArgs: ["-r", "tsx", "scripts/ok.ts"],
      extraArgs: ["arg1"],
    },
    {
      executable: "node",
      templateArgs: ["--", "scripts/ok.js"],
      extraArgs: ["arg1"],
    },
    {
      executable: "python3",
      templateArgs: ["-m", "pytest"],
      extraArgs: ["tests/a.py"],
    },
    {
      executable: "vitest",
      templateArgs: ["run"],
      extraArgs: ["tests/foo.test.ts"],
    },
  ])(
    "allows positional extraArgs for $executable $templateArgs",
    ({ executable, templateArgs, extraArgs }) => {
      expect(() =>
        assertAliasExtraArgsAllowed({ executable, templateArgs, extraArgs }),
      ).not.toThrow();
    },
  );

  it("still blocks eval flags, stdin script, option injection, and launchers", () => {
    expect(() =>
      assertAliasExtraArgsAllowed({
        executable: "node",
        templateArgs: ["scripts/ok.js"],
        extraArgs: ["-e"],
      }),
    ).toThrow(CommandPolicyError);

    expect(() =>
      assertAliasExtraArgsAllowed({
        executable: "node",
        templateArgs: ["scripts/ok.js"],
        extraArgs: ["-"],
      }),
    ).toThrow(CommandPolicyError);

    expect(() =>
      assertAliasExtraArgsAllowed({
        executable: "node",
        templateArgs: ["scripts/ok.js"],
        extraArgs: ["--inspect"],
      }),
    ).toThrow(CommandPolicyError);

    expect(() =>
      assertAliasExtraArgsAllowed({
        executable: "npx",
        templateArgs: ["vitest"],
        extraArgs: ["other"],
      }),
    ).toThrow(CommandPolicyError);
  });
});
