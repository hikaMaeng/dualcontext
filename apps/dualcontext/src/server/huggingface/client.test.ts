// 허깅페이스 클라이언트 시험: 모의 Hub · datasets-server · CDN(서로 다른 origin)으로 토큰 부착 범위, 리다이렉트, 재시도,
// 구분된 오류, 미리보기 · 변환본 목록 · 원본 파일 폴백, Range · 스트림, 토큰 비노출을 확인한다. 실제 허깅페이스는 부르지 않는다.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createHfClient, HfError, type HfClient } from "./index.js";
import { captureOutput, memoryPool, startMock, type MockServer, type Recorded, type Reply } from "./testing/index.js";

const GRANTED = "hf_GrantedSecretToken0123456789";
const PENDING = "hf_PendingSecretToken0123456789";
const BAD = "hf_RevokedSecretToken0123456789";

const log: Recorded[] = [];
let hub: MockServer;
let viewer: MockServer;
let cdn: MockServer;
let flaky = 0;
let viewerDown = 0;
const sleeps: number[] = [];

const blob = new Uint8Array(Array.from({ length: 256 }, (_, index) => index));
const bearer = (headers: Record<string, unknown>) => (typeof headers.authorization === "string" ? headers.authorization.replace(/^Bearer /, "") : "");
const err = (status: number, code: string | null, message: string): Reply => ({ status, headers: { ...(code ? { "x-error-code": code } : {}), "x-error-message": message }, body: { error: message } });

const infos: Record<string, object> = {
  "owner/public": { id: "owner/public", sha: "mainsha1", private: false, gated: false, cardData: { license: "mit" }, siblings: [{ rfilename: "README.md" }, { rfilename: "data/train-0.jsonl" }] },
  "owner/raw": { id: "owner/raw", sha: "rawsha1", private: false, gated: false, tags: ["license:apache-2.0"], siblings: [{ rfilename: "README.md" }, { rfilename: "data/train.jsonl" }, { rfilename: "data/test.jsonl" }] },
  "owner/gated": { id: "owner/gated", sha: "gsha1", private: false, gated: "manual", cardData: { license: ["llama3.2"] }, siblings: [{ rfilename: "README.md" }, { rfilename: "data.csv" }] }
};

