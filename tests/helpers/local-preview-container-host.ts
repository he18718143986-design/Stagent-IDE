import { spawn } from "node:child_process";
import type { PreviewContainerHostPort } from "../../daemon/supervisor/preview/types";

/**
 * 仅供测试：本机进程版 PreviewContainerHostPort。
 *
 * W8a / D6 之后，startAppPreview 没有容器宿主就直接 fail closed
 * （E_PREVIEW_CONTAINER_BLOCKED），CI 上也没有获批的预览镜像。
 * 这里用同一个接口在本机起进程，让 runner 的 waitReady / stderr / stop / 端口释放
 * 逻辑可以在 ubuntu、windows、macOS 上稳定测试，不依赖 Docker。
 * 生产代码不得引用本文件。
 */
export const TEST_PREVIEW_IMAGE_DIGEST =
  "stagent/test-preview@sha256:" + "0".repeat(64);

export function createLocalPreviewContainerHost(): PreviewContainerHostPort {
  return {
    approvedImageDigest: TEST_PREVIEW_IMAGE_DIGEST,
    async startPreview({ worktreeDir, port, command, args, env }) {
      const child = spawn(command, [...args], {
        cwd: worktreeDir,
        env,
        shell: false,
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
      });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr = (stderr + chunk.toString("utf8")).slice(-8_192);
      });
      await new Promise<void>((resolve, reject) => {
        child.once("spawn", () => resolve());
        child.once("error", reject);
      });
      const exited = new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) resolve();
        else child.once("exit", () => resolve());
      });
      return {
        pid: child.pid ?? -1,
        url: `http://127.0.0.1:${port}/`,
        stderr: () => stderr,
        stop: async () => {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill();
          }
          await exited;
        },
      };
    },
  };
}
