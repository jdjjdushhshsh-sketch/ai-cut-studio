import type { MediaAsset, ProjectSnapshot } from '../types/editor';
import { createId } from './id';
import {
  clearLastProjectId,
  deleteProjectSnapshot,
  getLastProjectId,
  getMediaFile,
  getProjectSnapshot,
  listProjectSnapshots,
  pruneOrphanMedia,
  saveMediaFile,
  saveProjectSnapshot,
} from './storage';
import {
  createProjectSnapshot,
  useEditorStore,
} from '../store/editorStore';
import { toast } from '../store/toastStore';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '未知错误';
}

function revokeAssets(assets: MediaAsset[]): void {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  for (const asset of assets) {
    try {
      URL.revokeObjectURL(asset.url);
    } catch {
      /* noop */
    }
  }
}

/** 把 IndexedDB 快照和媒体 Blob 还原成可编辑的运行时素材。 */
export async function loadProjectAssets(snapshot: ProjectSnapshot): Promise<MediaAsset[]> {
  const loaded: MediaAsset[] = [];
  try {
    for (const meta of snapshot.assets) {
      const blob = await getMediaFile(meta.id);
      if (!blob) {
        throw new Error(`缺少素材「${meta.name}」，无法重新打开项目`);
      }
      const file =
        blob instanceof File
          ? blob
          : new File([blob], meta.name, { type: meta.mime || blob.type || 'application/octet-stream' });
      const url = URL.createObjectURL(file);
      loaded.push({ ...meta, url, file });
    }
    return loaded;
  } catch (error) {
    revokeAssets(loaded);
    throw error;
  }
}

export async function openProjectById(id: string, options: { silent?: boolean } = {}): Promise<boolean> {
  try {
    const snapshot = await getProjectSnapshot(id);
    if (!snapshot) throw new Error('项目不存在或已被删除');
    const assets = await loadProjectAssets(snapshot);
    const previous = useEditorStore.getState().assets;
    useEditorStore.getState().hydrateFromSnapshot(snapshot, assets);
    revokeAssets(previous);
    if (!options.silent) toast(`已打开「${snapshot.name}」`, 'success');
    return true;
  } catch (error) {
    if (!options.silent) toast(`打开失败：${errorMessage(error)}`, 'error');
    return false;
  }
}

/** 保存当前项目：先确保所有媒体 Blob 已入 IndexedDB，再写项目快照。 */
export async function saveCurrentProject(showToast = true): Promise<boolean> {
  const store = useEditorStore.getState();
  if (store.isSaving) return false;
  store.markSaving();
  try {
    for (const asset of store.assets) {
      if (asset.file) {
        await saveMediaFile(asset.id, asset.file);
      }
    }
    const fresh = useEditorStore.getState();
    const updatedAt = Date.now();
    const projectName = fresh.projectName.trim() || '未命名项目';
    const snapshot = createProjectSnapshot({ ...fresh, projectName }, updatedAt);
    await saveProjectSnapshot(snapshot);
    const after = useEditorStore.getState();
    after.markSaved(updatedAt);
    if (after.projectName !== projectName) {
      useEditorStore.setState({ projectName });
    }
    if (showToast) toast('项目已保存到本地，可在「项目」中重新打开', 'success');
    return true;
  } catch (error) {
    useEditorStore.getState().markSaveFailed();
    if (showToast) toast(`保存失败：${errorMessage(error)}`, 'error');
    return false;
  }
}

export async function startNewProject(): Promise<void> {
  const previous = useEditorStore.getState().assets;
  useEditorStore.getState().resetToNewProject();
  revokeAssets(previous);
  try {
    await clearLastProjectId();
  } catch {
    /* IndexedDB 不可用时仍允许临时编辑 */
  }
}

export async function duplicateProjectSnapshot(snapshot: ProjectSnapshot): Promise<ProjectSnapshot> {
  const now = Date.now();
  const copy: ProjectSnapshot = {
    ...snapshot,
    id: createId('project'),
    name: `${snapshot.name} 副本`,
    createdAt: now,
    updatedAt: now,
  };
  await saveProjectSnapshot(copy, { setLast: false });
  return copy;
}

export async function deleteProjectById(id: string): Promise<void> {
  await deleteProjectSnapshot(id);
  await pruneOrphanMedia();
  if (useEditorStore.getState().projectId === id) {
    const previous = useEditorStore.getState().assets;
    useEditorStore.getState().resetToNewProject();
    revokeAssets(previous);
  }
}

/**
 * 启动时恢复上次保存的项目。IndexedDB 不可用或媒体缺失时安静地返回 false，
 * 让用户进入新的临时项目，不阻塞编辑器。
 */
export async function restoreLastProject(): Promise<boolean> {
  try {
    const lastId = await getLastProjectId();
    if (!lastId) return false;
    return await openProjectById(lastId, { silent: true });
  } catch {
    return false;
  }
}

export async function fetchProjectLibrary(): Promise<ProjectSnapshot[]> {
  return listProjectSnapshots();
}