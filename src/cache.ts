export interface SubCacheItem {
  nodes: string[];
  updatedAt: string;
  expiresAt: number;
  error?: string;
}

export type CacheStore = Record<string, SubCacheItem>;

const DEFAULT_CACHE_PATH = "./.cache.json";

export async function loadCache(path = DEFAULT_CACHE_PATH): Promise<CacheStore> {
  const file = Bun.file(path);
  if (!(await file.exists())) return {};
  try {
    const raw = (await file.json()) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return {};
    const store: CacheStore = {};
    for (const [key, val] of Object.entries(raw)) {
      if (
        val &&
        typeof val === "object" &&
        Array.isArray((val as SubCacheItem).nodes) &&
        typeof (val as SubCacheItem).updatedAt === "string" &&
        typeof (val as SubCacheItem).expiresAt === "number"
      ) {
        store[key] = val as SubCacheItem;
      }
    }
    return store;
  } catch {
    return {};
  }
}

export async function saveCache(store: CacheStore, path = DEFAULT_CACHE_PATH): Promise<void> {
  await Bun.write(path, JSON.stringify(store));
}
