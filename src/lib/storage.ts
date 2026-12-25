import type { ProjectSnapshot } from '../types/editor';

const DB_NAME = 'ai-cut-studio';
const DB_VERSION = 1;
const PROJECTS = 'projects';
const MEDIA = 'media';
const KV = 'kv';
const LAST_PROJECT_KEY = 'lastProjectId';

interface KvRecord {
  key: string;
  value: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB，无法保存项目'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROJECTS)) {
        db.createObjectStore(PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(MEDIA)) {
        db.createObjectStore(MEDIA, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(KV)) {
        db.createObjectStore(KV, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('无法打开本地项目数据库'));
    request.onblocked = () => reject(new Error('本地项目数据库被其他标签页占用，请关闭后重试'));
  }).catch((error) => {
    dbPromise = null;
    throw error;
  });
  dbPromise = pending;
  return pending;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 操作失败'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 事务失败'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 事务被中止（可能是存储空间不足）'));
  });
}

export async function saveMediaFile(id: string, file: File): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(MEDIA, 'readwrite');
  tx.objectStore(MEDIA).put({ id, file });
  await transactionDone(tx);
}

export async function getMediaFile(id: string): Promise<File | Blob | null> {
  const db = await openDb();
  const tx = db.transaction(MEDIA, 'readonly');
  const record = (await requestToPromise(tx.objectStore(MEDIA).get(id))) as { id: string; file: File | Blob } | undefined;
  return record?.file ?? null;
}

export async function saveProjectSnapshot(
  snapshot: ProjectSnapshot,
  options: { setLast?: boolean } = {},
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, KV], 'readwrite');
  tx.objectStore(PROJECTS).put(snapshot);
  if (options.setLast !== false) {
    tx.objectStore(KV).put({ key: LAST_PROJECT_KEY, value: snapshot.id } satisfies KvRecord);
  }
  await transactionDone(tx);
}

export async function getProjectSnapshot(id: string): Promise<ProjectSnapshot | null> {
  const db = await openDb();
  const tx = db.transaction(PROJECTS, 'readonly');
  const result = (await requestToPromise(tx.objectStore(PROJECTS).get(id))) as ProjectSnapshot | undefined;
  return result ?? null;
}

export async function listProjectSnapshots(): Promise<ProjectSnapshot[]> {
  const db = await openDb();
  const tx = db.transaction(PROJECTS, 'readonly');
  const list = (await requestToPromise(tx.objectStore(PROJECTS).getAll())) as ProjectSnapshot[];
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProjectSnapshot(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, KV], 'readwrite');
  tx.objectStore(PROJECTS).delete(id);
  const kvStore = tx.objectStore(KV);
  await new Promise<void>((resolve) => {
    const req = kvStore.get(LAST_PROJECT_KEY);
    req.onsuccess = () => {
      if ((req.result as KvRecord | undefined)?.value === id) kvStore.delete(LAST_PROJECT_KEY);
      resolve();
    };
    req.onerror = () => resolve();
  });
  await transactionDone(tx);
}

/** 删除项目后清理不再被任何项目引用的媒体 Blob。 */
export async function pruneOrphanMedia(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, MEDIA], 'readwrite');
  const projects = (await requestToPromise(tx.objectStore(PROJECTS).getAll())) as ProjectSnapshot[];
  const used = new Set<string>();
  for (const project of projects) {
    for (const asset of project.assets) used.add(asset.id);
  }
  const mediaStore = tx.objectStore(MEDIA);
  const keys = (await requestToPromise(mediaStore.getAllKeys())) as IDBValidKey[];
  for (const key of keys) {
    if (typeof key === 'string' && !used.has(key)) mediaStore.delete(key);
  }
  await transactionDone(tx);
}

export async function getLastProjectId(): Promise<string | null> {
  const db = await openDb();
  const tx = db.transaction(KV, 'readonly');
  const record = (await requestToPromise(tx.objectStore(KV).get(LAST_PROJECT_KEY))) as KvRecord | undefined;
  return record?.value ?? null;
}

export async function clearLastProjectId(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(KV, 'readwrite');
  tx.objectStore(KV).delete(LAST_PROJECT_KEY);
  await transactionDone(tx);
}