function hubHandler({ url, headers }: { url: URL; headers: Record<string, unknown> }): Reply | undefined {
  const token = bearer(headers);
  const path = decodeURIComponent(url.pathname);
  if (path === "/api/whoami-v2") {
    if (token === GRANTED) return { status: 200, body: { type: "user", name: "tester", orgs: [{ name: "org1" }], auth: { type: "access_token", accessToken: { displayName: "x", role: "read" } } } };
    return err(401, null, "Invalid credentials in Authorization header");
  }
  if (path === "/api/datasets") return { status: 200, body: [{ id: "owner/public", downloads: 5, likes: 2, gated: false, private: false, lastModified: "2024-01-01T00:00:00.000Z", description: "\n\t a  b ", tags: ["license:mit"] }, { id: "owner/gated", gated: "auto", tags: [] }] };
  if (path === "/api/datasets/owner/flaky") {
    flaky++;
    if (flaky <= 2) return { status: 429, headers: { "retry-after": "1" }, body: { error: "slow down" } };
    return { status: 200, body: { ...infos["owner/public"], id: "owner/flaky" } };
  }
  if (path === "/api/datasets/owner/leaky") return err(500, null, `upstream echoed ${String(headers.authorization)}`);
  if (path === "/api/datasets/owner/private") {
    if (!token) return err(401, null, "Invalid username or password.");
    if (token === GRANTED) return { status: 200, body: { id: "owner/private", sha: "psha1", private: true, gated: false, siblings: [{ rfilename: "train.jsonl" }] } };
    return err(404, "RepoNotFound", "Repository not found");
  }
  if (path === "/datasets/owner/private/resolve/psha1/train.jsonl") return token === GRANTED ? { status: 302, headers: { location: `${cdn.url}/blob/private` } } : err(404, "RepoNotFound", "Repository not found");
  const revision = path.match(/^\/api\/datasets\/(owner\/[a-z]+)\/revision\/(.+)$/);
  if (revision) {
    const [, repo, rev] = revision;
    if (repo === "owner/public" && rev === "refs/convert/parquet") return { status: 200, body: { ...infos[repo], sha: "convsha1" } };
    if (repo === "owner/public" && (rev === "convsha1" || rev === "mainsha1")) return { status: 200, body: { ...infos[repo], sha: rev } };
    if (repo === "owner/raw" && rev === "rawsha1") return { status: 200, body: infos[repo] };
    // 분할 목록 revision 고정 시험: 옛 원본 commit(train 만) · 변환본 모양 commit.
    if (repo === "owner/raw" && rev === "rawold") return { status: 200, body: { ...infos[repo], sha: "rawold", siblings: [{ rfilename: "README.md" }, { rfilename: "data/train.jsonl" }] } };
    if (repo === "owner/public" && rev === "convpin") return { status: 200, body: { ...infos[repo], sha: "convpin", siblings: [{ rfilename: "default/train/0000.parquet" }, { rfilename: "default/partial-test/0000.parquet" }] } };
    if (infos[repo]) return err(404, "RevisionNotFound", `Invalid rev id: ${rev}`);
  }
  const info = path.match(/^\/api\/datasets\/(owner\/[a-z]+)$/);
  if (info) {
    if (infos[info[1]]) return { status: 200, body: infos[info[1]] };
    return token ? err(404, "RepoNotFound", "Repository not found") : err(401, null, "Invalid username or password.");
  }
  if (path === "/api/datasets/owner/public/tree/convsha1/default/train") return { status: 200, body: [{ type: "file", path: "default/train/0000.parquet", size: 256, lfs: { size: 256 } }] };
  if (path.startsWith("/api/datasets/owner/public/tree/convsha1/")) return err(404, "EntryNotFound", "does not exist");
  if (path === "/api/datasets/owner/gated/tree/gsha1") return { status: 200, body: [{ type: "file", path: "README.md", size: 9 }, { type: "file", path: "data.csv", size: 9 }] };
  if (path.startsWith("/api/datasets/owner/raw/tree/rawsha1/"))return err(404, "EntryNotFound", "does not exist");
  if (path === "/api/datasets/owner/raw/tree/rawsha1") {
    // 페이지 넘김: 첫 페이지는 Link rel="next"
    if (url.searchParams.get("cursor") === "2") return { status: 200, body: [{ type: "file", path: "data/test.jsonl", size: 20 }] };
    return { status: 200, headers: { link: `<${hub.url}/api/datasets/owner/raw/tree/rawsha1?recursive=true&cursor=2>; rel="next"` }, body: [{ type: "directory", path: "data", size: 0 }, { type: "file", path: "README.md", size: 9 }, { type: "file", path: "data/train.jsonl", size: 10 }] };
  }
  if (path === "/datasets/owner/public/resolve/convsha1/default/train/0000.parquet") return { status: 302, headers: { location: `${cdn.url}/blob/parquet?sig=1` } };
  if (path === "/datasets/owner/raw/resolve/rawsha1/data/train.jsonl") return { status: 302, headers: { location: `${cdn.url}/blob/jsonl` } };
  if (path === "/datasets/owner/gated/resolve/gsha1/data.csv") {
    if (!token) return err(401, "GatedRepo", "Access to dataset owner/gated is restricted. You must have access to it and be authenticated to access it. Please log in.");
    if (token === PENDING) return err(403, "GatedRepo", "Your request to access dataset owner/gated is awaiting a review from the repo authors.");
    return { status: 302, headers: { location: `${cdn.url}/blob/gated` } };
  }
  // 같은 호스트 안의 상대 리다이렉트(Hub 의 resolve-cache 와 같은 모양)
  if (path === "/org/model/resolve/main/tokenizer.json") return { status: 307, headers: { location: "/api/resolve-cache/models/org/model/msha/tokenizer.json" } };
  if (path === "/api/resolve-cache/models/org/model/msha/tokenizer.json") return { status: 200, body: { model: { type: "BPE" }, sawToken: token === GRANTED } };
  if (path === "/org/model/resolve/main/missing.json") return err(404, "EntryNotFound", "Entry not found");
  if (path === "/gated/model/resolve/main/tokenizer.json") return err(401, "GatedRepo", "Access to model gated/model is restricted.");
  return undefined;
}

