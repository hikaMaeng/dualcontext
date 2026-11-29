import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { hostMountPath, canonicalWorkspace, samePath, location, readJson, root, paths, writePrivate } from "../state/index.mjs";

export const service = "dualcontext";
export const maintenanceService = "dualcontext-maintenance";
export const dataDir = "/var/lib/postgresql/data";
export const projectLabel = "io.dualcontext.project";
export const initdbLabel = "io.dualcontext.initdb";
const composeProject = "com.docker.compose.project";
const composeService = "com.docker.compose.service";
const composeVolume = "com.docker.compose.volume";
const composeNetwork = "com.docker.compose.network";
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(?:COMPOSE_|DUALCONTEXT_|DOCKER_(?:HOST|CONTEXT|TLS.*|CERT_PATH|DEFAULT_PLATFORM)$)/i.test(key)) delete env[key];
}

function execute(args, options = {}) {
  const settings = { cwd: root, env, windowsHide: true, maxBuffer: 24 * 1024 * 1024, encoding: "utf8", ...options };
  const result = spawnSync("docker", args, settings);
  if (result.error) throw result.error;
  return result;
}

export function dockerIdentity() {
  const context = execute(["context", "show"]);
  if (context.status !== 0 || !context.stdout.trim()) throw new Error("Docker context is unavailable.");
  const name = context.stdout.trim();
  const info = execute(["--context", name, "info", "--format", "{{.ID}}"]);
  if (info.status !== 0 || !info.stdout.trim()) throw new Error("Docker daemon is unavailable.");
  const identity = { context: name, daemon: info.stdout.trim() };
  const installed = readJson(paths.host, null);
  if (installed && (installed.context !== identity.context || installed.daemon !== identity.daemon)) {
    throw new Error("This installation belongs to a different Docker context or daemon.");
  }
  return identity;
}

export function dockerFor(identity) {
  const command = (...args) => ["--context", identity.context, ...args];
  return {
    run(args, options = {}) {
      const { allowMissing = false, diagnostics = false, ...call } = options;
      const result = execute(command(...args), call);
      if (result.status === 0) return diagnostics ? `${result.stdout}\n${result.stderr}` : result.stdout?.trim() ?? "";
      if (allowMissing && /no such (?:object|container|volume|network|image)|network [^\r\n]+ not found/i.test(result.stderr ?? "")) return null;
      // Compose diagnostics may contain values from a secret environment file.
      throw new Error(`Docker ${args.slice(0, args[0] === "compose" ? 1 : 2).join(" ")} failed (exit ${result.status ?? "signal"}).`);
    },
    async stream(args, stdio) {
      await new Promise((resolve, reject) => {
        const child = spawn("docker", command(...args), { cwd: root, env, windowsHide: true, stdio });
        child.stderr?.resume();
        child.once("error", reject);
        child.once("close", (code, signal) => {
          if (code === 0) resolve();
          else reject(new Error(`Docker ${args[0]} failed (${code ?? signal}).`));
        });
        if (args[0] === "exec" && stdio[0] === "inherit") {
          const cancel = (signal) => child.kill(signal);
          const term = () => cancel("SIGTERM");
          const interrupt = () => cancel("SIGINT");
          process.once("SIGTERM", term);
          process.once("SIGINT", interrupt);
          child.once("close", () => {
            process.off("SIGTERM", term);
            process.off("SIGINT", interrupt);
          });
        }
      });
    }
  };
}

export const volumeName = (project) => `${project.stack}_dualcontext_data`;
export const networkName = (project) => `${project.stack}_dualcontext_internal`;
export const address = (project) => `http://127.0.0.1:${project.port}`;

export function inspect(docker, kind, name) {
  const result = docker.run([kind, "inspect", name], { allowMissing: true });
  return result === null ? null : JSON.parse(result)[0];
}

