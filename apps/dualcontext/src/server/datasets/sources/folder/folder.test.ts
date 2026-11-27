import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { FolderSource } from "dualcontext_domain/common";
import type { DatasetContext } from "../../types.js";
import { SourceError } from "../errors/index.js";
import { globMatcher } from "./glob.js";
import { folderFiles, listFolder } from "./index.js";

/** 볼륨(data) + 볼륨 밖 폴더(outside). 파일 맵의 키는 볼륨 기준 상대 경로. */
async function volume(files: Record<string, string>) {
  const base = await mkdtemp(path.join(os.tmpdir(), "dsc-fo-"));
  const data = path.join(base, "data");
  const outside = path.join(base, "outside");
  await mkdir(path.join(data, "pgdata"), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(path.join(data, "pgdata", "PG_VERSION"), "17");
  await writeFile(path.join(outside, "secret.md"), "# 비밀");
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(data, name)), { recursive: true });
    await writeFile(path.join(data, name), text);
  }
  return { ctx: { dataDir: data } as unknown as DatasetContext, data, outside, done: () => rm(base, { recursive: true, force: true }) };
}

/** 링크를 만든다. 윈도우는 관리자 권한 없이 폴더 정션만 된다: 파일 링크를 못 만들면 false. */
async function link(target: string, at: string, dir: boolean): Promise<boolean> {
  try {
    await symlink(target, at, process.platform === "win32" ? (dir ? "junction" : "file") : dir ? "dir" : "file");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") return false;
    throw error;
  }
}

const folder = (p: string, include: string[] = [], exclude: string[] = []): FolderSource => ({ kind: "folder", path: p, include, exclude });
const isSourceError = (status: number, code?: string) => (error: unknown) => error instanceof SourceError && error.status === status && (code === undefined || error.code === code);

test("glob: 이름만 있는 패턴은 모든 단계, / 가 있으면 전체 경로, ** · {} · [] · ?", () => {
  const m = (pattern: string, p: string) => globMatcher(pattern).file(p);
  assert.equal(m("*.md", "a.md"), true);
  assert.equal(m("*.md", "x/y/a.md"), true);
  assert.equal(m("*.md", "a.mdx"), false);
  assert.equal(m("docs/*.md", "docs/a.md"), true);
  assert.equal(m("docs/*.md", "docs/sub/a.md"), false);
  assert.equal(m("docs/**/*.md", "docs/a.md"), true);
  assert.equal(m("docs/**/*.md", "docs/sub/deep/a.md"), true);
  assert.equal(m("**/*.{md,txt}", "z/a.txt"), true);
  assert.equal(m("file?.[ct]sv", "file1.csv"), true);
  assert.equal(m("file?.[!c]sv", "file1.csv"), false);
  assert.equal(m("./a.md", "a.md"), true);
  assert.equal(m("a+b(1).md", "a+b(1).md"), true);
  assert.equal(globMatcher("node_modules/**").dir("node_modules"), true);
  assert.equal(globMatcher("drafts/**").dir("x/drafts"), false);
  assert.equal(globMatcher("*.md").dir("a"), false);
});

test("폴더 목록: 최상위에서 pgdata 는 보이지 않고 폴더 먼저 · 이름 순, 파일은 크기 · 형식", async () => {
  const v = await volume({ "workspace/p/docs/b.md": "bb", "workspace/p/docs/a.csv": "x", "workspace/p/docs/sub/c.txt": "c", "zeta.txt": "z" });
  try {
    const root = await listFolder(v.ctx, "");
    assert.deepEqual(
      root.entries.map((e) => [e.kind, e.path]),
      [
        ["dir", "workspace"],
        ["file", "zeta.txt"]
      ]
    );
    const docs = await listFolder(v.ctx, "workspace/p/docs");
    assert.deepEqual(docs, {
      path: "workspace/p/docs",
      truncated: false,
      entries: [
        { name: "sub", path: "workspace/p/docs/sub", kind: "dir" },
        { name: "a.csv", path: "workspace/p/docs/a.csv", kind: "file", size: 1, format: "csv" },
        { name: "b.md", path: "workspace/p/docs/b.md", kind: "file", size: 2, format: "markdown" }
      ]
    });
  } finally {
    await v.done();
  }
});

