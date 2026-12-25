import { mkdirSync } from "node:fs";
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
  mkdirSync(dir, { recursive: true });
  return dir;
}
