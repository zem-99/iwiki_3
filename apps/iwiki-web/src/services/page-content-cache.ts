/**
 * 正文缓存：按「updatedAt + 正文版本号 latestRevNo」校验，LRU 淘汰。
 *
 * 只比 updatedAt 是不够的——服务端的 updated_at 精确到**天**，
 * 同一天里改多少次正文它都不变，于是当天再打开永远命中旧缓存。
 * 版本号（pages.latest_rev_no）每次正文写入都会 +1，用它做真正的版本判断；
 * 旧缓存条目没有版本号，一律当作过期，重新拉取。
 */

const DB_NAME = 'iwiki-page-cache';
const STORE = 'pages';
const MAX_ENTRIES = 40;

export type CachedPageContent = {
  id: string;
  content: string;
  updatedAt: string;
  /** 正文版本号（pages.latest_rev_no）；旧条目可能没有 */
  revNo?: number;
  cachedAt: number;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('open IndexedDB failed'));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T> | void
): Promise<T | void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    const req = fn(store);
    tx.oncomplete = () => {
      if (req) resolve(req.result as T);
      else resolve();
    };
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB tx failed'));
    if (req) {
      req.onerror = () => reject(req.error ?? new Error('IndexedDB req failed'));
    }
  });
}

async function listAll(): Promise<CachedPageContent[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as CachedPageContent[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function evictIfNeeded() {
  const all = await listAll();
  if (all.length <= MAX_ENTRIES) return;
  const sorted = [...all].sort((a, b) => a.cachedAt - b.cachedAt);
  const drop = sorted.slice(0, all.length - MAX_ENTRIES);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const item of drop) store.delete(item.id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* ignore */
  }
}

export async function getCachedPageContent(
  id: string,
  updatedAt: string,
  revNo?: number
): Promise<string | null> {
  try {
    const entry = (await withStore<CachedPageContent | undefined>('readonly', (store) =>
      store.get(id)
    )) as CachedPageContent | undefined;
    if (!entry) return null;
    if (entry.updatedAt !== updatedAt) return null;
    // 有版本号就按版本号比；老条目没存版本号 → 不可信，重新拉
    if (revNo !== undefined && entry.revNo !== revNo) return null;
    // 触碰 LRU
    await putCachedPageContent({ ...entry, cachedAt: Date.now() });
    return entry.content;
  } catch {
    return null;
  }
}

export async function putCachedPageContent(entry: {
  id: string;
  content: string;
  updatedAt: string;
  revNo?: number;
  cachedAt?: number;
}) {
  try {
    await withStore('readwrite', (store) =>
      store.put({
        id: entry.id,
        content: entry.content,
        updatedAt: entry.updatedAt,
        revNo: entry.revNo,
        cachedAt: entry.cachedAt ?? Date.now(),
      } satisfies CachedPageContent)
    );
    await evictIfNeeded();
  } catch {
    /* ignore */
  }
}

export async function removeCachedPageContent(id: string) {
  try {
    await withStore('readwrite', (store) => {
      store.delete(id);
    });
  } catch {
    /* ignore */
  }
}

export const PAGE_CACHE_MAX = MAX_ENTRIES;
