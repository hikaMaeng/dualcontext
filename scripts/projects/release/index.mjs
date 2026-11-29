import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { address, checkOwnership, inspect, service, withCompose } from "../docker/index.mjs";
import { checkNetwork, checkWorkspace, portAvailable } from "../provision/index.mjs";
import { loadState, location, withLock, writePrivate, writeState } from "../state/index.mjs";
import { buildImage, digest, imageIdPattern, verifyImage } from "./image.mjs";
import { backupAndVerify } from "../backup/index.mjs";

export function snapshotEnv(project, contents) {
  const env = path.join(location(project.id).releases, `${randomUUID()}.env`);
  writePrivate(env, contents);
  return { env, envHash: digest(contents) };
}

function validateSnapshot(project, release) {
  const directory = location(project.id).releases;
  if (typeof release.env !== "string" || path.dirname(release.env) !== directory
    || !/^[a-f0-9-]+\.env$/.test(path.basename(release.env))
    || digest(fs.readFileSync(release.env)) !== release.envHash) {
    throw new Error("Release configuration snapshot is missing or has changed.");
  }
}

async function ready(project, release, httpPaths) {
  for (const healthPath of httpPaths) {
    const reply = await fetch(`${address(project)}${healthPath}`, { signal: AbortSignal.timeout(3500), redirect: "error" });
    if (!reply.ok) return false;
  }
  if (release.legacy) return true;
  const reply = await fetch(`${address(project)}/api/admin/status`, { signal: AbortSignal.timeout(3500), redirect: "error" });
  return reply.ok && (await reply.json()).project?.id === project.id;
}

export async function verifyRelease(docker, project, release, { timeoutMs = 120_000, httpPaths = ["/health"] } = {}) {
  verifyImage(docker, release);
  const expires = Date.now() + timeoutMs;
  do {
    const container = checkOwnership(docker, project, { mustExist: true, legacy: release.legacy });
    if (container.Image !== release.image) throw new Error("The running container has a different image ID.");
    if (container.State.Running && container.State.Health?.Status === "healthy") {
      if (await ready(project, release, httpPaths).catch(() => false)) return container;
    }
    await setTimeout(1000);
  } while (Date.now() < expires);
  throw new Error(`Health or project identity verification failed at ${address(project)}.`);
}

async function applyRelease(docker, project, release, { legacyContainer = false, persisted = false, httpPaths } = {}) {
  validateSnapshot(project, release);
  verifyImage(docker, release);
  checkWorkspace(docker, project);
  checkOwnership(docker, project, { legacy: legacyContainer || release.legacy, persisted });
  await withCompose(docker, project, release, async (compose) => {
    compose.run(["config", "--quiet", service]);
    compose.run(["up", "-d", "--no-build", "--no-deps", "--pull", "never", "--force-recreate", service]);
  });
  return verifyRelease(docker, project, release, { httpPaths });
}

export async function recoverPending(docker, project, state) {
  if (!state.pending) return state;
  try {
    if (state.current) {
      await applyRelease(docker, project, state.current, { legacyContainer: state.current.legacy, persisted: true });
      if (!state.pending.wasRunning) {
        const container = checkOwnership(docker, project, { mustExist: true, legacy: state.current.legacy });
        docker.run(["container", "stop", container.Id]);
      }
    } else {
      const candidate = checkOwnership(docker, project);
      if (candidate?.State.Running) docker.run(["container", "stop", candidate.Id]);
    }
  } catch (error) {
    throw new Error(`Recovery failed for ${project.id}. The pending record was retained. ${error.message}`);
  }
  const recovered = { ...state, pending: null };
  writeState(project.id, recovered);
  return recovered;
}