export function checkOwnership(docker, project, { mustExist = false, persisted = false, legacy = false, checkMount = true } = {}) {
  const volume = inspect(docker, "volume", volumeName(project));
  if (volume && (volume.Labels?.[composeProject] !== project.stack || volume.Labels?.[composeVolume] !== "dualcontext_data")) {
    throw new Error(`Volume ${volumeName(project)} belongs to another stack.`);
  }
  const network = inspect(docker, "network", networkName(project));
  if (network && (network.Labels?.[composeProject] !== project.stack || network.Labels?.[composeNetwork] !== "dualcontext_internal"
    || !network.IPAM?.Config?.some((item) => item.Subnet === project.subnet))) {
    throw new Error(`Network ${networkName(project)} is not the recorded project network.`);
  }
  const container = inspect(docker, "container", project.stack);
  const members = docker.run(["container", "ls", "-aq", "--no-trunc", "--filter", `label=${composeProject}=${project.stack}`]).split(/\s+/).filter(Boolean);
  if (members.some((id) => id !== container?.Id)) throw new Error(`Stack ${project.stack} contains an unexpected container.`);
  if ((mustExist || persisted) && (!volume || !network)) throw new Error(`Stack ${project.stack} is missing its recorded storage or network.`);
  if (mustExist && !container) throw new Error(`Stack ${project.stack} is missing its recorded container.`);
  if (!container) return null;
  const labels = container.Config.Labels;
  const binds = container.Mounts.filter((mount) => mount.Type === "bind");
  const storage = container.Mounts.filter((mount) => mount.Type === "volume");
  if (labels?.[composeProject] !== project.stack || labels?.[composeService] !== service
    || (labels[projectLabel] !== project.id && !(legacy && labels[projectLabel] === undefined))
    || !volume || !network || storage.length !== 1 || storage[0].Name !== volumeName(project) || storage[0].Destination !== dataDir
    || binds.length !== 1 || binds[0].Destination !== `${dataDir}/workspace` || binds[0].RW
    || (checkMount && !samePath(canonicalWorkspace(hostMountPath(binds[0].Source)), project.workspace))
    || Object.keys(container.NetworkSettings.Networks).length !== 1 || !container.NetworkSettings.Networks[networkName(project)]) {
    throw new Error(`Container ${project.stack} does not match the project resources.`);
  }
  const binding = container.HostConfig.PortBindings?.["18081/tcp"];
  if (Object.keys(container.HostConfig.PortBindings ?? {}).length !== 1 || binding?.length !== 1
    || binding[0].HostIp !== "127.0.0.1" || Number(binding[0].HostPort) !== project.port) {
    throw new Error(`Container ${project.stack} does not own the recorded loopback port.`);
  }
  return container;
}

function dotenvValue(value) {
  const text = String(value);
  if (/[\r\n\0]/.test(text)) throw new Error("Invalid Compose parameter.");
  return `'${text.replaceAll("'", "\\'")}'`;
}

export async function withCompose(docker, project, release, operation) {
  const file = path.join(location(project.id).directory, `compose-${randomUUID()}.env`);
  const values = {
    DUALCONTEXT_CONTAINER: project.stack,
    DUALCONTEXT_PROJECT_ID: project.id,
    DUALCONTEXT_PROJECT_NAME: project.name,
    DUALCONTEXT_HOST_PORT: project.port,
    DUALCONTEXT_SUBNET: project.subnet,
    DUALCONTEXT_WORKSPACE_DIR: project.workspace.replaceAll("\\", "/"),
    DUALCONTEXT_RUNTIME_ENV: release.env.replaceAll("\\", "/"),
    DUALCONTEXT_IMAGE: release.tag,
    DUALCONTEXT_SQL_DIGEST: release.sql,
    DUALCONTEXT_MEM_LIMIT: project.memory ?? "4g"
  };
  const args = ["compose", "--project-name", project.stack, "--project-directory", root,
    "--file", path.join(root, "docker-compose.yml"), "--env-file", file];
  try {
    writePrivate(file, Object.entries(values).map(([key, value]) => `${key}=${dotenvValue(value)}\n`).join(""));
    return await operation({
      run: (command, options) => docker.run([...args, ...command], options),
      stream: (command, stdio) => docker.stream([...args, ...command], stdio)
    });
  } finally {
    fs.rmSync(file, { force: true });
  }
}
