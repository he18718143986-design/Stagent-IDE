import type http from "node:http";
import type { ContractOrchestrator } from "../pipeline/orchestrator";
import { getDefaultWitnessNonceStore } from "../pipeline/sandbox-witness-nonce";
import { dispatchNonceProbe } from "../pipeline/sandbox-witness-nonce-http";

export interface NonceProbeRouteHost {
  readonly repoRoot: string;
  readonly orchestrator: ContractOrchestrator;
  readJsonBody(req: http.IncomingMessage): Promise<unknown>;
  sendJson(res: http.ServerResponse, status: number, body: unknown): void;
}

/**
 * TASK-P1.18：Nonce HTTP 验收 / 运维探口。
 * 鉴权已在路由入口用 isAuthorized 完成；此处只做方法限制与薄封装分发。
 * 签发条件仍按合同权威 control_mode 判断，不改编排器，不伪造 Nonce。
 */
export async function handleNonceProbeRoute(
  host: NonceProbeRouteHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
): Promise<void> {
  if (method !== "POST") {
    host.sendJson(res, 405, {
      error: "Method Not Allowed",
      path: pathname,
    });
    return;
  }
  let body: unknown;
  try {
    body = await host.readJsonBody(req);
  } catch (err) {
    host.sendJson(res, 400, {
      error: (err as Error).message,
      code: "E_NONCE_PROBE_PARAM_INVALID",
    });
    return;
  }
  const result = dispatchNonceProbe({
    pathname,
    body,
    store: getDefaultWitnessNonceStore({ repoRoot: host.repoRoot }),
    lookupContract: (contractId) => {
      const contract = host.orchestrator.getStore().get(contractId);
      if (!contract) {
        return { found: false };
      }
      return {
        found: true,
        control_mode: contract.worker_spec.control_mode,
        contract_revision: contract.contract_revision,
      };
    },
  });
  host.sendJson(res, result.status, result.body);
}
