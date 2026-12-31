import type { ContainerHostPort } from "../sandbox/container-host";

/**
 * Explicit MODEL_GATEWAY wiring: Worker container execution is refused while
 * the gateway child is not ready or has exited unexpectedly. The proxy keeps
 * the underlying DockerContainerHost instance/methods intact (including A1's
 * overlay capability) and never falls back to host/direct execution.
 */
export function withModelGatewayReadinessGate(
  host: ContainerHostPort,
  assertGatewayReady: () => void,
): ContainerHostPort {
  const guardedRun: ContainerHostPort["run"] = async (
    input,
    signal,
    callbacks,
  ) => {
    try {
      assertGatewayReady();
    } catch (err) {
      return {
        exitCode: null,
        stdout: "",
        stderr: err instanceof Error ? err.message : String(err),
        via: "rejected",
        rejection: "HOST_UNAVAILABLE",
        durationMs: 0,
      };
    }
    return host.run(input, signal, callbacks);
  };
  const guardedIsAvailable = (): boolean => {
    try {
      assertGatewayReady();
    } catch {
      return false;
    }
    return host.isAvailable();
  };
  return new Proxy(host as unknown as object, {
    get(target, prop) {
      if (prop === "run") return guardedRun;
      if (prop === "isAvailable") return guardedIsAvailable;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as unknown as ContainerHostPort;
}
