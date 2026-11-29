import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { homedir, hostname } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout } from "node:timers/promises";

export const root = fileURLToPath(new URL("../../../", import.meta.url));
export const defaultId = "dualcontext";
const stateBase = process.platform === "win32"
  ? process.env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local")
  : process.env.XDG_STATE_HOME ?? path.join(homedir(), ".local", "state");
export const home = path.resolve(stateBase, "DualContext");
export const paths = {
  host: path.join(home, "host.json"),
  projects: path.join(home, "projects"),
  workspaces: path.join(home, "workspaces"),
  backups: path.join(home, "backups"),
  locks: path.join(home, "locks"),
  build: path.join(home, "build.json")
};

export function projectId(value) {
  if (typeof value !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(value)) {
    throw new Error("Use a project ID of 1–32 lowercase letters, digits, or hyphens.");
  }
  return value;
}

export function projectName(value) {
  const name = value?.trim();
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) throw new Error("Use a project name of 1–80 printable characters.");
  return name;
}

export function stackName(id) {
  return id === defaultId ? defaultId : `dualcontext-${id}`;
}

export function location(id) {
  const directory = path.join(paths.projects, `p-${projectId(id)}`);
  return {
    directory,
    settings: path.join(directory, "project.json"),
    state: path.join(directory, "releases.json"),
    env: path.join(directory, "runtime.env"),
    releases: path.join(directory, "releases")
  };
}

export function privateDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" && fallback !== undefined) return fallback;
    throw error;
  }
}

export function writePrivate(file, contents) {
  privateDirectory(path.dirname(file));
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, contents, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export function writeJson(file, value) {
  writePrivate(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function configuredProjects() {
  privateDirectory(paths.projects);
  return fs.readdirSync(paths.projects, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^p-[a-z0-9-]+$/.test(entry.name))
    .map((entry) => readJson(path.join(paths.projects, entry.name, "project.json"), null))
    .filter(Boolean);
}

export function loadProject(id, missing = undefined) {
  const project = readJson(location(id).settings, missing);
  if (project === null) return project;
  if (project.id !== id || project.stack !== stackName(id)) throw new Error(`Project record does not match ${id}.`);
  return project;
}

export function loadState(id) {
  return readJson(location(id).state, { current: null, previous: null, pending: null });
}

export function writeState(id, state) {
  writeJson(location(id).state, state);
}

export function canonicalWorkspace(input) {
  const resolved = fs.realpathSync.native(input);
  if (!fs.statSync(resolved).isDirectory()) throw new Error("The project workspace must be an existing directory.");
  return resolved;
}

export function samePath(left, right) {
  const normalize = (value) => process.platform === "win32" ? path.normalize(value).toLowerCase() : path.normalize(value);
  return normalize(left) === normalize(right);
}

export function overlaps(left, right) {
  const within = (base, target) => {
    const relative = path.relative(base, target);
    return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
  };
  return within(left, right) || within(right, left);
}

export function hostMountPath(source) {
  if (process.platform !== "win32") return source;
  return source.replace(/^\/(?:run\/desktop\/mnt\/host|mnt\/host|host_mnt|mnt)\/([a-z])(?:\/|$)/i, "$1:/");
}

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    if (error.code === "EPERM") return true;
    throw error;
  }
}

function hasLiveChildren(pid) {
  if (process.platform !== "win32") return false;
  const filter = `ParentProcessId = ${pid}`;
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `$ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process -Filter '${filter}').Count`],
  { encoding: "utf8", windowsHide: true });
  return result.status !== 0 || result.stdout.trim() !== "0";
}

export async function withLock(name, operation) {
  privateDirectory(paths.locks);
  const directory = path.join(paths.locks, name);
  const owner = path.join(directory, `${process.pid}-${randomUUID()}.json`);
  const start = Date.now();
  const timeoutMs = name === "registry" ? 45_000 : 15 * 60_000;
  for (;;) {
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    try {
      const files = fs.readdirSync(directory);
      if (files.length === 1 && /^\d+-[a-f0-9-]+\.json$/.test(files[0])) {
        const stale = path.join(directory, files[0]);
        const record = readJson(stale, null);
        // A reused PID is treated as active. Reclaim only a proven dead owner.
        if (record?.host === hostname() && Number.isSafeInteger(record.pid) && record.pid > 0
          && !processExists(record.pid) && !hasLiveChildren(record.pid)) {
          fs.unlinkSync(stale);
          fs.rmdirSync(directory);
          continue;
        }
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (Date.now() - start > timeoutMs) throw new Error(`Lock ${name} is held. Check its owner in ${paths.locks}.`);
    await setTimeout(150);
  }
  try {
    fs.writeFileSync(owner, JSON.stringify({ host: hostname(), pid: process.pid, acquiredAt: new Date().toISOString() }), { flag: "wx", mode: 0o600 });
    return await operation();
  } finally {
    fs.rmSync(owner, { force: true });
    fs.rmdirSync(directory);
  }
}
