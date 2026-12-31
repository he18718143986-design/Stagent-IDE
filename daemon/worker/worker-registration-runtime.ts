import type { AdapterRegistry } from "./adapter-registry";
import { WorkerRegistrationService } from "./verify/worker-registration-service";

export interface WorkerRegistrationRuntimeOptions {
  repoRoot: string;
  registry: AdapterRegistry;
}

/**
 * TASK-W.7：懒建自助注册服务（首次访问 `/api/workers*` 时才触碰 `.stagent/`）。
 */
export class WorkerRegistrationRuntime {
  private serviceInstance: WorkerRegistrationService | null = null;

  constructor(private readonly options: WorkerRegistrationRuntimeOptions) {}

  service(): WorkerRegistrationService {
    if (this.serviceInstance === null) {
      this.serviceInstance = new WorkerRegistrationService({
        repoRoot: this.options.repoRoot,
        registry: this.options.registry,
      });
    }
    return this.serviceInstance;
  }
}
