import { spawn, spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { address, dockerFor, dockerIdentity } from "./docker/index.mjs";
import { adopt } from "./provision/adopt.mjs";
import { createProject } from "./provision/index.mjs";
import { deploy, deployedContainer, rollback, stop } from "./release/index.mjs";
import { configuredProjects, defaultId, loadProject, loadState, location, projectId, root } from "./state/index.mjs";

const entry = fileURLToPath(import.meta.url);
const arguments_ = process.argv.slice(2);
const print = (value) => console.log(JSON.stringify(value, null, 2));
const usage = `npm run project -- create <id> [--name <name>] [--port <port>] [--workspace <directory>]
npm run project -- list | status <id> | open <id> | stop <id> | adopt | rollback <id>
npm run --silent project -- mcp <id>
npm run deploy -- dualcontext --project <id> [--release <sha256:image-id>]`;

function publicProject(project) {
  const { id, name, stack, port, subnet, workspace } = project;
  return { id, name, stack, port, subnet, workspace, url: address(project), runtimeEnv: location(id).env };
}

function openBrowser(url) {
  const command = process.platform === "win32" ? "rundll32.exe" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

async function main([command, ...args]) {
  if (!command || command === "help" || command === "--help") return void console.log(usage);
  if (command === "list" && args.length === 0) return print(configuredProjects().map(publicProject));
  if (command === "mcp" && args.length <= 1) {
    const id = projectId(args[0] ?? defaultId);
    if (!loadProject(id, null)) throw new Error(`Project ${id} is not registered.`);
    return print({ mcpServers: { [id === defaultId ? defaultId : `dualcontext-${id}`]: {
      command: process.execPath, args: [entry, "stdio", "--project", id]
    } } });
  }
  if (command === "stdio") {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { project: { type: "string" } } });
    if (positionals.length > 1 || (values.project !== undefined && positionals.length > 0)) {
      throw new Error("Specify the MCP project once with --project <id>.");
    }
    const id = projectId(values.project ?? positionals[0] ?? defaultId);
    const project = loadProject(id, null);
    if (!project) throw new Error(`Project ${id} is not registered.`);
    const docker = dockerFor(dockerIdentity());
    const container = deployedContainer(docker, project, { mustRun: true });
    return docker.stream(["exec", "-i", container.Id, "node", "/app/dist/server/index.js", "--stdio"], ["inherit", "inherit", "inherit"]);
  }
  const identity = dockerIdentity();
  const docker = dockerFor(identity);
  if (command === "adopt" && args.length === 0) return print(publicProject(await adopt(docker, identity)));
  if (command === "create") {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      name: { type: "string" }, port: { type: "string" }, workspace: { type: "string" }, memory: { type: "string" }
    } });
    if (positionals.length !== 1) throw new Error("create requires one project ID.");
    return print(publicProject(await createProject(docker, identity, projectId(positionals[0]), values)));
  }
  if (command === "deploy") {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      project: { type: "string" }, release: { type: "string" }, all: { type: "boolean" }
    } });
    if (positionals.length > 1 || (positionals[0] && !/^((?:apps\/)?dualcontext)\/?$/.test(positionals[0]))
      || (values.all && values.project)) throw new Error("Deploy the dualcontext service in one project.");
    const id = projectId(values.project ?? defaultId);
    let project = loadProject(id, null);
    if (!project && id === defaultId) {
      project = await createProject(docker, identity, id, {});
    }
    if (!project) throw new Error(`Project ${id} is not registered. Create it first.`);
    await deploy(docker, project, { promotion: values.release, projects: configuredProjects().map((item) => item.id) });
    return;
  }
  if (args.length !== 1) throw new Error(usage);
  const project = loadProject(projectId(args[0]), null);
  if (!project) throw new Error(`Project ${args[0]} is not registered.`);
  if (command === "status") {
    const container = deployedContainer(docker, project);
    const state = loadState(project.id);
    return print({ ...publicProject(project), running: Boolean(container?.State.Running),
      health: container?.State.Health?.Status ?? null, container: container?.Id ?? null,
      image: container?.Image ?? null, current: state.current?.image ?? null,
      previous: state.previous?.image ?? null, pending: state.pending?.reason ?? null });
  }
  if (command === "open") {
    deployedContainer(docker, project, { mustRun: true });
    return openBrowser(address(project));
  }
  if (command === "stop") return print(await stop(docker, project));
  if (command === "rollback") return print(await rollback(docker, project));
  throw new Error(usage);
}

try {
  if (process.platform === "linux" && process.env.WSL_DISTRO_NAME) {
    const converted = spawnSync("wslpath", ["-w", entry], { encoding: "utf8" });
    if (converted.status !== 0) throw new Error("Cannot resolve the Windows project CLI path.");
    const forwarded = spawnSync("node.exe", [converted.stdout.trim(), ...arguments_], { cwd: root, stdio: "inherit" });
    if (forwarded.error) throw forwarded.error;
    process.exitCode = forwarded.status ?? 1;
  } else {
    await main(arguments_);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
