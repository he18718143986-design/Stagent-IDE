/**
 * 编辑器文件外部刷新冲突策略（FE-005）。
 * 同一文件在用户存在未保存编辑时收到 reloadKey 变化，不得静默覆盖用户缓冲区。
 */

export type ReloadResolution =
  { action: "replace" } | { action: "defer_conflict" } | { action: "noop" };

export function resolveExternalFileReload(params: {
  isSameFile: boolean;
  isDirty: boolean;
  incomingContent: string;
  currentContent: string;
  currentSaved: string;
}): ReloadResolution {
  if (!params.isSameFile) {
    return { action: "replace" };
  }
  if (params.incomingContent === params.currentSaved) {
    return { action: "noop" };
  }
  if (!params.isDirty) {
    return { action: "replace" };
  }
  if (params.incomingContent === params.currentContent) {
    return { action: "replace" };
  }
  return { action: "defer_conflict" };
}
