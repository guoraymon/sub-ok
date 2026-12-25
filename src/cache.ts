import { chmod, mkdir, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { getDataFilePath } from "./paths";

export interface SubCacheItem {
  nodes: string[];
  updatedAt: string;
  expiresAt: number;
  error?: string;
}

export type CacheStore = Record<string, SubCacheItem>;

export async function loadCache(path = getDataFilePath(".cache.json")): Promise<CacheStore> {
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

const writeQueues = new Map<string, Promise<void>>();

export function atomicWriteFile(path: string, content: string): Promise<void> {
  const prev = writeQueues.get(path) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const tmpPath = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      try {
        await Bun.write(tmpPath, content);
        await chmod(tmpPath, 0o600).catch(() => {});
        await rename(tmpPath, path);
      } catch (err) {
        await unlink(tmpPath).catch(() => {});
        throw err;
      }
    });
  writeQueues.set(path, next);
  return next;
}

export async function saveCache(store: CacheStore, path = getDataFilePath(".cache.json")): Promise<void> {
  await atomicWriteFile(path, JSON.stringify(store));
}
