// 옛 수집 함수(096f753)와 새 수집 함수(HEAD)를 한 번들로 묶는다. 컨테이너 안에서 node 로 돌린다(dist 에는 node_modules 가 없으므로 pg 도 묶는다).
// 사용: node test/20261127/dataset-routing/acceptance/legacy-compare/build.mjs <출력 폴더>
// 옛 파일은 git show 096f753 으로 꺼낸다(작업 트리 파일이 아니다). 새 파일은 작업 트리 src 를 쓰므로 먼저 `git status` 가 비었는지 본다.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../../..");
const outDir = path.resolve(process.argv[2] ?? path.join(here, ".out"));
const oldRoot = path.join(outDir, "old-src");
const oldCommit = "096f753";
const oldFiles = ["collect/pgvector/index.ts", "collect/pgvector/excerpt.ts", "collect/pgvector/identifiers.ts", "collect/abort/index.ts"];

const dirty = execFileSync("git", ["status", "--short", "--", "apps/dualcontext/src/server", "packages"], { cwd: root, encoding: "utf8" }).trim();
const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
for (const file of oldFiles) {
  const target = path.join(oldRoot, "server", file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, execFileSync("git", ["show", `${oldCommit}:apps/dualcontext/src/server/${file}`], { cwd: root, encoding: "utf8" }));
}
// 새 코드: HEAD 커밋의 src 를 그대로 꺼낸다(작업 트리에 다른 작업의 미커밋 변경이 있어도 섞이지 않게).
const headRoot = path.join(outDir, "head-src");
mkdirSync(headRoot, { recursive: true });
const tarFile = path.join(outDir, "head-src.tar");
execFileSync("git", ["archive", "--format=tar", "-o", tarFile, "HEAD", "apps/dualcontext/src"], { cwd: root });
execFileSync("tar", ["-xf", tarFile, "-C", headRoot]);
await build({
  entryPoints: [path.join(here, "compare.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: path.join(outDir, "compare.cjs"),
  absWorkingDir: root,
  nodePaths: [path.join(root, "node_modules")],
  alias: { "old-pgvector": path.join(oldRoot, "server/collect/pgvector/index.ts"), "new-src": path.join(headRoot, "apps/dualcontext/src") },
  external: ["pg-native"],
  logLevel: "warning"
});
console.log(JSON.stringify({ outDir, head, oldCommit, srcDirty: dirty === "" ? null : dirty }));
