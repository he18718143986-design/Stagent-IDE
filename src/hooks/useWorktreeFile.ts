import { useCallback, useEffect, useRef, useState } from "react";
import { resolveExternalFileReload } from "@/lib/worktree-reload";

export interface WorktreeFileIO {
  read(path: string): Promise<{ content: string; writable: boolean }>;
  save(path: string, content: string): Promise<void>;
}

/** TASK-C.3：读取 / 保存编辑器文件；reloadKey 变化时按冲突策略刷新，绝不静默覆盖未保存编辑（FE-005） */
export function useWorktreeFile(
  io: WorktreeFileIO | null,
  path: string,
  reloadKey = 0,
) {
  const [content, setContent] = useState<string>("");
  const [saved, setSaved] = useState<string>("");
  const [writable, setWritable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [externalUpdate, setExternalUpdate] = useState<{
    content: string;
    writable: boolean;
  } | null>(null);

  const loadedKeyRef = useRef<{ io: WorktreeFileIO | null; path: string }>({
    io: null,
    path: "",
  });
  const contentRef = useRef(content);
  const savedRef = useRef(saved);
  contentRef.current = content;
  savedRef.current = saved;

  useEffect(() => {
    if (!io) {
      setLoading(false);
      setError("连接后台服务后才能打开文件");
      setExternalUpdate(null);
      return;
    }
    const isSameFile =
      loadedKeyRef.current.io === io && loadedKeyRef.current.path === path;
    let cancelled = false;
    if (!isSameFile) {
      setLoading(true);
      setExternalUpdate(null);
    }
    io.read(path)
      .then((f) => {
        if (cancelled) return;
        const resolution = resolveExternalFileReload({
          isSameFile,
          isDirty: contentRef.current !== savedRef.current,
          incomingContent: f.content,
          currentContent: contentRef.current,
          currentSaved: savedRef.current,
        });
        loadedKeyRef.current = { io, path };
        if (resolution.action === "replace") {
          setContent(f.content);
          setSaved(f.content);
          setWritable(f.writable);
          setExternalUpdate(null);
        } else if (resolution.action === "defer_conflict") {
          setWritable(f.writable);
          setExternalUpdate({ content: f.content, writable: f.writable });
        } else {
          setWritable(f.writable);
          setExternalUpdate(null);
        }
        setError(null);
      })
      .catch((err: Error) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [io, path, reloadKey]);

  const save = useCallback(async () => {
    if (!io) return false;
    try {
      await io.save(path, content);
      setSaved(content);
      setExternalUpdate(null);
      setError(null);
      return true;
    } catch (err) {
      setError(`保存被拒绝：${(err as Error).message}`);
      return false;
    }
  }, [io, path, content]);

  const acceptExternalUpdate = useCallback(() => {
    if (!externalUpdate) return;
    setContent(externalUpdate.content);
    setSaved(externalUpdate.content);
    setWritable(externalUpdate.writable);
    setExternalUpdate(null);
    setError(null);
  }, [externalUpdate]);

  const dismissExternalUpdate = useCallback(() => {
    setExternalUpdate(null);
  }, []);

  return {
    content,
    setContent,
    writable,
    loading,
    error,
    dirty: content !== saved,
    externalUpdateAvailable: externalUpdate !== null,
    acceptExternalUpdate,
    dismissExternalUpdate,
    save,
  };
}
