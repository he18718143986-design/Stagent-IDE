import { RequirementsStore } from "../supervisor/specs/requirements-store";

/**
 * Owns small daemon-wide mutable state that remains exposed through the legacy
 * facade API. The facade is an adapter; it does not own these resources.
 */
export class DaemonRuntimeState {
  /** Legacy public contract list, retained with its existing mutable semantics. */
  activeContracts: string[] = [];

  private requirementsStoreInstance: RequirementsStore | null = null;

  constructor(private readonly repoRoot: string) {}

  /** TASK-S.5: lazy creation avoids touching the specs directory on unrelated startup paths. */
  get requirementsStore(): RequirementsStore {
    if (this.requirementsStoreInstance === null) {
      this.requirementsStoreInstance = new RequirementsStore(this.repoRoot);
    }
    return this.requirementsStoreInstance;
  }
}