export async function transition(docker, project, state, next, reason, httpPaths) {
  validateSnapshot(project, next);
  verifyImage(docker, next);
  if (state.current && state.current.sql !== next.sql) throw new Error("SQL files differ. Use a database migration and recovery plan before replacing this image.");
  checkWorkspace(docker, project);
  const running = checkOwnership(docker, project, { legacy: state.current?.legacy, persisted: state.current !== null });
  if (state.current && running && running.Image !== state.current.image) throw new Error("The current container does not match the verified release.");
  if (!running?.State.Running && !await portAvailable(project.port)) throw new Error(`Port ${project.port} is unavailable.`);
  checkNetwork(docker, project);
  const legacyCutover = state.current?.legacy && !next.legacy;
  if (legacyCutover) {
    if (!running) throw new Error("Restore the adopted legacy container before its first upgrade.");
    if (running.State.Running) {
      const openWork = docker.run(["exec", running.Id, "psql", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-U", "postgres",
        "-d", "dualcontext", "-c", `select
          (select count(*) from augment_runs where status = 'running') +
          (select count(*) from dataset_builds where status not in ('ready', 'failed', 'cancelled')) +
          (select count(*) from routing_checks where status in ('queued', 'running'))`]);
      if (openWork !== "0") throw new Error("The default project has active runs, builds, or routing checks. Wait for them before cutover.");
    }
    await withCompose(docker, project, next, async (compose) => {
      const dryRun = compose.run(["--dry-run", "up", "-d", "--no-deps", "--no-build", "--pull", "never", "--force-recreate", service], { diagnostics: true });
      if (/\b(?:volume|network)\b[^\r\n]*\b(?:creat|delet|remov)/i.test(dryRun)) {
        throw new Error("Compose dry run would replace a persisted resource.");
      }
    });
  }
  const armed = { ...state, pending: { reason, next, wasRunning: Boolean(running?.State.Running) } };
  writeState(project.id, armed);
  try {
    if (legacyCutover) {
      console.log(`deploy-backup status=running project=${project.id}`);
      if (running.State.Running) docker.run(["container", "stop", running.Id]);
      const backup = await backupAndVerify(docker, project, state.current);
      console.log(`deploy-backup status=verified directory=${backup}`);
    }
    const container = await applyRelease(docker, project, next, { legacyContainer: state.current?.legacy, persisted: state.current !== null, httpPaths });
    const unchanged = state.current?.image === next.image && state.current.envHash === next.envHash;
    const committed = { current: next, previous: unchanged ? state.previous : state.current, pending: null };
    writeState(project.id, committed);
    return container;
  } catch (error) {
    await recoverPending(docker, project, armed);
    throw new Error(`Transition failed for ${project.id}. Previous runtime state was recovered. ${error.message}`);
  }
}

function deployedArtifact(projects, image) {
  if (!imageIdPattern.test(image)) throw new Error("Use the full sha256 ID of a verified project release.");
  for (const id of projects) {
    const state = loadState(id);
    const match = [state.current, state.previous].find((release) => release?.image === image && !release.legacy);
    if (match) return { image, tag: match.tag, sql: match.sql, fingerprint: match.fingerprint, legacy: false };
  }
  throw new Error("No verified project release records this image.");
}

function report(project, result, start, release, container, error) {
  console.log("deploy-report-begin");
  console.log(`result: status=${error ? "failed" : "ok"} services=${service} project=${project.id} compose=${result}`);
  console.log(`time: total=${Date.now() - start}ms`);
  console.log(error
    ? `verify: ${error.message}`
    : `verify: service=${service} project=${project.id} port=127.0.0.1:${project.port} health[/health]=ok container=${container.State.Health.Status} image=${release.image}`);
  console.log("changed: files_edited=none");
  console.log("deploy-report-end");
}

export async function deploy(docker, project, { promotion, projects }) {
  const start = Date.now();
  let result = "failed";
  try {
    return await withLock(`project-${project.id}`, async () => {
      const state = await recoverPending(docker, project, loadState(project.id));
      checkWorkspace(docker, project);
      checkOwnership(docker, project, { legacy: state.current?.legacy, persisted: state.current !== null });
      const file = location(project.id).env;
      const env = fs.readFileSync(file);
      const healthPaths = [...new Set(["/health", ...(process.env.DEPLOY_HEALTH_PATHS ?? "").split(/\s+/).filter(Boolean)])];
      if (healthPaths.some((item) => !/^\/(?!\/)/.test(item))) throw new Error("Deploy health paths must be local HTTP paths.");
      const image = promotion ? deployedArtifact(projects, promotion) : await buildImage(docker, project);
      if (image.image === state.current?.image && digest(env) === state.current.envHash) {
        const container = await verifyRelease(docker, project, state.current, { timeoutMs: 0, httpPaths: healthPaths }).catch(() => null);
        if (container) {
          result = "already-current";
          report(project, result, start, state.current, container);
          return container;
        }
      }
      const next = { ...image, ...snapshotEnv(project, env) };
      const container = await transition(docker, project, state, next, promotion ? "promotion" : "deploy", healthPaths);
      result = "refreshed";
      report(project, result, start, next, container);
      return container;
    });
  } catch (error) {
    report(project, result, start, null, null, error);
    throw error;
  }
}

export async function rollback(docker, project) {
  return withLock(`project-${project.id}`, async () => {
    const state = await recoverPending(docker, project, loadState(project.id));
    if (!state.previous) throw new Error("This project has no previous verified release.");
    const container = await transition(docker, project, state, state.previous, "rollback");
    return { project: project.id, image: container.Image, health: container.State.Health.Status };
  });
}

export function deployedContainer(docker, project, { mustRun = false } = {}) {
  const state = loadState(project.id);
  if (state.pending && mustRun) throw new Error(`Project ${project.id} has a release change in progress.`);
  const container = checkOwnership(docker, project, { legacy: state.current?.legacy, checkMount: false });
  if (mustRun && (!container?.State.Running || container.Image !== state.current?.image)) {
    throw new Error(`Project ${project.id} has no verified running container.`);
  }
  return container;
}

export async function stop(docker, project) {
  return withLock(`project-${project.id}`, async () => {
    await recoverPending(docker, project, loadState(project.id));
    const container = deployedContainer(docker, project);
    if (container?.State.Running) docker.run(["container", "stop", container.Id]);
    return { project: project.id, running: false };
  });
}
