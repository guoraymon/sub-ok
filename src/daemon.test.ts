import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getDataDir, getDataFilePath } from "./paths";
import {
  buildRunCommand,
  getPidPath,
  getRunningPid,
  parseDaemonCommand,
  readPidFile,
  readTailLines,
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
  it("detects current process as running and cleans up stale pid", () => {
    const dir = createTempDir();
    const pidPath = getPidPath(dir);

    writePidFile(pidPath, process.pid);
    expect(getRunningPid(dir)).toBe(process.pid);

    // Non-existent high PID should be treated as stale and cleaned up
    writePidFile(pidPath, 999999);
    expect(getRunningPid(dir)).toBeNull();
    expect(readPidFile(pidPath)).toBeNull();
  });

  it("reads last N lines of log file", () => {
    const dir = createTempDir();
    const logPath = join(dir, ".sub-ok.log");
    writeFileSync(logPath, "line1\nline2\nline3\nline4\n", "utf8");

    expect(readTailLines(logPath, 2)).toBe("line3\nline4");
    expect(readTailLines(logPath, 10)).toBe("line1\nline2\nline3\nline4");
  });
});

describe("getDataDir", () => {
  it("defaults to ~/.sub-ok and respects SUB_OK_HOME", () => {
    expect(getDataDir({})).toBe(join(homedir(), ".sub-ok"));
    expect(getDataDir({ SUB_OK_HOME: "/tmp/custom-sub-ok" })).toBe(resolve("/tmp/custom-sub-ok"));
    expect(getDataFilePath("config.json", { SUB_OK_HOME: "/tmp/custom-sub-ok" })).toBe(
      join(resolve("/tmp/custom-sub-ok"), "config.json"),
    );
  });
});
