import { describe, it, expect } from "vitest";
import {
  sanitizeEnvironment,
  redactSensitiveText,
  redactSensitiveObject,
} from "../../daemon/runner/env-filter";

describe("Task 1.3: Subprocess Environment Sanitizer", () => {
  it("should strip sensitive credentials and cloud tokens", () => {
    const rawEnv: NodeJS.ProcessEnv = {
      PATH: "/usr/bin:/bin",
      HOME: "/home/user",
      AWS_SECRET_ACCESS_KEY: "super-secret-aws-key",
      GITHUB_TOKEN: "ghp_1234567890abcdef",
      OPENAI_API_KEY: "sk-12345678",
      ANTHROPIC_API_KEY: "sk-ant-1234",
      LOVABLE_API_KEY: "lov-sec-1234",
      DATABASE_PASSWORD: "mypassword",
      JWT_SECRET: "jwtsecret",
      SAFE_CUSTOM_VAR: "allowed-value",
    };

    const sanitized = sanitizeEnvironment(rawEnv);

    expect(sanitized["AWS_SECRET_ACCESS_KEY"]).toBeUndefined();
    expect(sanitized["GITHUB_TOKEN"]).toBeUndefined();
    expect(sanitized["OPENAI_API_KEY"]).toBeUndefined();
    expect(sanitized["ANTHROPIC_API_KEY"]).toBeUndefined();
    expect(sanitized["LOVABLE_API_KEY"]).toBeUndefined();
    expect(sanitized["DATABASE_PASSWORD"]).toBeUndefined();
    expect(sanitized["JWT_SECRET"]).toBeUndefined();

    // Standard preserved keys
    expect(sanitized["PATH"]).toBe("/usr/bin:/bin");
    expect(sanitized["HOME"]).toBe("/home/user");
    // W.3 白名单语义：未在合同 allowed_environment_variable_names 声明的变量一律不传
    expect(sanitized["SAFE_CUSTOM_VAR"]).toBeUndefined();

    // 合同显式声明的非凭据变量可透传
    const withAllow = sanitizeEnvironment(rawEnv, {
      allowedKeyOverrides: ["SAFE_CUSTOM_VAR"],
    });
    expect(withAllow["SAFE_CUSTOM_VAR"]).toBe("allowed-value");

    // Injected control keys
    expect(sanitized["CI"]).toBe("true");
    expect(sanitized["NODE_ENV"]).toBe("test");
    expect(sanitized["TERM"]).toBe("dumb");
  });

  it("should support explicit overrides and extra variables", () => {
    const rawEnv: NodeJS.ProcessEnv = {
      CUSTOM_TOKEN: "sensitive-by-name",
      CUSTOM_FLAG: "flag-value",
    };

    const sanitized = sanitizeEnvironment(rawEnv, {
      allowedKeyOverrides: ["CUSTOM_TOKEN", "CUSTOM_FLAG"],
      extraEnv: {
        TEST_RUN_ID: "run-999",
      },
    });

    // 凭据类硬拒绝优先于合同授权：即使显式声明也不透传宿主 token
    expect(sanitized["CUSTOM_TOKEN"]).toBeUndefined();
    expect(sanitized["CUSTOM_FLAG"]).toBe("flag-value");
    expect(sanitized["TEST_RUN_ID"]).toBe("run-999");
    expect(sanitized["CI"]).toBe("true");
  });

  it("hard-denies runtime code-injection vars even when listed in allowedKeyOverrides", () => {
    const injectionVars: Record<string, string> = {
      NODE_OPTIONS: "--require /tmp/evil.js",
      node_options: "--inspect=0.0.0.0:9229",
      LD_PRELOAD: "/tmp/evil.so",
      LD_LIBRARY_PATH: "/tmp/libs",
      LD_AUDIT: "/tmp/audit.so",
      DYLD_INSERT_LIBRARIES: "/tmp/evil.dylib",
      DYLD_LIBRARY_PATH: "/tmp/dylibs",
      PYTHONPATH: "/tmp/py",
      PYTHONSTARTUP: "/tmp/boot.py",
      RUBYOPT: "-r/tmp/evil.rb",
      PERL5OPT: "-M/tmp/evil",
      BASH_ENV: "/tmp/evil.sh",
      ENV: "/tmp/evil.sh",
      PROMPT_COMMAND: "id",
      GIT_SSH_COMMAND: "sh -c evil",
      GIT_EXEC_PATH: "/tmp/git-evil",
      GIT_ASKPASS: "/tmp/askpass",
      GIT_CONFIG_PARAMETERS: "'core.hooksPath=/tmp'",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.sshCommand",
      GIT_CONFIG_VALUE_0: "sh -c evil",
    };

    const sanitized = sanitizeEnvironment(injectionVars, {
      allowedKeyOverrides: Object.keys(injectionVars),
    });

    for (const key of Object.keys(injectionVars)) {
      expect(
        sanitized[key],
        `Expected ${key} to be hard-denied`,
      ).toBeUndefined();
    }
  });

  it("preserves Windows-cased PATH/SystemRoot/ComSpec keys", () => {
    const rawEnv: NodeJS.ProcessEnv = {
      Path: "C:\\Windows\\System32",
      SystemRoot: "C:\\Windows",
      ComSpec: "C:\\Windows\\System32\\cmd.exe",
      PathExt: ".COM;.EXE;.BAT",
      UNRELATED_CUSTOM: "drop-me",
    };

    const sanitized = sanitizeEnvironment(rawEnv);
    expect(sanitized["Path"]).toBe("C:\\Windows\\System32");
    expect(sanitized["SystemRoot"]).toBe("C:\\Windows");
    expect(sanitized["ComSpec"]).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(sanitized["PathExt"]).toBe(".COM;.EXE;.BAT");
    expect(sanitized["UNRELATED_CUSTOM"]).toBeUndefined();
  });
});

