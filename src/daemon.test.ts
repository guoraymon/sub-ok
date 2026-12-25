import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { atomicWriteFile } from "./cache";
import { loadConfig, updateConfig } from "./config";
import { ensureDataDir, getDataDir, getDataFilePath, loadDataDirEnv } from "./paths";
import {
  buildRunCommand,
  cleanupOwnPidFile,
  getPidPath,
  getRunningPid,
  isSubOkCommand,
  parseDaemonCommand,
  readPidFile,
  readTailLines,
  rotateLogIfNeeded,
  writePidFile,
} from "./daemon";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sub-ok-daemon-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("parseDaemonCommand", () => {
  it("defaults to run when no args", () => {
    expect(parseDaemonCommand([])).toEqual({ type: "run" });
    expect(parseDaemonCommand(["run"])).toEqual({ type: "run" });
  });

  it("parses lifecycle commands", () => {
    expect(parseDaemonCommand(["start"])).toEqual({ type: "start" });
    expect(parseDaemonCommand(["stop"])).toEqual({ type: "stop" });
    expect(parseDaemonCommand(["restart"])).toEqual({ type: "restart" });
    expect(parseDaemonCommand(["status"])).toEqual({ type: "status" });
    expect(parseDaemonCommand(["--help"])).toEqual({ type: "help" });
  });

  it("parses logs line count", () => {
    expect(parseDaemonCommand(["logs"])).toEqual({ type: "logs", lines: 50 });
    expect(parseDaemonCommand(["logs", "-n", "20"])).toEqual({ type: "logs", lines: 20 });
    expect(parseDaemonCommand(["logs", "--lines", "100"])).toEqual({ type: "logs", lines: 100 });
    expect(parseDaemonCommand(["logs", "15"])).toEqual({ type: "logs", lines: 15 });
  });

  it("returns unknown for unrecognized commands", () => {
    expect(parseDaemonCommand(["foo"])).toEqual({ type: "unknown", arg: "foo" });
  });
});

describe("buildRunCommand", () => {
  it("uses bun + script path when running via bun", () => {
    expect(buildRunCommand("/usr/local/bin/bun", ["bun", "/app/index.ts", "start"])).toEqual({
      command: "/usr/local/bin/bun",
      args: ["/app/index.ts", "run"],
    });
  });

  it("uses executable directly when running as compiled binary", () => {
    expect(buildRunCommand("/opt/sub-ok/sub-ok", ["bun", "/$bunfs/root/sub-ok", "start"])).toEqual({
      command: "/opt/sub-ok/sub-ok",
      args: ["run"],
    });
  });
});