function viewerHandler({ url, headers }: { url: URL; headers: Record<string, unknown> }): Reply | undefined {
  const dataset = url.searchParams.get("dataset");
  if (viewerDown > 0) {
    viewerDown--;
    return { status: 503, body: { error: "unavailable" } };
  }
  if (dataset === "owner/public") {
    if (url.pathname === "/splits") return { status: 200, body: { splits: [{ dataset, config: "default", split: "train" }, { dataset, config: "default", split: "test" }], pending: [], failed: [] } };
    if (url.pathname === "/size") return { status: 200, body: { size: { splits: [{ dataset, config: "default", split: "train", num_rows: 3 }, { dataset, config: "default", split: "test", num_rows: 1 }] }, partial: false } };
    if (url.pathname === "/parquet") return { status: 200, body: { parquet_files: [{ dataset, config: "default", split: "train", url: `https://huggingface.co/datasets/owner/public/resolve/refs%2Fconvert%2Fparquet/default/train/0000.parquet`, filename: "0000.parquet", size: 256 }, { dataset, config: "default", split: "test", url: `https://huggingface.co/datasets/owner/public/resolve/refs%2Fconvert%2Fparquet/default/test/0000.parquet`, filename: "0000.parquet", size: 10 }], partial: false } };
    if (url.pathname === "/rows") {
      if (url.searchParams.get("split") !== "train") return err(404, "ResponseNotFound", "Not found.");
      return { status: 200, body: { features: [{ feature_idx: 0, name: "text", type: { dtype: "string", _type: "Value" } }, { feature_idx: 1, name: "label", type: { names: ["neg", "pos"], _type: "ClassLabel" } }], rows: [{ row_idx: 0, row: { text: "a", label: 1 }, truncated_cells: [] }], num_rows_total: 3, num_rows_per_page: 100, partial: false } };
    }
  }
  if (dataset === "owner/gated") {
    if (bearer(headers) !== GRANTED) return err(401, "ExternalUnauthenticatedError", "The dataset does not exist, or is not accessible without authentication (private or gated).");
    if (url.pathname === "/splits") return { status: 200, body: { splits: [{ dataset, config: "default", split: "train" }], pending: [], failed: [] } };
    return { status: 200, body: { size: { splits: [] }, parquet_files: [] } };
  }
  if (dataset === "owner/raw") return err(501, "DatasetWithTooManyConfigsError", "not supported");
  return err(401, "ExternalUnauthenticatedError", "The dataset does not exist, or is not accessible without authentication (private or gated).");
}

function cdnHandler({ url, headers }: { url: URL; headers: Record<string, unknown> }): Reply | undefined {
  if (!url.pathname.startsWith("/blob/")) return undefined;
  if (url.pathname === "/blob/jsonl") return { status: 200, body: '{"a":1}\n{"a":2}\n' };
  const range = typeof headers.range === "string" ? headers.range.match(/^bytes=(\d+)-(\d+)$/) : null;
  if (url.pathname === "/blob/norange" || !range) return { status: 200, headers: { "content-type": "application/octet-stream" }, body: blob };
  const [start, end] = [Number(range[1]), Number(range[2])];
  return { status: 206, headers: { "content-range": `bytes ${start}-${end}/${blob.length}` }, body: blob.subarray(start, end + 1) };
}

const client = (token: string, options: Parameters<typeof createHfClient>[1] = {}): HfClient =>
  createHfClient(memoryPool(token), { hubUrl: hub.url, viewerUrl: viewer.url, retries: 2, sleep: async (ms) => void sleeps.push(ms), ...options });

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof HfError, `HfError expected, got ${String(error)}`);
    return { code: error.code, access: error.access, message: error.message };
  }
  assert.fail("expected rejection");
};

before(async () => {
  hub = await startMock("hub", hubHandler as never, log);
  viewer = await startMock("viewer", viewerHandler as never, log);
  cdn = await startMock("cdn", cdnHandler as never, log);
});
after(async () => {
  await Promise.all([hub.close(), viewer.close(), cdn.close()]);
});
beforeEach(() => {
  log.length = 0;
  sleeps.length = 0;
  flaky = 0;
  viewerDown = 0;
});