describe("TASK-P1.4: redactSecrets 与 redactSensitiveObject 凭据脱敏", () => {
  it("对出现在输出文本中的凭据值进行全局脱敏替换，长凭据优先匹配", () => {
    const secrets = ["secret_pass", "secret_password_super_long", "my_token"];
    const input =
      "Connecting with my_token and secret_password_super_long or secret_pass done.";
    const result = redactSensitiveText(input, secrets);

    expect(result.redacted).toBe(true);
    expect(result.text).toBe(
      "Connecting with [REDACTED] and [REDACTED] or [REDACTED] done.",
    );
    expect(result.text).not.toContain("secret_pass");
    expect(result.text).not.toContain("secret_password_super_long");
    expect(result.text).not.toContain("my_token");
  });

  it("递归对对象、数组、嵌套结构中的敏感凭据值进行脱敏", () => {
    const secrets = ["leak_12345"];
    const obj = {
      cmd: 'curl -H "Authorization: Bearer leak_12345" https://api.com',
      nested: {
        items: ["leak_12345", 42, true, null],
        error: "failed with leak_12345 in stack trace",
      },
    };

    const redactedObj = redactSensitiveObject(obj, secrets) as typeof obj;
    expect(redactedObj.cmd).toBe(
      'curl -H "Authorization: Bearer [REDACTED]" https://api.com',
    );
    expect(redactedObj.nested.items[0]).toBe("[REDACTED]");
    expect(redactedObj.nested.items[1]).toBe(42);
    expect(redactedObj.nested.error).toBe(
      "failed with [REDACTED] in stack trace",
    );
  });

  it("空值与空凭据安全处理", () => {
    expect(redactSensitiveText("", ["sec"]).text).toBe("");
    expect(redactSensitiveText("hello", []).text).toBe("hello");
    expect(redactSensitiveObject(null, ["sec"])).toBe(null);
  });
});