describe("PID & log helpers", () => {
  it("detects verified process as running and cleans up stale or unrelated pid", () => {
    const dir = createTempDir();
    const pidPath = getPidPath(dir);

    writePidFile(pidPath, process.pid);
    expect(getRunningPid(dir, () => true)).toBe(process.pid);

    // Unrelated process (verifyProcess returns false) should be treated as stale and cleaned up
    expect(getRunningPid(dir, () => false)).toBeNull();
    expect(readPidFile(pidPath)).toBeNull();

    // cleanupOwnPidFile only removes PID file when it matches process.pid
    writePidFile(pidPath, process.pid + 1);
    cleanupOwnPidFile(dir);
    expect(readPidFile(pidPath)).toBe(process.pid + 1);
    writePidFile(pidPath, process.pid);
    cleanupOwnPidFile(dir);
    expect(readPidFile(pidPath)).toBeNull();
  });

  it("matches sub-ok process command lines accurately", () => {
    expect(isSubOkCommand("/Users/me/.local/bin/sub-ok run")).toBe(true);
    expect(isSubOkCommand("./sub-ok-darwin-arm64 run")).toBe(true);
    expect(isSubOkCommand("/tmp/sub-ok-linux-x64 run")).toBe(true);
    expect(isSubOkCommand("/usr/local/bin/bun /app/index.ts run")).toBe(true);
    expect(isSubOkCommand("/usr/sbin/sshd -D")).toBe(false);
    expect(isSubOkCommand(null)).toBe(false);
  });

  it("sets restrictive permissions on data dir and written files", async () => {
    const dir = join(createTempDir(), "nested-sub-ok");
    ensureDataDir(dir);
    expect(statSync(dir).mode & 0o777).toBe(0o700);

    const cfgPath = join(dir, "config.json");
    await atomicWriteFile(cfgPath, '{"subscriptions":[]}\n');
    expect(statSync(cfgPath).mode & 0o777).toBe(0o600);
  });

  it("reads last N lines of log file and respects tail byte cap", () => {
    const dir = createTempDir();
    const logPath = join(dir, ".sub-ok.log");
    writeFileSync(logPath, "line1\nline2\nline3\nline4\n", "utf8");

    expect(readTailLines(logPath, 2)).toBe("line3\nline4");
    expect(readTailLines(logPath, 10)).toBe("line1\nline2\nline3\nline4");
    // Only reads the last 14 bytes ("2\nline3\nline4\n"), drops truncated leading line
    expect(readTailLines(logPath, 10, 14)).toBe("line3\nline4");
  });

  it("rotates log file when exceeding max size", () => {
    const dir = createTempDir();
    const logPath = join(dir, ".sub-ok.log");
    writeFileSync(logPath, "x".repeat(100), "utf8");

    expect(rotateLogIfNeeded(logPath, 200)).toBe(false);
    expect(rotateLogIfNeeded(logPath, 50)).toBe(true);
    expect(existsSync(logPath)).toBe(false);
    expect(existsSync(`${logPath}.1`)).toBe(true);
  });
});

describe("getDataDir & loadDataDirEnv", () => {
  it("defaults to ~/.sub-ok and respects SUB_OK_HOME", () => {
    expect(getDataDir({})).toBe(join(homedir(), ".sub-ok"));
    expect(getDataDir({ SUB_OK_HOME: "/tmp/custom-sub-ok" })).toBe(resolve("/tmp/custom-sub-ok"));
    expect(getDataFilePath("config.json", { SUB_OK_HOME: "/tmp/custom-sub-ok" })).toBe(
      join(resolve("/tmp/custom-sub-ok"), "config.json"),
    );
  });

  it("loads dataDir .env without overriding existing env vars", () => {
    const dir = createTempDir();
    writeFileSync(
      join(dir, ".env"),
      '# comment\nSUB_OK_PASSWORD="from-file"\nPORT=4000\n',
      "utf8",
    );
    const env: NodeJS.ProcessEnv = { PORT: "5000" };
    loadDataDirEnv(dir, env);
    expect(env.SUB_OK_PASSWORD).toBe("from-file");
    expect(env.PORT).toBe("5000");
  });
});

describe("updateConfig", () => {
  it("serializes concurrent read-modify-write updates without losing edits", async () => {
    const dir = createTempDir();
    const cfgPath = join(dir, "config.json");

    await Promise.all([
      updateConfig(async (config) => {
        await new Promise((r) => setTimeout(r, 20));
        config.subscriptions.push({ name: "SubA", url: "https://example.com/a" });
        return { result: "a" };
      }, cfgPath),
      updateConfig((config) => {
        config.filter = "HK|JP";
        return { result: "b" };
      }, cfgPath),
    ]);

    const finalCfg = await loadConfig(cfgPath);
    expect(finalCfg.subscriptions).toEqual([{ name: "SubA", url: "https://example.com/a" }]);
    expect(finalCfg.filter).toBe("HK|JP");
  });

  it("does not overwrite config.json when mutator returns save: false", async () => {
    const dir = createTempDir();
    const cfgPath = join(dir, "config.json");

    const rejected = await updateConfig((config) => {
      config.filter = "should-not-persist";
      return { save: false, result: "rejected" };
    }, cfgPath);

    expect(rejected).toBe("rejected");
    expect(existsSync(cfgPath)).toBe(false);
  });
});
