import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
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

export function loadDataDirEnv(
  dataDir: string = getDataDir(),
  env: NodeJS.ProcessEnv = process.env,
): void {
  const envPath = join(dataDir, ".env");
  if (!existsSync(envPath)) return;
  try {
    const content = readFileSync(envPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      if (!key || env[key] !== undefined) continue;
      let value = line.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      env[key] = value;
    }
  } catch {
    // ignore unreadable .env
  }
}
