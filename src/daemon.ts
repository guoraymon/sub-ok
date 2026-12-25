import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { ensureDataDir, getDataDir } from "./paths";

export const PID_FILENAME = ".sub-ok.pid";
export const LOG_FILENAME = ".sub-ok.log";

export type DaemonCommand =
  | { type: "run" }
  | { type: "start" }
  | { type: "stop" }
  | { type: "restart" }
  | { type: "status" }
  | { type: "logs"; lines: number }
  | { type: "help" }
  | { type: "unknown"; arg: string };

export function parseDaemonCommand(args: string[]): DaemonCommand {
  const [cmd, ...rest] = args;
  if (!cmd || cmd === "run") return { type: "run" };
  if (cmd === "start") return { type: "start" };
  if (cmd === "stop") return { type: "stop" };
  if (cmd === "restart") return { type: "restart" };
  if (cmd === "status") return { type: "status" };
  if (cmd === "help" || cmd === "-h" || cmd === "--help") return { type: "help" };
  if (cmd === "logs") {
    let lines = 50;
    for (let i = 0; i < rest.length; i++) {
      const token = rest[i];
      if ((token === "-n" || token === "--lines") && rest[i + 1]) {
        const parsed = Number.parseInt(rest[i + 1]!, 10);
        if (Number.isInteger(parsed) && parsed > 0) lines = parsed;
        i++;
      } else if (token && /^\d+$/.test(token)) {
        const parsed = Number.parseInt(token, 10);
        if (parsed > 0) lines = parsed;
      }
    }
    return { type: "logs", lines };
  }
  return { type: "unknown", arg: cmd };
}

export function buildRunCommand(
  execPath: string = process.execPath,
  argv: string[] = process.argv,
): { command: string; args: string[] } {
  const entry = argv[1];
  const isCompiledBinary =
    !entry ||
    entry.startsWith("/$bunfs/") ||
    entry === execPath;

  if (isCompiledBinary) {
    return { command: execPath, args: ["run"] };
  }
  return { command: execPath, args: [entry, "run"] };
}

export function getPidPath(dataDir: string = getDataDir()): string {
  return resolve(dataDir, PID_FILENAME);
}

export function getLogPath(dataDir: string = getDataDir()): string {
  return resolve(dataDir, LOG_FILENAME);
}

