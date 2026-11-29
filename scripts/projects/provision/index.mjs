import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { checkOwnership, dataDir, inspect, networkName, volumeName } from "../docker/index.mjs";
import {
  canonicalWorkspace, configuredProjects, defaultId, hostMountPath, loadProject, location, overlaps,
  paths, privateDirectory, projectId, projectName, readJson, root, samePath, stackName, withLock, writeJson, writePrivate
} from "../state/index.mjs";

const firstPort = 18100;
const defaultPort = 18081;
const defaultSubnet = "10.253.250.0/24";

function ipNumber(address) {
  const parts = address.split(".").map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    ? parts.reduce((value, part) => value * 256 + part, 0) : NaN;
}

export function subnetOverlap(left, right) {
  const interval = (cidr) => {
    const [ip, prefix] = cidr.split("/");
    const bits = prefix === undefined ? 32 : Number(prefix);
    if (bits < 1 || bits > 32 || !Number.isInteger(bits)) return [NaN, NaN];
    const size = 2 ** (32 - bits);
    const start = Math.floor(ipNumber(ip) / size) * size;
    return [start, start + size - 1];
  };
  const [start, end] = interval(left);
  const [otherStart, otherEnd] = interval(right);
  return start <= otherEnd && otherStart <= end;
}

export function dockerSubnets(docker, allowedNetwork) {
  const ids = docker.run(["network", "ls", "-q"]).split(/\s+/).filter(Boolean);
  if (ids.length === 0) return [];
  const networks = JSON.parse(docker.run(["network", "inspect", ...ids]));
  return networks.filter((network) => network.Name !== allowedNetwork).flatMap((network) =>
    (network.IPAM?.Config ?? []).map((item) => item.Subnet).filter(Boolean));
}

function hostSubnets() {
  let command;
  let args;
  if (process.platform === "win32") {
    command = "powershell.exe";
    args = ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; Get-NetRoute -AddressFamily IPv4 | Select-Object -ExpandProperty DestinationPrefix"];
  } else if (process.platform === "darwin") {
    command = "netstat";
    args = ["-rn", "-f", "inet"];
  } else {
    command = "ip";
    args = ["-o", "-4", "route", "show", "table", "all"];
  }
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error("Cannot verify the host IPv4 routing table.");
  return result.stdout.match(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/g) ?? [];
}

export function portAvailable(port) {
  return new Promise((resolve) => {
    const listener = createServer();
    listener.once("error", () => resolve(false));
    listener.listen({ port, host: "127.0.0.1", exclusive: true }, () => listener.close(() => resolve(true)));
  });
}

function ensureUnusedName(docker, project) {
  if (checkOwnership(docker, project) || inspect(docker, "volume", volumeName(project)) || inspect(docker, "network", networkName(project))) {
    throw new Error(`Docker resources already exist for ${project.stack}. Use project adopt for the existing default deployment.`);
  }
}

export function checkWorkspace(docker, project, registered = configuredProjects()) {
  const workspace = canonicalWorkspace(project.workspace);
  if (!samePath(workspace, project.workspace)) throw new Error(`Workspace for ${project.id} now resolves to another path.`);
  if ([paths.projects, paths.backups, paths.locks].some((directory) => overlaps(workspace, path.resolve(directory)))) {
    throw new Error("Workspace overlaps the private project configuration or backup directory.");
  }
  for (const other of registered) {
    if (other.id === project.id) continue;
    const resolved = fs.existsSync(other.workspace) ? canonicalWorkspace(other.workspace) : other.workspace;
    if (overlaps(workspace, resolved)) throw new Error(`Workspace overlaps project ${other.id}.`);
  }
  // The live default deployment can exist before it is registered.
  if (project.id !== defaultId && !registered.some((item) => item.id === defaultId)) {
    const legacy = inspect(docker, "container", defaultId);
    const mount = legacy?.Mounts?.find((item) => item.Type === "bind" && item.Destination === `${dataDir}/workspace`);
    if (mount && overlaps(workspace, canonicalWorkspace(hostMountPath(mount.Source)))) {
      throw new Error("Workspace overlaps the existing default deployment.");
    }
  }
}

export function checkNetwork(docker, project) {
  const existing = inspect(docker, "network", networkName(project));
  if (existing) return; // Its exact ownership and CIDR are checked separately.
  if ([...dockerSubnets(docker), ...hostSubnets()].some((subnet) => subnetOverlap(project.subnet, subnet))) {
    throw new Error(`Subnet ${project.subnet} overlaps a Docker or host route.`);
  }
}

export async function createProject(docker, identity, id, options) {
  return withLock("registry", async () => {
    projectId(id);
    if (loadProject(id, null)) throw new Error(`Project ${id} is already registered.`);
    if (readJson(paths.host, null) === null) writeJson(paths.host, identity);
    const registered = configuredProjects();
    const memory = options.memory ?? "4g";
    if (!/^(?:[2-9]|1[0-6])g$/.test(memory)) throw new Error("Memory must be from 2g to 16g.");
    const name = projectName(options.name ?? (id === defaultId ? "DualContext" : id));
    const requested = options.port === undefined ? undefined : Number(options.port);
    if (requested !== undefined && (!Number.isInteger(requested) || requested < 10000 || requested > 59999)) {
      throw new Error("Use a host port from 10000 to 59999.");
    }
    const stack = stackName(id);
    if (inspect(docker, "container", stack) || inspect(docker, "volume", `${stack}_dualcontext_data`)
      || inspect(docker, "network", `${stack}_dualcontext_internal`)) {
      throw new Error(`Docker resources already exist for ${stack}. Use project adopt for the existing default deployment.`);
    }
    const reservedPorts = new Set(registered.map((item) => item.port));
    if (id !== defaultId) reservedPorts.add(defaultPort);
    let port = requested ?? (id === defaultId ? defaultPort : firstPort);
    for (;;) {
      if (port > 59999) throw new Error("No available project port.");
      if (!reservedPorts.has(port) && await portAvailable(port)) break;
      if (requested !== undefined || id === defaultId) throw new Error(`Port ${port} is reserved or unavailable.`);
      port++;
    }
    const occupied = [...registered.map((item) => item.subnet), ...dockerSubnets(docker), ...hostSubnets()];
    const candidates = id === defaultId
      ? [defaultSubnet]
      : Array.from({ length: 250 }, (_, i) => `10.253.${249 - i}.0/24`);
    const subnet = candidates.find((candidate) => occupied.every((other) => !subnetOverlap(candidate, other)));
    if (!subnet) throw new Error("No available project subnet.");
    const workspace = options.workspace === undefined ? path.join(paths.workspaces, `p-${id}`) : path.resolve(options.workspace);
    if (options.workspace === undefined) privateDirectory(workspace);
    const project = { id, name, stack, port, subnet, workspace: canonicalWorkspace(workspace), memory };
    checkWorkspace(docker, project, registered);
    ensureUnusedName(docker, project);
    const files = location(id);
    if (!fs.existsSync(files.env)) {
      writePrivate(files.env, fs.readFileSync(path.join(root, "apps/dualcontext/docker/env.defaults")));
    }
    writeJson(files.settings, project);
    return project;
  });
}
