import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { inspect, initdbLabel, service, withCompose } from "../docker/index.mjs";
import { location, paths, readJson, root, withLock, writeJson, writePrivate } from "../state/index.mjs";

export const digest = (contents) => createHash("sha256").update(contents).digest("hex");
export const imageIdPattern = /^sha256:[a-f0-9]{64}$/;
const tagFor = (id) => `dualcontext-runtime:sha256-${id.slice(7)}`;
const initdb = path.join(root, "apps/dualcontext/docker/initdb");

function sqlSourceDigest() {
  const files = fs.readdirSync(initdb).filter((file) => file.endsWith(".sql")).sort();
  return digest(files.map((file) => {
    const sql = fs.readFileSync(path.join(initdb, file), "utf8").replace(/\r\n/g, "\n");
    return `${digest(sql)}  ${file}\n`;
  }).join(""));
}

export function sqlImageDigest(docker, containerId) {
  const output = docker.run(["exec", containerId, "bash", "-euc", String.raw`cd /opt/dualcontext/initdb
export LC_ALL=C
for file in *.sql; do
  hash=$(sed 's/\r$//' "$file" | sha256sum | cut -d ' ' -f1)
  printf '%s  %s\n' "$hash" "$file"
done`]);
  return digest(`${output}\n`);
}

export function preserveImage(docker, id) {
  if (!imageIdPattern.test(id)) throw new Error("Expected an immutable Docker image ID.");
  const tag = tagFor(id);
  const existing = inspect(docker, "image", tag);
  if (existing && existing.Id !== id) throw new Error("The preserved image tag points to another image.");
  if (!existing) docker.run(["image", "tag", id, tag]);
  return tag;
}

export function verifyImage(docker, release) {
  if (!imageIdPattern.test(release.image) || release.tag !== tagFor(release.image)) throw new Error("Invalid recorded image.");
  const image = inspect(docker, "image", release.tag);
  if (image?.Id !== release.image || (!release.legacy && image.Config.Labels?.[initdbLabel] !== release.sql)) {
    throw new Error("The recorded image or SQL digest no longer matches Docker.");
  }
}

function addTree(hash, entry) {
  const stat = fs.statSync(path.join(root, entry));
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(path.join(root, entry)).sort()) addTree(hash, `${entry}/${name}`);
  } else {
    hash.update(`${entry}\0${stat.size}\0`);
    hash.update(fs.readFileSync(path.join(root, entry)));
  }
}

function artifactFingerprint() {
  const hash = createHash("sha256");
  for (const entry of [
    "docker-compose.yml", "apps/dualcontext/dist", "apps/dualcontext/docker/Dockerfile",
    "apps/dualcontext/docker/entrypoint.sh", "apps/dualcontext/docker/healthcheck.sh",
    "apps/dualcontext/docker/crawler", "apps/dualcontext/docker/initdb"
  ]) addTree(hash, entry);
  return hash.digest("hex");
}

function localNpm(args) {
  const npmCli = process.env.npm_execpath
    ?? (process.platform === "win32" ? path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js") : undefined);
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, ...args], { cwd: root, stdio: "inherit", windowsHide: true })
    : spawnSync("npm", args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`npm ${args.join(" ")} failed (exit ${result.status ?? result.signal}).`);
}

function buildLocal() {
  const expected = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).engines.node;
  const gate = spawnSync(process.execPath, ["scripts/node-range.mjs", expected, process.versions.node], { cwd: root, stdio: "inherit" });
  if (gate.status !== 0) throw new Error(`Node ${process.versions.node} is outside ${expected}.`);
  const started = Date.now();
  const install = createHash("sha256");
  install.update(`${process.platform}/${process.arch}/${process.versions.node}\n`);
  for (const folder of ["apps", "packages"]) {
    for (const name of fs.readdirSync(path.join(root, folder)).sort()) {
      if (fs.existsSync(path.join(root, folder, name, "package.json"))) addTree(install, `${folder}/${name}/package.json`);
    }
  }
  addTree(install, "package.json");
  addTree(install, "package-lock.json");
  const key = install.digest("hex");
  const marker = path.join(root, "node_modules/.dualcontext-dependencies");
  const required = !fs.existsSync(marker) || fs.readFileSync(marker, "utf8") !== key;
  if (required) {
    localNpm(["ci"]);
    writePrivate(marker, key);
  }
  console.log(`deploy-phase phase=install status=${required ? "ran" : "skipped"} elapsed_ms=${Date.now() - started}`);
  const buildStart = Date.now();
  localNpm(["exec", "--", "turbo", "run", "build", "--filter=./apps/dualcontext"]);
  console.log(`deploy-phase phase=build status=ok elapsed_ms=${Date.now() - buildStart}`);
}

export async function buildImage(docker, project) {
  return withLock("build", async () => {
    buildLocal();
    const fingerprint = artifactFingerprint();
    const sql = sqlSourceDigest();
    const saved = readJson(paths.build, null);
    if (saved?.fingerprint === fingerprint && saved.sql === sql && inspect(docker, "image", saved.tag)?.Id === saved.image) {
      verifyImage(docker, saved);
      return saved;
    }
    const staging = { tag: `dualcontext-build:${randomUUID()}`, sql, env: location(project.id).env };
    await withCompose(docker, project, staging, async (compose) => {
      compose.run(["config", "--quiet"]);
      console.log("deploy-phase phase=compose-build status=running");
      compose.run(["build", service]);
    });
    const image = inspect(docker, "image", staging.tag)?.Id;
    const release = { image, tag: preserveImage(docker, image), sql, fingerprint, legacy: false };
    verifyImage(docker, release);
    writeJson(paths.build, release);
    docker.run(["image", "rm", staging.tag]);
    return release;
  });
}
