// 폴더 탐색 속도 계약(결함: 항목마다 stat 해 9p bind 에서 매우 느렸다) · 미리보기 조기 종료 · 빌드 한 번 탐색(revision 목록 재사용).
import assert from "node:assert/strict";
import fsPromises, { mkdir, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test, { mock } from "node:test";
import type { DatasetSource, FolderSource } from "dualcontext_domain/common";
import { datasetLimitDefaults } from "dualcontext_domain/common";
import { buildPreview } from "../../../admin/dataset-sources/preview/index.js";
import { SourceError } from "../errors/index.js";
import { countDocuments } from "../read/index.js";
import { resolveRevision } from "../revision/index.js";
import { readAll, tempVolume } from "../testing/index.js";
import { folderFiles, walkFolderFiles } from "./index.js";

const folder = (p: string, include: string[] = [], exclude: string[] = []): FolderSource => ({ kind: "folder", path: p, include, exclude });
const isSourceError = (status: number, code?: string) => (error: unknown) => error instanceof SourceError && error.status === status && (code === undefined || error.code === code);

/** fs/promises 의 stat · lstat · realpath · readdir 호출을 센다(ESM 이름 가져오기에도 반영되게 syncBuiltinESMExports). */
function countFs() {
  const calls = { stat: [] as string[], lstat: [] as string[], realpath: [] as string[], readdir: [] as string[] };
  const mocks = (["stat", "lstat", "realpath", "readdir"] as const).map((name) => {
    const original = fsPromises[name] as (...args: unknown[]) => unknown;
    return mock.method(fsPromises, name, (...args: unknown[]) => {
      calls[name].push(String(args[0]));
      return original(...args);
    });
  });
  syncBuiltinESMExports();
  return {
    calls,
    restore: () => {
      for (const m of mocks) m.mock.restore();
      syncBuiltinESMExports();
    }
  };
}

async function writeTree(root: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
}

test("탐색: 링크가 아닌 항목은 stat 하지 않고, 크기를 재는 stat 은 포함 · 제외를 통과한 파일에만 한다", async () => {
  const v = await tempVolume();
  try {
    const files: Record<string, string> = {};
    // 일치하지 않는 파일 40개(폴더 4개에 나눠) + 제외 폴더 + 일치 파일 3개.
    for (let d = 0; d < 4; d += 1) for (let i = 0; i < 10; i += 1) files[`w/docs/d${d}/f${i}.txt`] = "x";
    files["w/docs/node_modules/m.md"] = "# 제외";
    files["w/docs/a.md"] = "# a";
    files["w/docs/d1/b.md"] = "# b";
    files["w/docs/d3/c.md"] = "# c";
    await writeTree(v.dataDir, files);
    const fs = countFs();
    let listed;
    try {
      listed = await folderFiles(v.ctx, folder("w/docs", ["**/*.md"], ["node_modules/**"]), 100);
    } finally {
      fs.restore();
    }
    assert.deepEqual(
      listed.map((f) => [f.path, f.size]),
      [
        ["a.md", 3],
        ["d1/b.md", 3],
        ["d3/c.md", 3]
      ]
    );
    // stat: 출처 폴더 확인 1 + 일치 파일 3. lstat 은 종류를 모르는 항목에만(일반 파일 시스템은 0).
    assert.equal(fs.calls.stat.length, 4, fs.calls.stat.join("\n"));
    assert.equal(fs.calls.lstat.length, 0);
    // readdir: 출처 + d0~d3(제외 폴더는 들어가지 않는다).
    assert.equal(fs.calls.readdir.length, 5);
  } finally {
    await v.done();
  }
});

test("탐색은 소비자가 멈추면 함께 멈춘다(뒤쪽 폴더를 읽지 않는다)", async () => {
  const v = await tempVolume();
  try {
    await writeTree(v.dataDir, { "w/d/a/1.md": "1", "w/d/a/2.md": "2", "w/d/b/3.md": "3", "w/d/c/4.md": "4" });
    const fs = countFs();
    const seen: string[] = [];
    try {
      for await (const file of walkFolderFiles(v.ctx, folder("w/d"), 100)) {
        seen.push(file.path);
        if (seen.length === 2) break;
      }
    } finally {
      fs.restore();
    }
    assert.deepEqual(seen, ["a/1.md", "a/2.md"]);
    assert.equal(fs.calls.readdir.some((p) => p.endsWith(`${path.sep}b`) || p.endsWith(`${path.sep}c`)), false, fs.calls.readdir.join("\n"));
  } finally {
    await v.done();
  }
});

test("미리보기: 표본이 차면 폴더 탐색을 멈추고 전체 수 · 예상 청크는 모름(null), 표본 안에 다 들어오는 폴더는 전체 수 · 청크 수를 낸다", async () => {
  const v = await tempVolume();
  try {
    const many: Record<string, string> = {};
    for (let i = 0; i < 30; i += 1) many[`w/big/${String(i).padStart(2, "0")}/doc.md`] = `# 문서 ${i}\n\n본문 ${i}`;
    await writeTree(v.dataDir, { ...many, "w/small/a.md": "# A\n\n가", "w/small/b.md": "# B\n\n나" });
    const chunking = { method: "markdown", maxTokens: 128, overlapTokens: 0, minTokens: 0, headingPrefix: true, stripFrontMatter: true, tokenizer: { kind: "builtin" } } as const;

    const fs = countFs();
    let big;
    try {
      big = await buildPreview(v.ctx, { source: folder("w/big"), chunking, limit: 5 });
    } finally {
      fs.restore();
    }
    assert.equal(big.documents.length, 5);
    assert.equal(big.totalFiles, null);
    assert.equal(big.estimatedChunks, null);
    assert.ok(big.warnings.some((w) => w.code === "truncated-preview"));
    // 표본 5개 + 더 있는지 보려고 연 6번째까지만 내려갔다(30개 폴더 중). 다시 훑는 두 번째 탐색도 없다.
    const subdirs = fs.calls.readdir.filter((p) => /[\\/]big[\\/]\d\d$/.test(p));
    assert.equal(subdirs.length, 6, subdirs.join("\n"));

    const small = await buildPreview(v.ctx, { source: folder("w/small"), chunking, limit: 5 });
    assert.equal(small.totalFiles, 2);
    assert.equal(small.warnings.some((w) => w.code === "truncated-preview"), false);
    assert.equal(small.estimatedChunks, 2);
  } finally {
    await v.done();
  }
});

test("빌드: 폴더 탐색은 revision 고정 때 한 번, 예상 수 · 문서 읽기 · 재개는 revision 목록을 쓴다(그 뒤 생긴 파일은 읽지 않는다)", async () => {
  const v = await tempVolume();
  try {
    await writeTree(v.dataDir, { "w/d/a.md": "# A", "w/d/s/b.md": "# B", "w/d/s/c.md": "# C" });
    const source: DatasetSource = folder("w/d", ["**/*.md"]);
    const revision = await resolveRevision(v.ctx, source);
    const fs = countFs();
    let expected;
    let all;
    let resumed;
    try {
      expected = await countDocuments(v.ctx, source, undefined, datasetLimitDefaults, revision);
      // 고정 뒤에 생긴 파일: 탐색하지 않으므로 보이지 않는다.
      await writeFile(path.join(v.dataDir, "w", "d", "s", "new.md"), "# 새");
      all = (await readAll(v.ctx, source, { revision })).docs.map((d) => d.docId);
      resumed = (await readAll(v.ctx, source, { revision, afterDocId: "s/b.md" })).docs.map((d) => d.docId);
    } finally {
      fs.restore();
    }
    assert.equal(expected, 3);
    assert.deepEqual(all, ["a.md", "s/b.md", "s/c.md"]);
    assert.deepEqual(resumed, ["s/c.md"]);
    // 출처 폴더 아래로 readdir 이 한 번도 없었다(탐색 없음).
    assert.deepEqual(
      fs.calls.readdir.filter((p) => p.includes(`${path.sep}d`)),
      []
    );
  } finally {
    await v.done();
  }
});

test("빌드 revision 목록: 파일이 없어지거나 크기가 바뀌거나 볼륨 밖 링크로 바뀌면 열 때 source-changed(409)", async () => {
  const v = await tempVolume();
  try {
    await writeTree(v.dataDir, { "w/d/a.md": "# A", "w/d/b.md": "# B", "w/d/c.md": "# C" });
    const source: DatasetSource = folder("w/d");
    const revision = await resolveRevision(v.ctx, source);
    await unlink(path.join(v.dataDir, "w", "d", "b.md"));
    await assert.rejects(readAll(v.ctx, source, { revision }), isSourceError(409, "source-changed"));
    await writeFile(path.join(v.dataDir, "w", "d", "b.md"), "# B 더 길게");
    await assert.rejects(readAll(v.ctx, source, { revision }), isSourceError(409, "source-changed"));
    await writeFile(path.join(v.dataDir, "w", "d", "b.md"), "# X");
    // 같은 크기 · 다른 내용은 sha256 으로 막는다.
    await assert.rejects(readAll(v.ctx, source, { revision }), isSourceError(409, "source-changed"));
    await writeFile(path.join(v.dataDir, "w", "d", "b.md"), "# B");
    assert.deepEqual((await readAll(v.ctx, source, { revision })).docs.map((d) => d.docId), ["a.md", "b.md", "c.md"]);
    // 폴더 자체를 볼륨 밖 링크로 바꾸면 출처 경로 검사에서 막힌다.
    const outside = path.join(path.dirname(v.dataDir), `outside-${path.basename(v.dataDir)}`);
    await writeTree(outside, { "a.md": "# A", "b.md": "# B", "c.md": "# C" });
    try {
      await rm(path.join(v.dataDir, "w", "d"), { recursive: true, force: true });
      await symlink(outside, path.join(v.dataDir, "w", "d"), process.platform === "win32" ? "junction" : "dir");
      await assert.rejects(readAll(v.ctx, source, { revision }), isSourceError(400, "outside-volume"));
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  } finally {
    await v.done();
  }
});