export function readPidFile(pidPath: string): number | null {
  if (!existsSync(pidPath)) return null;
  try {
    const raw = readFileSync(pidPath, "utf8").trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export function writePidFile(pidPath: string, pid: number): void {
  writeFileSync(pidPath, `${pid}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(pidPath, 0o600);
  } catch {
    // ignore chmod errors
  }
}

export function removePidFile(pidPath: string): void {
  try {
    if (existsSync(pidPath)) unlinkSync(pidPath);
  } catch {
    // ignore cleanup errors
  }
}

export function cleanupOwnPidFile(dataDir: string = getDataDir()): void {
  const pidPath = getPidPath(dataDir);
  if (readPidFile(pidPath) === process.pid) {
    removePidFile(pidPath);
  }
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function getProcessCommand(pid: number): string | null {
  if (process.platform === "linux") {
    try {
      const raw = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      const cmd = raw.replace(/\0+/g, " ").trim();
      if (cmd) return cmd;
    } catch {
      return null;
    }
  }
  const res = spawnSync("ps", ["-p", String(pid), "-o", "command="], {
    encoding: "utf8",
  });
  if (res.status !== 0) return null;
  const cmd = (res.stdout ?? "").trim();
  return cmd || null;
}

export function isSubOkCommand(command: string | null): boolean {
  if (!command) return false;
  return /(?:^|[\s/\\])sub-ok(?:-[\w-]+)?(?:$|[\s])|(?:^|[\s/\\])index\.ts(?:$|[\s])/.test(command);
}

export function isSubOkProcess(pid: number): boolean {
  if (!isProcessAlive(pid)) return false;
  return isSubOkCommand(getProcessCommand(pid));
}

export function getRunningPid(
  dataDir: string = getDataDir(),
  verifyProcess: (pid: number) => boolean = isSubOkProcess,
): number | null {
  const pidPath = getPidPath(dataDir);
  const pid = readPidFile(pidPath);
  if (pid === null) {
    removePidFile(pidPath);
    return null;
  }
  if (!verifyProcess(pid)) {
    removePidFile(pidPath);
    return null;
  }
  return pid;
}

export const LOG_MAX_BYTES = 10 * 1024 * 1024;
export const LOG_TAIL_MAX_BYTES = 64 * 1024;

export function rotateLogIfNeeded(logPath: string, maxBytes: number = LOG_MAX_BYTES): boolean {
  if (!existsSync(logPath)) return false;
  try {
    const size = statSync(logPath).size;
    if (size < maxBytes) return false;
    renameSync(logPath, `${logPath}.1`);
    return true;
  } catch {
    return false;
  }
}

export function readTailLines(
  logPath: string,
  lines: number,
  maxBytes: number = LOG_TAIL_MAX_BYTES,
): string {
  if (!existsSync(logPath)) return "";
  const fd = openSync(logPath, "r");
  try {
    const size = fstatSync(fd).size;
    if (size === 0) return "";
    const readSize = Math.min(size, maxBytes);
    const startOffset = size - readSize;
    const buf = Buffer.allocUnsafe(readSize);
    const bytesRead = readSync(fd, buf, 0, readSize, startOffset);
    const content = buf.subarray(0, bytesRead).toString("utf8");
    const all = content.replace(/\r\n/g, "\n").split("\n");
    if (startOffset > 0 && all.length > 1) {
      // Drop potentially truncated leading line
      all.shift();
    }
    if (all.length > 0 && all[all.length - 1] === "") {
      all.pop();
    }
    return all.slice(-lines).join("\n");
  } finally {
    closeSync(fd);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function startDaemon(options: {
  dataDir?: string;
  ensurePassword?: () => Promise<void>;
} = {}): Promise<number> {
  const dataDir = ensureDataDir(options.dataDir ?? getDataDir());
  const pidPath = getPidPath(dataDir);
  const logPath = getLogPath(dataDir);

  const existing = getRunningPid(dataDir);
  if (existing !== null) {
    console.log(`[sub-ok] already running (pid ${existing})`);
    return 0;
  }

  if (options.ensurePassword) {
    await options.ensurePassword();
  }

  rotateLogIfNeeded(logPath);
  const { command, args } = buildRunCommand();
  const logFd = openSync(logPath, "a", 0o600);
  try {
    chmodSync(logPath, 0o600);
  } catch {
    // ignore chmod errors
  }
  let child;
  try {
    child = spawn(command, args, {
      cwd: process.cwd(),
      env: process.env,
      detached: true,
      stdio: ["ignore", logFd, logFd],
    });
  } finally {
    closeSync(logFd);
  }

  if (!child.pid) {
    console.error("[sub-ok] failed to start background process");
    return 1;
  }

  const pid = child.pid;
  writePidFile(pidPath, pid);
  child.unref();

  // Wait briefly to confirm the process didn't immediately crash (e.g. port in use)
  const checkSteps = 6;
  for (let i = 0; i < checkSteps; i++) {
    await sleep(100);
    if (!isProcessAlive(pid)) {
      removePidFile(pidPath);
      console.error("[sub-ok] failed to start; recent logs:");
      const tail = readTailLines(logPath, 20);
      if (tail) console.error(tail);
      return 1;
    }
  }

  console.log(`[sub-ok] started (pid ${pid})`);
  console.log(`[sub-ok] logs: ${logPath}`);
  return 0;
}

export async function stopDaemon(options: {
  dataDir?: string;
  timeoutMs?: number;
} = {}): Promise<number> {
  const dataDir = options.dataDir ?? getDataDir();
  const timeoutMs = options.timeoutMs ?? 5000;
  const pidPath = getPidPath(dataDir);
  const pid = getRunningPid(dataDir);

  if (pid === null) {
    console.log("[sub-ok] not running");
    return 0;
  }

  try {
    process.kill(pid, "SIGTERM");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ESRCH" || code === "EPERM") {
      removePidFile(pidPath);
      console.log("[sub-ok] not running");
      return 0;
    }
    throw err;
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      removePidFile(pidPath);
      console.log(`[sub-ok] stopped (pid ${pid})`);
      return 0;
    }
    await sleep(100);
  }

  // Fallback to SIGKILL if process did not exit gracefully
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // ignore if already exited
  }
  removePidFile(pidPath);
  console.log(`[sub-ok] force stopped (pid ${pid})`);
  return 0;
}

export function printStatus(dataDir: string = getDataDir()): number {
  const pid = getRunningPid(dataDir);
  if (pid === null) {
    console.log("[sub-ok] stopped");
    return 1;
  }
  console.log(`[sub-ok] running (pid ${pid})`);
  console.log(`[sub-ok] logs: ${getLogPath(dataDir)}`);
  return 0;
}

export function printLogs(lines: number, dataDir: string = getDataDir()): number {
  const logPath = getLogPath(dataDir);
  if (!existsSync(logPath)) {
    console.log(`[sub-ok] no log file found (${logPath})`);
    return 0;
  }
  const output = readTailLines(logPath, lines);
  if (output) console.log(output);
  return 0;
}

export function printUsage(): void {
  console.log(`Usage: sub-ok [command]

Commands:
  run             Run in foreground (default)
  start           Start in background
  stop            Stop background process
  restart         Restart background process
  status          Show background process status
  logs [-n N]     Show recent log lines (default: 50)
  help            Show this help message`);
}