describe("토큰 부착 범위와 리다이렉트", () => {
  it("Hub 에는 붙이고, 다른 origin(CDN)으로 리다이렉트되면 떼며, 같은 origin 상대 리다이렉트에는 유지한다", async () => {
    const hf = client(GRANTED);
    const buffer = await hf.range(`${hub.url}/datasets/owner/public/resolve/convsha1/default/train/0000.parquet`, 0, 4);
    assert.deepEqual([...new Uint8Array(buffer)], [0, 1, 2, 3]);
    const hubHit = log.find((entry) => entry.server === "hub");
    const cdnHit = log.find((entry) => entry.server === "cdn");
    assert.equal(hubHit?.authorization, `Bearer ${GRANTED}`);
    assert.equal(cdnHit?.authorization, null);
    assert.equal(cdnHit?.range, "bytes=0-3", "Range 는 리다이렉트를 넘어 유지");

    log.length = 0;
    const json = (await hf.modelJson("org/model", "tokenizer.json")) as { sawToken: boolean };
    assert.equal(json.sawToken, true, "같은 origin 의 상대 리다이렉트 뒤에도 토큰 유지");
    assert.ok(log.every((entry) => entry.server === "hub" && entry.authorization === `Bearer ${GRANTED}`));
  });

  it("datasets-server 에도 붙이고, 호출자가 넣은 Authorization 은 버린다", async () => {
    const hf = client(GRANTED);
    await hf.preview({ dataset: "owner/public", config: "default", split: "train", offset: 0, length: 5 });
    assert.equal(log.find((entry) => entry.server === "viewer")?.authorization, `Bearer ${GRANTED}`);
    log.length = 0;
    const response = await hf.fetch(`${cdn.url}/blob/x`, { headers: { Authorization: "Bearer injected", range: "bytes=0-0" } });
    await response.arrayBuffer();
    assert.equal(log[0].authorization, null, "CDN 직접 호출에는 어떤 Authorization 도 없다");
  });

  it("토큰이 없으면 아무 곳에도 붙이지 않는다", async () => {
    await client("").search("x", 5);
    assert.equal(log[0].authorization, null);
  });

  it("리다이렉트 횟수 상한을 넘으면 upstream", async () => {
    const hf = client(GRANTED, { maxRedirects: 0 });
    const result = await codeOf(hf.range(`${hub.url}/datasets/owner/public/resolve/convsha1/default/train/0000.parquet`, 0, 4));
    assert.equal(result.code, "upstream");
  });
});

describe("재시도", () => {
  it("429 는 Retry-After 만큼 기다렸다가 다시 시도한다", async () => {
    const result = await client("").splits("owner/flaky");
    assert.equal(result.revision, "mainsha1");
    assert.equal(flaky, 3);
    assert.deepEqual(sleeps.slice(0, 2), [1000, 1000]);
  });

  it("5xx 가 끝까지 계속되면 시도 상한 뒤 upstream", async () => {
    const result = await codeOf(client("", { retries: 2 }).splits("owner/leaky"));
    assert.equal(result.code, "upstream");
    assert.equal(log.filter((entry) => entry.url === "/api/datasets/owner/leaky").length, 3);
    assert.deepEqual(sleeps, [500, 1000], "Retry-After 가 없으면 지수 백오프");
  });

  it("datasets-server 503 은 재시도 뒤 성공한다", async () => {
    viewerDown = 2;
    const preview = await client("").preview({ dataset: "owner/public", config: "default", split: "train", offset: 0, length: 5 });
    assert.equal(preview.rows.length, 1);
  });

  it("연결 거부는 재시도 뒤 upstream(network)", async () => {
    const closed = await startMock("closed", () => undefined, []);
    const url = closed.url;
    await closed.close();
    const result = await codeOf(client("", { retries: 1 }).range(`${url}/x`, 0, 1));
    assert.equal(result.code, "upstream");
    assert.match(result.message, /network/);
    assert.equal(sleeps.length, 1);
  });
});

