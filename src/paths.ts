import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function getDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.SUB_OK_HOME?.trim();
  if (custom) return resolve(custom);
  return join(homedir(), ".sub-ok");
}

export function getDataFilePath(filename: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(getDataDir(env), filename);
}

export function ensureDataDir(dir: string = getDataDir()): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // ignore chmod errors on unsupported filesystems
  }
  return dir;
}
