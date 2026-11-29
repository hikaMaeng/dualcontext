import { inspect, checkOwnership, dataDir, networkName } from "../docker/index.mjs";
import { snapshotEnv, verifyRelease } from "../release/index.mjs";
import { preserveImage, sqlImageDigest } from "../release/image.mjs";
import { checkWorkspace } from "./index.mjs";
import {
  canonicalWorkspace, defaultId, hostMountPath, loadProject, location, paths, readJson, withLock,
  writeJson, writePrivate, writeState
} from "../state/index.mjs";

const topology = new Set([
  "PORT", "NODE_ENV", "PGHOST", "PGDATA", "DB_NAME", "DUALCONTEXT_PORT", "DUALCONTEXT_HOST_PORT",
  "DUALCONTEXT_DATABASE_URL", "DUALCONTEXT_DATA_DIR", "DUALCONTEXT_INTERNAL_PORT", "DUALCONTEXT_CRAWLER_URL",
  "DUALCONTEXT_CRAWLER_TOKEN", "DUALCONTEXT_PROJECT_ID", "DUALCONTEXT_PROJECT_NAME", "PATH"
]);

export async function adopt(docker, identity) {
  return withLock("registry", async () => {
    if (loadProject(defaultId, null)) throw new Error("The default project is already registered.");
    const base = { id: defaultId, name: "DualContext", stack: defaultId };
    const container = inspect(docker, "container", defaultId);
    if (!container?.State.Running) throw new Error("The existing default container must be running for adoption.");
    const source = container.Mounts.find((item) => item.Type === "bind" && item.Destination === `${dataDir}/workspace`)?.Source;
    const subnet = inspect(docker, "network", networkName(base))?.IPAM?.Config?.[0]?.Subnet;
    const port = Number(container.HostConfig.PortBindings?.["18081/tcp"]?.[0]?.HostPort);
    if (!source || subnet !== "10.253.250.0/24" || !Number.isInteger(port) || port < 10000 || port > 59999) {
      throw new Error("The existing deployment does not match the legacy Compose network, port, or workspace.");
    }
    const memory = container.HostConfig.Memory / (1024 ** 3);
    const project = { ...base, port, subnet, workspace: canonicalWorkspace(hostMountPath(source)), memory: memory ? `${memory}g` : "4g" };
    checkWorkspace(docker, project);
    checkOwnership(docker, project, { mustExist: true, legacy: true });
    const original = inspect(docker, "image", container.Image);
    const inherited = new Set(original.Config.Env ?? []);
    const env = (container.Config.Env ?? []).filter((line) => !inherited.has(line) && !topology.has(line.split("=", 1)[0]));
    if (env.some((line) => /[\r\n\0]/.test(line))) throw new Error("Existing runtime has a multiline value. Normalize it before adoption.");
    const contents = `# Runtime configuration inherited from the existing container.\n${env.join("\n")}\n`;
    const release = {
      image: container.Image,
      tag: preserveImage(docker, container.Image),
      sql: sqlImageDigest(docker, container.Id),
      legacy: true,
      ...snapshotEnv(project, contents)
    };
    await verifyRelease(docker, project, release);
    if (readJson(paths.host, null) === null) writeJson(paths.host, identity);
    writePrivate(location(defaultId).env, contents);
    writeState(defaultId, { current: release, previous: null, pending: null });
    writeJson(location(defaultId).settings, project);
    return project;
  });
}