test("폴더 경로 차단: 볼륨 밖(..) · 절대 경로 · pgdata(대소문자 · .. 우회) · 없는 경로 · 파일", async () => {
  const v = await volume({ "workspace/a.md": "a" });
  try {
    await assert.rejects(listFolder(v.ctx, "../outside"), isSourceError(400, "outside-volume"));
    await assert.rejects(listFolder(v.ctx, "workspace/../../outside"), isSourceError(400, "outside-volume"));
    await assert.rejects(listFolder(v.ctx, "/etc"), isSourceError(400, "invalid-path"));
    await assert.rejects(listFolder(v.ctx, "C:\\Windows"), isSourceError(400, "invalid-path"));
    await assert.rejects(listFolder(v.ctx, "pgdata"), isSourceError(403, "pgdata"));
    await assert.rejects(listFolder(v.ctx, "PGDATA"), isSourceError(403, "pgdata"));
    await assert.rejects(listFolder(v.ctx, "workspace/../pgdata"), isSourceError(403, "pgdata"));
    await assert.rejects(listFolder(v.ctx, "nope"), isSourceError(404, "not-found"));
    await assert.rejects(listFolder(v.ctx, "workspace/a.md"), isSourceError(400, "not-a-directory"));
    await assert.rejects(folderFiles(v.ctx, folder(""), 10), isSourceError(400, "invalid-path"));
    await assert.rejects(folderFiles(v.ctx, folder("pgdata"), 10), isSourceError(403, "pgdata"));
  } finally {
    await v.done();
  }
});

test("심볼릭 링크(폴더): 볼륨 밖 · pgdata 를 가리키면 목록에서 숨기고 탐색은 symlink-outside 로 건너뛰며 출처 경로로 쓰면 거부", async () => {
  const v = await volume({ "workspace/docs/a.md": "# a", "workspace/shared/s.md": "# s" });
  try {
    assert.equal(await link(v.outside, path.join(v.data, "workspace", "docs", "out"), true), true);
    assert.equal(await link(path.join(v.data, "pgdata"), path.join(v.data, "workspace", "docs", "db"), true), true);
    assert.equal(await link(path.join(v.data, "workspace", "shared"), path.join(v.data, "workspace", "docs", "inside"), true), true);
    // 순환: 자기 상위 폴더를 가리키는 링크.
    assert.equal(await link(path.join(v.data, "workspace"), path.join(v.data, "workspace", "docs", "loop"), true), true);

    const listing = await listFolder(v.ctx, "workspace/docs");
    assert.deepEqual(
      listing.entries.map((e) => e.name),
      ["inside", "loop", "a.md"]
    );

    const skipped: [string, string][] = [];
    const files = await folderFiles(v.ctx, folder("workspace/docs"), 100, undefined, { onSkip: (p, reason) => skipped.push([p, reason]) });
    // loop → workspace 안의 docs · shared 는 이미 들어간 실제 폴더라 다시 들어가지 않는다(순환 · 중복 차단).
    assert.deepEqual(
      files.map((f) => f.path),
      ["a.md", "inside/s.md"]
    );
    assert.deepEqual(skipped.sort(), [
      ["db", "symlink-outside"],
      ["out", "symlink-outside"]
    ]);

    await assert.rejects(folderFiles(v.ctx, folder("workspace/docs/out"), 10), isSourceError(400, "outside-volume"));
    await assert.rejects(folderFiles(v.ctx, folder("workspace/docs/db"), 10), isSourceError(403, "pgdata"));
    await assert.rejects(listFolder(v.ctx, "workspace/docs/db"), isSourceError(403, "pgdata"));
  } finally {
    await v.done();
  }
});

