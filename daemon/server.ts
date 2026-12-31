import { execFileSync } from "node:child_process";
import { DaemonFacade } from "./daemon-facade";
import { createDaemonServices } from "./composition/daemon-services";
import { handleHttpRequestRoute } from "./http/http-router";
import {
  pickFolderMacOS,
  type PickFolderResult,
} from "./desktop/macos-folder-picker";
import type { DaemonServerOptions } from "./server-options";
export {
  DEFAULT_PERSISTENCE_GC_INTERVAL_MS,
  E_MODEL_GATEWAY_CHILD_UNAVAILABLE,
} from "./server-options";
export type {
  DaemonServerOptions,
  DaemonStatusResponse,
  ModelGatewayChildFault,
  ModelGatewayChildWiringOptions,
  PersistenceRecoveryReport,
} from "./server-options";

/**
 * Stagent Daemon 入口。
 * 负责组合服务、挂接 HTTP 路由入口，并保留 spawn-whitelist 放行的
 * `execFileSync` 边界（系统选夹）；运行态与公开行为由 DaemonFacade 及其
 * 背后的各领域服务承载。
 */
export class StagentDaemon extends DaemonFacade {
  constructor(options: DaemonServerOptions) {
    super(createDaemonServices(options));
    this.services.setBroadcastDispatch((type, payload) =>
      this.broadcast(type, payload),
    );
    this.services.lifecycle.setHttpRequestHandler((req, res) => {
      void handleHttpRequestRoute(this, req, res);
    });
  }

  /** legacy child_process 边界（spawn-whitelist 仅放行 daemon/server.ts）：系统选夹。 */
  pickFolder(): PickFolderResult {
    return pickFolderMacOS({ execFileSync });
  }
}

export function createDaemon(options: DaemonServerOptions): StagentDaemon {
  return new StagentDaemon(options);
}