describe("구분된 오류", () => {
  it("없는 데이터셋: 토큰 없으면 auth-required(비공개와 구분 불가), 토큰 있으면 not-found", async () => {
    assert.equal((await codeOf(client("").splits("owner/nosuch"))).code, "auth-required");
    assert.equal((await codeOf(client(GRANTED).splits("owner/nosuch"))).code, "not-found");
  });

  it("비공개: 토큰 없으면 auth-required, 권한 없는 토큰이면 not-found, 권한 있으면 granted", async () => {
    assert.equal((await codeOf(client("").splits("owner/private"))).code, "auth-required");
    assert.equal((await codeOf(client(BAD).splits("owner/private"))).code, "not-found");
    const splits = await client(GRANTED).splits("owner/private");
    assert.equal(splits.access, "granted");
    assert.equal(splits.revision, "psha1");
  });

  it("gated: 토큰 없으면 access none, 승인 대기면 pending, 승인되면 granted", async () => {
    const none = await client("").splits("owner/gated");
    assert.deepEqual([none.access, none.gated, none.license], ["none", true, "llama3.2"]);
    assert.equal(none.parquet, false);
    assert.deepEqual(none.configs, [{ config: "default", splits: [{ split: "train", rows: null }] }], "datasets-server 실패 → 파일 이름 폴백");
    assert.equal((await client(PENDING).splits("owner/gated")).access, "pending");
    assert.equal((await client(GRANTED).splits("owner/gated")).access, "granted");
  });

  it("gated 미리보기 · 파일 목록은 gated 오류(access 포함)로 실패한다", async () => {
    const preview = await codeOf(client("").preview({ dataset: "owner/gated", config: "default", split: "train", offset: 0, length: 5 }));
    assert.deepEqual([preview.code, preview.access], ["gated", "none"]);
    const files = await codeOf(client(PENDING).datasetFiles({ repo: "owner/gated", config: "default", split: "train" }));
    assert.deepEqual([files.code, files.access], ["gated", "pending"]);
    const granted = await client(GRANTED).datasetFiles({ repo: "owner/gated", config: "default", split: "train" });
    assert.deepEqual(granted.files.map((file) => file.path), ["data.csv"]);
  });

  it("토큰 확인: 없으면 no-token, 철회된 토큰이면 invalid-token, 정상이면 이름 · 권한 · 조직", async () => {
    assert.deepEqual(await client("").whoami(), { ok: false, error: "no-token" });
    assert.deepEqual(await client(BAD).whoami(), { ok: false, error: "invalid-token" });
    assert.deepEqual(await client(GRANTED).whoami(), { ok: true, name: "tester", role: "read", orgs: ["org1"] });
  });

  it("modelJson: 파일 없음은 null, gated 는 오류", async () => {
    assert.equal(await client("").modelJson("org/model", "missing.json"), null);
    assert.equal((await codeOf(client("").modelJson("gated/model", "tokenizer.json"))).code, "gated");
    assert.equal((await codeOf(client("").modelJson("../etc", "x.json"))).code, "bad-request");
  });

  it("없는 분할 미리보기는 viewer-unavailable(저장소는 접근 가능)", async () => {
    assert.equal((await codeOf(client("").preview({ dataset: "owner/public", config: "default", split: "nosuch", offset: 0, length: 5 }))).code, "viewer-unavailable");
  });
});