test("심볼릭 링크(파일): 볼륨 밖 파일 링크는 건너뛰고, 목록 뒤 링크를 바꾸면 열 때 거부", { skip: process.platform === "win32" ? "윈도우는 관리자 권한 없이 파일 링크를 만들 수 없다(리눅스 컨테이너에서 실행)" : false }, async () => {
  const v = await volume({ "workspace/docs/a.md": "# a", "workspace/other.md": "# 다른 파일" });
  try {
    await link(path.join(v.outside, "secret.md"), path.join(v.data, "workspace", "docs", "secret.md"), false);
    await link(path.join(v.data, "workspace", "other.md"), path.join(v.data, "workspace", "docs", "z.md"), false);
    const skipped: string[] = [];
    const files = await folderFiles(v.ctx, folder("workspace/docs"), 10, undefined, { onSkip: (p) => skipped.push(p) });
    assert.deepEqual(
      files.map((f) => f.path),
      ["a.md", "z.md"]
    );
    assert.deepEqual(skipped, ["secret.md"]);
    // 목록을 만든 뒤 링크를 볼륨 밖으로 바꾼다.
    await unlink(path.join(v.data, "workspace", "docs", "z.md"));
    await link(path.join(v.outside, "secret.md"), path.join(v.data, "workspace", "docs", "z.md"), false);
    const changed = files[1];
    assert.ok(changed);
    await assert.rejects(
      (async () => {
        for await (const chunk of changed.stream()) void chunk;
      })(),
      isSourceError(409, "source-changed")
    );
  } finally {
    await v.done();
  }
});

test("폴더 파일: 기본은 형식을 아는 파일만, 포함 · 제외 glob, 깊이 우선 이름 순, 같은 트리면 같은 순서", async () => {
  const v = await volume({
    "w/d/b.md": "b",
    "w/d/a.txt": "a",
    "w/d/a-b.csv": "x",
    "w/d/a/z.md": "z",
    "w/d/img.png": "png",
    "w/d/drafts/x.md": "x",
    "w/d/node_modules/m.md": "m"
  });
  try {
    const all = await folderFiles(v.ctx, folder("w/d"), 100);
    assert.deepEqual(
      all.map((f) => f.path),
      ["a/z.md", "a-b.csv", "a.txt", "b.md", "drafts/x.md", "node_modules/m.md"]
    );
    assert.deepEqual(
      (await folderFiles(v.ctx, folder("w/d"), 100)).map((f) => f.path),
      all.map((f) => f.path)
    );
    const filtered = await folderFiles(v.ctx, folder("w/d", ["*.md", "*.png"], ["drafts/**", "node_modules/**"]), 100);
    assert.deepEqual(
      filtered.map((f) => [f.path, f.format]),
      [
        ["a/z.md", "markdown"],
        ["b.md", "markdown"],
        ["img.png", null]
      ]
    );
    // 실제 내용을 디스크에서 읽는다.
    const chunks: Buffer[] = [];
    for await (const chunk of (filtered[1] as (typeof filtered)[number]).stream()) chunks.push(Buffer.from(chunk));
    assert.equal(Buffer.concat(chunks).toString(), "b");
  } finally {
    await v.done();
  }
});

test("폴더 파일 상한: maxFiles 를 넘으면 413 too-many-files, truncate 면 앞 maxFiles 개와 알림", async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 12; i += 1) files[`w/many/f${String(i).padStart(2, "0")}.txt`] = String(i);
  const v = await volume(files);
  try {
    await assert.rejects(folderFiles(v.ctx, folder("w/many"), 10), isSourceError(413, "too-many-files"));
    let truncated = false;
    const first = await folderFiles(v.ctx, folder("w/many"), 10, undefined, { truncate: true, onTruncated: () => (truncated = true) });
    assert.equal(first.length, 10);
    assert.equal(first[9]?.path, "f09.txt");
    assert.equal(truncated, true);
  } finally {
    await v.done();
  }
});

test("숨김 경로(L4): 목록 · 탐색(미리보기 포함)에서 기본 제외, 포함 glob 이 점 조각을 적으면 그 탐색에서만 들어간다", async () => {
  const v = await volume({
    "workspace/docs/a.md": "# 보임",
    "workspace/docs/.env.md": "TOKEN=x",
    "workspace/docs/.git/notes.md": "# 숨김 폴더",
    "workspace/docs/.github/guide.md": "# 안내"
  });
  try {
    const listed = await listFolder(v.ctx, "workspace/docs");
    assert.deepEqual(listed.entries.map((entry) => entry.name), ["a.md"]);
    assert.deepEqual((await folderFiles(v.ctx, folder("workspace/docs"), 100)).map((file) => file.path), ["a.md"]);
    assert.deepEqual((await folderFiles(v.ctx, folder("workspace/docs"), 100, undefined, { truncate: true })).map((file) => file.path), ["a.md"], "미리보기(truncate)도 같다");
    assert.deepEqual((await folderFiles(v.ctx, folder("workspace/docs", [".github/**"]), 100)).map((file) => file.path), [".github/guide.md"]);
  } finally {
    await v.done();
  }
});
