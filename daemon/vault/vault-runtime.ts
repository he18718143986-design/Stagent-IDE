import { appendDaemonLog } from "../core/debug-log";
import {
  createVault,
  getActiveVault,
  setActiveVault,
  type Vault,
} from "./index";

/**
 * TASK-L.14：进程级凭据保险库句柄。启动时 hydrate；写接口懒建；停机卸下。
 */
export class VaultRuntime {
  private vault: Vault | null = null;

  constructor(private readonly repoRoot: string) {}

  /** 当前实例句柄，否则全局活动保险库（与既有 `this.vault ?? getActiveVault()` 同义）。 */
  get(): Vault | null {
    return this.vault ?? getActiveVault();
  }

  /** 启动时挂载凭据保险库（钥匙串优先，否则加密文件；测可设 STAGENT_VAULT_BACKEND）。 */
  async initializeForStart(): Promise<void> {
    try {
      this.vault = await createVault({ repoRoot: this.repoRoot });
      setActiveVault(this.vault);
    } catch (err) {
      // 保险库失败不挡 Daemon 启动；HTTP 写接口会报错
      this.vault = null;
      setActiveVault(null);
      try {
        appendDaemonLog(this.repoRoot, {
          level: "warn",
          kind: "vault_init_failed",
          detail: { message: (err as Error).message },
        });
      } catch {
        /* ignore */
      }
    }
  }

  /** 写接口：缺失则懒建并设为活动保险库。 */
  async ensureForWrite(): Promise<Vault> {
    let vault = this.get();
    if (!vault) {
      vault = await createVault({ repoRoot: this.repoRoot });
      this.vault = vault;
      setActiveVault(vault);
    }
    return vault;
  }

  /** 停机卸下。 */
  clear(): void {
    this.vault = null;
    setActiveVault(null);
  }
}
