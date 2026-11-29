import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [aId, bId, output] = process.argv.slice(2);
assert(aId && bId && aId !== bId && [aId, bId].every((id) => /^verify-[a-z0-9-]+$/.test(id)));
assert(output, "Pass a path for the acceptance record.");

function cli(...args) {
  return JSON.parse(execFileSync(process.execPath, ["scripts/projects/index.mjs", ...args], { encoding: "utf8" }));
}

function sql(project, expression) {
  assert(project.running && project.container && project.stack === `dualcontext-${project.id}`);
  return execFileSync("docker", ["exec", project.container, "psql", "-X", "-At", "-v", "ON_ERROR_STOP=1",
    "-U", "postgres", "-d", "dualcontext", "-c", expression], { encoding: "utf8" }).trim();
}

async function admin(project, endpoint, body) {
  const response = await fetch(`${project.url}/api/admin${endpoint}`, body === undefined ? undefined : {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" }
  });
  assert(response.ok, `${project.id} ${endpoint} ${response.status} ${await response.clone().text()}`);
  return response.json();
}

async function augment(project, query, expected, rejected) {
  const config = cli("mcp", project.id).mcpServers[`dualcontext-${project.id}`];
  assert.deepEqual(config.args.slice(1), ["stdio", "--project", project.id]);
  const transport = new StdioClientTransport({ ...config, stderr: "ignore" });
  const client = new Client({ name: "isolation-acceptance", version: "1" });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map((tool) => tool.name), ["augment_context"]);
    assert.deepEqual(Object.keys(tools.tools[0].inputSchema.properties).sort(), ["effort", "query", "size"]);
    const result = await client.callTool({ name: "augment_context", arguments: { query, effort: "light" } }, undefined, { timeout: 30000 });
    assert(!result.isError);
    const text = result.content.map((part) => part.text).join("\n");
    assert(text.includes(expected), text);
    assert(!text.includes(rejected), text);
    const runs = await admin(project, "/runs");
    const run = runs.items.find((item) => item.query === query);
    assert(run, `Run missing from ${project.id}`);
    const stored = await admin(project, `/runs/${run.id}`);
    assert(stored.context.includes(expected) && !stored.context.includes(rejected));
    return run.id;
  } finally {
    await client.close();
  }
}

async function fixture(project, key, marker) {
  const workspace = path.join(project.workspace, key);
  mkdirSync(workspace);
  writeFileSync(path.join(workspace, "evidence.txt"), `${key} evidence ${marker}\n`, "utf8");
  sql(project, "update researchers set enabled = false; update writers set active = false;");
  const researcher = await admin(project, "/researchers", {
    name: key, description: key, keywords: [key], type: "folder",
    config: { path: `workspace/${key}`, topK: 1 },
    router: { steps: [{ type: "keyword", topK: 1, parts: false, onError: "none" }] }
  });
  const table = `ds_${key}`;
  sql(project, `create table ${table} (id int primary key, source_id text, title text, body text, embedding vector(3));
    insert into ${table} values (1, 'source', 'title', '${marker}', '[1,0,0]');`);
  const dataset = await admin(project, "/datasets", {
    name: key, source: { kind: "table", table }, mapping: null,
    chunking: { method: "none", maxTokens: 256, overlapTokens: 0, minTokens: 0,
      headingPrefix: false, stripFrontMatter: false, tokenizer: { kind: "builtin" } },
    embedding: { model: "", dimensions: 3, mrlDimensions: null }
  });
  return { researcher: researcher.id, dataset: dataset.id, table };
}

async function build(project, dataset, resync = false) {
  const started = await admin(project, `/datasets/${dataset}/builds`, { resync });
  for (let attempt = 0; attempt < 50; attempt++) {
    const state = await admin(project, `/datasets/${dataset}/builds/${started.id}`);
    if (state.status === "ready") return state.id;
    assert(!["failed", "cancelled"].includes(state.status), JSON.stringify(state));
    await setTimeout(300);
  }
  throw new Error("Dataset build did not complete.");
}

const a = cli("status", aId);
const b = cli("status", bId);
assert(a.running && b.running && a.container !== b.container);
assert(a.image === b.image);
assert(a.port !== b.port && a.subnet !== b.subnet && a.workspace !== b.workspace);
assert.equal((await admin(a, "/status")).project.id, a.id);
assert.equal((await admin(b, "/status")).project.id, b.id);
const key = `separation${randomUUID().replaceAll("-", "").slice(0, 8)}`;
const markers = ["amaranthevidence", "cobaltitevidence"];
const af = await fixture(a, key, markers[0]);
const bf = await fixture(b, key, markers[1]);
const datasetBuildA = await build(a, af.dataset);
const datasetBuildB = await build(b, bf.dataset);
const rebuiltA = await build(a, af.dataset, true);
assert(rebuiltA > datasetBuildA);
assert.equal((await admin(b, `/datasets/${bf.dataset}`)).activeBuildId, datasetBuildB);
assert.equal(sql(b, `select body from ${bf.table}`), markers[1]);
const runA = await augment(a, key, markers[0], markers[1]);
const runB = await augment(b, key, markers[1], markers[0]);

const beforeEnv = readFileSync(a.runtimeEnv);
try {
  writeFileSync(a.runtimeEnv, Buffer.concat([beforeEnv, Buffer.from("\nDUALCONTEXT_CHAT_WORKERS=3\n")]));
  const redeploy = spawnSync(process.execPath, ["scripts/projects/index.mjs", "deploy", "dualcontext", "--project", a.id, "--release", a.image],
    { encoding: "utf8" });
  assert.equal(redeploy.status, 0, redeploy.stdout + redeploy.stderr);
  assert.notEqual(cli("status", aId).container, a.container);
  assert.equal(cli("status", bId).container, b.container);
  const updated = cli("status", aId);
  assert.equal(execFileSync("docker", ["exec", updated.container, "printenv", "DUALCONTEXT_CHAT_WORKERS"], { encoding: "utf8" }).trim(), "3");
  cli("rollback", a.id);
  const rolledBack = cli("status", aId);
  assert.equal(rolledBack.image, a.image);
  assert.notEqual(rolledBack.container, updated.container);
  assert.equal(cli("status", bId).container, b.container);
} finally {
  writeFileSync(a.runtimeEnv, beforeEnv);
}

cli("stop", a.id);
assert(!cli("status", aId).running);
const wrongTarget = spawnSync(process.execPath, ["scripts/projects/index.mjs", "stdio", "--project", a.id], { input: "", encoding: "utf8" });
assert.notEqual(wrongTarget.status, 0);
assert.equal(wrongTarget.stdout, "");
assert.equal(cli("status", bId).container, b.container);
const runBWhileAStopped = await augment(b, `${key} isolation`, markers[1], markers[0]);
writeFileSync(output, JSON.stringify({
  image: a.image, a: { id: a.id, port: a.port, run: runA, datasetBuildA, rebuiltA },
  b: { id: b.id, port: b.port, run: runB, datasetBuildB, runBWhileAStopped },
  checks: ["separate resources", "project identity", "dataset rebuild", "MCP and run logs",
    "scoped redeploy", "scoped rollback", "scoped stop", "stopped MCP rejected"]
}, null, 2));
console.log(`Project isolation verified. Evidence at ${output}.`);
