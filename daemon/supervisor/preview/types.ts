/** 真机预览端口区间（与 Demo 4100–4110 错开） */
export const REAL_PREVIEW_PORT_RANGE = { start: 4200, end: 4210 } as const;

export const REAL_PREVIEW_ENTRY = "index.html" as const;

export const MAX_REAL_PREVIEW_FILE_BYTES = 2 * 1024 * 1024;

export interface RealPreviewHandle {
  readonly url: string;
  readonly port: number;
  readonly contract_id: string;
  /** attach 模式无自建进程时为 null */
  readonly owned: boolean;
}

/** W8a / D6: Real App Preview must fail closed without an isolated container and immutable digest. */
export const E_PREVIEW_CONTAINER_BLOCKED = "E_PREVIEW_CONTAINER_BLOCKED";

const IMMUTABLE_IMAGE_DIGEST_RE =
  /^[a-z0-9]+([._-][a-z0-9]+)*(\/[a-z0-9]+([._-][a-z0-9]+)*)*@sha256:[0-9a-f]{64}$/i;

export class PreviewContainerBlockedError extends Error {
  readonly code = E_PREVIEW_CONTAINER_BLOCKED;
  readonly reason: string;
  constructor(reason: string) {
    super(`[${E_PREVIEW_CONTAINER_BLOCKED}] ${reason}`);
    this.name = "PreviewContainerBlockedError";
    this.reason = reason;
  }
}

export function isApprovedImmutablePreviewImage(
  imageRef: string | undefined | null,
): imageRef is string {
  if (typeof imageRef !== "string") return false;
  const trimmed = imageRef.trim();
  if (!trimmed) return false;
  // Governance baseline §6: verification container image identity cannot be reused as Preview isolation proof.
  if (trimmed.toLowerCase().includes("ide-verification")) return false;
  return IMMUTABLE_IMAGE_DIGEST_RE.test(trimmed);
}

export interface PreviewIdentityHeader {
  readonly name: string;
  readonly value: string;
}

export const PREVIEW_IDENTITY_HEADER_NAME = "x-stagent-preview-candidate";
export const E_REAL_PREVIEW_IDENTITY_UNVERIFIED =
  "E_REAL_PREVIEW_IDENTITY_UNVERIFIED";
export const E_PREVIEW_CLEANUP_FAILED = "E_PREVIEW_CLEANUP_FAILED";

export class PreviewCleanupFailedError extends Error {
  readonly code = E_PREVIEW_CLEANUP_FAILED;
  override readonly cause: unknown;
  constructor(message: string, cause?: unknown) {
    super(`[${E_PREVIEW_CLEANUP_FAILED}] ${message}`);
    this.name = "PreviewCleanupFailedError";
    this.cause = cause;
  }
}

export interface PreviewContainerHostPort {
  readonly approvedImageDigest: string | null;
  startPreview(options: {
    readonly contractId: string;
    readonly worktreeDir: string;
    readonly port: number;
    readonly command: string;
    readonly args: readonly string[];
    readonly env: Record<string, string>;
    readonly identityHeader?: PreviewIdentityHeader;
  }): Promise<{
    readonly pid: number;
    readonly url: string;
    readonly stderr: () => string;
    readonly stop: () => Promise<void>;
  }>;
}