describe("탐색 · 적재 파일", () => {
  it("검색은 라이선스 · gated · 설명을 정리한다", async () => {
    const { items } = await client("").search("pub", 5);
    assert.deepEqual(items[0], { id: "owner/public", downloads: 5, likes: 2, gated: false, private: false, license: "mit", lastModified: "2024-01-01T00:00:00.000Z", description: "a b" });
    assert.equal(items[1].gated, true);
    assert.match(log[0].url, /search=pub/);
  });

  it("분할 · 행 수 · 변환본 여부", async () => {
    const splits = await client("").splits("owner/public");
    assert.deepEqual(splits, {
      dataset: "owner/public",
      revision: "mainsha1",
      access: "public",
      gated: false,
      license: "mit",
      parquet: true,
      configs: [{ config: "default", splits: [{ split: "train", rows: 3 }, { split: "test", rows: 1 }] }]
    });
  });

  it("미리보기: 열 타입 · 행 · 전체 수", async () => {
    const preview = await client("").preview({ dataset: "owner/public", config: "default", split: "train", offset: 0, length: 500 });
    assert.deepEqual(preview, { columns: [{ name: "text", type: "string" }, { name: "label", type: "ClassLabel" }], rows: [{ text: "a", label: 1 }], offset: 0, total: 3, truncated: false });
    assert.match(log.find((entry) => entry.server === "viewer")?.url ?? "", /length=100/, "length 는 100 으로 자른다");
  });

  it("Parquet 변환본은 refs/convert/parquet 커밋 sha 로 고정되고, 그 revision 을 다시 넘기면 같은 목록이 나온다", async () => {
    const hf = client("");
    const first = await hf.datasetFiles({ repo: "owner/public", config: "default", split: "train" });
    assert.deepEqual(first, {
      revision: "convsha1",
      parquet: true,
      license: "mit",
      gated: false,
      files: [{ path: "default/train/0000.parquet", url: `${hub.url}/datasets/owner/public/resolve/convsha1/default/train/0000.parquet`, size: 256 }]
    });
    const again = await hf.datasetFiles({ repo: "owner/public", config: "default", split: "train", revision: first.revision });
    assert.deepEqual(again, first);
    const bytes = await hf.range(first.files[0].url, 250, 256);
    assert.deepEqual([...new Uint8Array(bytes)], [250, 251, 252, 253, 254, 255]);
  });

  it("변환본이 없으면 원본 파일(main sha 고정, tree 페이지 넘김, 분할 이름 규칙)", async () => {
    const hf = client("");
    const files = await hf.datasetFiles({ repo: "owner/raw", config: "default", split: "train" });
    assert.deepEqual(files, { revision: "rawsha1", parquet: false, license: "apache-2.0", gated: false, files: [{ path: "data/train.jsonl", url: `${hub.url}/datasets/owner/raw/resolve/rawsha1/data/train.jsonl`, size: 10 }] });
    const test = await hf.datasetFiles({ repo: "owner/raw", config: "default", split: "test", revision: "rawsha1" });
    assert.deepEqual(test.files.map((file) => file.path), ["data/test.jsonl"]);
    let text = "";
    for await (const chunk of hf.stream(files.files[0].url)) text += Buffer.from(chunk).toString("utf8");
    assert.equal(text, '{"a":1}\n{"a":2}\n');
    const splits = await hf.splits("owner/raw");
    assert.deepEqual([splits.parquet, splits.configs], [false, [{ config: "default", splits: [{ split: "train", rows: null }, { split: "test", rows: null }] }]]);
  });

  it("분할 목록은 고정 revision 을 따른다: 옛 원본 commit 은 그 파일 기준, 변환본 commit 은 변환본 분할, main 과 같으면 평소와 같다", async () => {
    const hf = client("");
    const old = await hf.splits("owner/raw", "rawold");
    assert.deepEqual([old.revision, old.parquet, old.configs], ["rawold", false, [{ config: "default", splits: [{ split: "train", rows: null }] }]]);
    const converted = await hf.splits("owner/public", "convpin");
    assert.deepEqual([converted.revision, converted.parquet, converted.license, converted.configs], ["convpin", true, "mit", [{ config: "default", splits: [{ split: "train", rows: null }, { split: "test", rows: null }] }]]);
    assert.deepEqual(await hf.splits("owner/public", "mainsha1"), await hf.splits("owner/public"));
    assert.equal((await codeOf(hf.splits("owner/public", "nosuch"))).code, "revision-not-found");
  });

  it("없는 revision 은 revision-not-found", async () => {
    assert.equal((await codeOf(client("").datasetFiles({ repo: "owner/public", config: "default", split: "train", revision: "nosuch" }))).code, "revision-not-found");
  });

  it("Range 를 무시하고 200 을 주는 서버에서도 요청 구간만 돌려준다", async () => {
    const bytes = await client("").range(`${cdn.url}/blob/norange`, 10, 13);
    assert.deepEqual([...new Uint8Array(bytes)], [10, 11, 12]);
  });
});

describe("토큰 비노출", () => {
  it("결과 · 오류 메시지 · 콘솔 출력 어디에도 토큰이 없다(서버가 토큰을 되울려도 가린다)", async () => {
    const output = captureOutput();
    const seen: string[] = [];
    try {
      for (const token of [GRANTED, PENDING, BAD]) {
        const hf = client(token);
        const calls: (() => Promise<unknown>)[] = [
          () => hf.whoami(),
          () => hf.search("x", 3),
          () => hf.splits("owner/public"),
          () => hf.splits("owner/gated"),
          () => hf.splits("owner/private"),
          () => hf.splits("owner/nosuch"),
          () => hf.splits("owner/leaky"),
          () => hf.preview({ dataset: "owner/gated", config: "default", split: "train", offset: 0, length: 1 }),
          () => hf.datasetFiles({ repo: "owner/gated", config: "default", split: "train" }),
          () => hf.datasetFiles({ repo: "owner/public", config: "default", split: "train" }),
          () => hf.modelJson("org/model", "tokenizer.json"),
          () => hf.modelJson("gated/model", "tokenizer.json")
        ];
        for (const call of calls) {
          try {
            seen.push(JSON.stringify(await call()));
          } catch (error) {
            seen.push(String(error), JSON.stringify(error), (error as Error).stack ?? "");
          }
        }
      }
    } finally {
      output.restore();
    }
    const everything = seen.join("\n") + output.text();
    assert.ok(log.some((entry) => entry.url === "/api/datasets/owner/leaky"), "되울림 경로를 실제로 불렀다");
    assert.match(everything, /\[redacted\]/, "되울린 토큰이 가려졌다");
    for (const token of [GRANTED, PENDING, BAD]) assert.ok(!everything.includes(token), `토큰 노출: ${token.slice(0, 6)}…`);
    assert.ok(!everything.includes("SecretToken"));
  });
});
