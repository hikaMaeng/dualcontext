// 순수 조각 시험: 요청 정책 · 오류 분류 · 가림 · 파일 고르기 · 응답 파싱.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyResponse, redact } from "./errors/index.js";
import { detectSplits, globToRegExp, isDataFile, selectSplitFiles } from "./files/select.js";
import { nextLink, resolveRedirect, retryDelay, shouldAuthorize } from "./http/policy.js";
import { isRepoId, licenseOf, toCardConfigs, toVerifyResult } from "./hub/parse.js";
import { convertedPath, featureType } from "./viewer/parse.js";

const origins = ["https://huggingface.co", "https://datasets-server.huggingface.co"];

describe("요청 정책", () => {
  it("토큰은 정확히 같은 origin 에만", () => {
    assert.equal(shouldAuthorize(new URL("https://huggingface.co/api/x"), origins), true);
    assert.equal(shouldAuthorize(new URL("https://datasets-server.huggingface.co/rows"), origins), true);
    for (const url of ["https://cdn-lfs.hf.co/x", "https://us.aws.cdn.hf.co/x", "http://huggingface.co/x", "https://huggingface.co:8443/x", "https://huggingface.co.evil.com/x", "https://evil.com/huggingface.co"]) {
      assert.equal(shouldAuthorize(new URL(url), origins), false, url);
    }
  });

  it("리다이렉트 주소 풀이", () => {
    assert.equal(resolveRedirect(new URL("https://huggingface.co/a/b"), "/api/c")?.href, "https://huggingface.co/api/c");
    assert.equal(resolveRedirect(new URL("https://huggingface.co/a"), "https://cdn.hf.co/x")?.origin, "https://cdn.hf.co");
    assert.equal(resolveRedirect(new URL("https://huggingface.co/a"), "file:///etc/passwd"), null);
    assert.equal(resolveRedirect(new URL("https://huggingface.co/a"), null), null);
  });

  it("재시도 대기: Retry-After(초 · 날짜) → RateLimit t= → 지수, 상한", () => {
    const none = { retryAfter: null, rateLimit: null };
    assert.equal(retryDelay({ retryAfter: "3", rateLimit: null }, 0, 500, 30_000), 3000);
    assert.equal(retryDelay({ retryAfter: new Date(10_000).toUTCString(), rateLimit: null }, 0, 500, 30_000, 5_000), 5000);
    assert.equal(retryDelay({ retryAfter: null, rateLimit: '"api";r=0;t=12' }, 0, 500, 30_000), 12_000);
    assert.equal(retryDelay(none, 0, 500, 30_000), 500);
    assert.equal(retryDelay(none, 3, 500, 30_000), 4000);
    assert.equal(retryDelay({ retryAfter: "3600", rateLimit: null }, 0, 500, 30_000), 30_000);
  });

  it("Link rel=next", () => {
    assert.equal(nextLink('<https://huggingface.co/api/x?cursor=a>; rel="next"'), "https://huggingface.co/api/x?cursor=a");
    assert.equal(nextLink('<https://x/prev>; rel="prev"'), null);
    assert.equal(nextLink(null), null);
  });
});

describe("오류 분류와 가림", () => {
  const classify = (status: number, errorCode: string | null, hasToken: boolean, service: "hub" | "viewer" = "hub", message = "m") => classifyResponse({ status, errorCode, message, service, hasToken }).code;
  it("Hub 응답", () => {
    assert.equal(classify(401, null, false), "auth-required");
    assert.equal(classify(401, null, true), "invalid-token");
    assert.equal(classify(404, "RepoNotFound", true), "not-found");
    assert.equal(classify(404, "EntryNotFound", false), "entry-not-found");
    assert.equal(classify(404, "RevisionNotFound", false), "revision-not-found");
    assert.equal(classify(401, "GatedRepo", false), "gated");
    assert.equal(classify(403, null, true), "forbidden");
    assert.equal(classify(429, null, true), "rate-limited");
    assert.equal(classify(503, null, true), "upstream");
    assert.equal(classify(422, "InvalidParameter", false, "viewer"), "bad-request");
    assert.equal(classify(401, "ExternalUnauthenticatedError", false, "viewer"), "viewer-unavailable");
  });
  it("gated access: 토큰 + 승인 대기 문구면 pending", () => {
    assert.equal(classifyResponse({ status: 403, errorCode: "GatedRepo", message: "Your request to access dataset x is awaiting a review", service: "hub", hasToken: true }).access, "pending");
    assert.equal(classifyResponse({ status: 401, errorCode: "GatedRepo", message: "restricted", service: "hub", hasToken: false }).access, "none");
  });
  it("redact 는 토큰 모양 · Bearer · 주어진 비밀을 지운다", () => {
    assert.equal(redact("x hf_abcdefgh12345678 y"), "x [redacted] y");
    assert.equal(redact("Authorization: Bearer abc.def"), "Authorization: Bearer [redacted]");
    assert.equal(redact("secret=s3cr3t-value", "s3cr3t-value"), "secret=[redacted]");
    assert.equal(classifyResponse({ status: 500, errorCode: null, message: "echo hf_abcdefgh12345678", service: "hub", hasToken: true }).message, "echo [redacted]");
  });
});

describe("원본 파일 고르기", () => {
  const files = ["README.md", ".gitattributes", "data/train-00000.jsonl", "data/train-00001.jsonl", "data/validation.jsonl", "data/test.csv", "notes/readme.md", "img.png"].map((path) => ({ path, size: 1 }));
  it("데이터 파일 판별", () => {
    assert.deepEqual(files.filter((file) => isDataFile(file.path)).map((file) => file.path), ["data/train-00000.jsonl", "data/train-00001.jsonl", "data/validation.jsonl", "data/test.csv", "notes/readme.md"]);
  });
  it("분할 이름 규칙(별칭 포함)과 카드 없는 train 전체", () => {
    assert.deepEqual(selectSplitFiles(files, { config: "default", split: "train", cardConfigs: [] }).map((file) => file.path), ["data/train-00000.jsonl", "data/train-00001.jsonl"]);
    assert.deepEqual(selectSplitFiles([{ path: "dev.jsonl", size: 1 }], { config: "default", split: "validation", cardConfigs: [] }).map((file) => file.path), ["dev.jsonl"]);
    assert.deepEqual(selectSplitFiles([{ path: "a.jsonl", size: 1 }, { path: "b.md", size: 1 }], { config: "default", split: "train", cardConfigs: [] }).length, 2);
    assert.deepEqual(selectSplitFiles([{ path: "a.jsonl", size: 1 }], { config: "default", split: "test", cardConfigs: [] }), []);
    assert.deepEqual(detectSplits(files.map((file) => file.path)), ["train", "validation", "test"]);
  });
  it("카드 data_files glob", () => {
    assert.equal(globToRegExp("data/**/train-*").test("data/x/y/train-1.jsonl"), true);
    assert.equal(globToRegExp("data/**/train-*").test("data/train-1.jsonl"), true);
    assert.equal(globToRegExp("data/**/train-*").test("data/xtrain-1.jsonl"), false);
    assert.equal(globToRegExp("plain_text/train-*").test("plain_text/sub/train-1"), false);
    const cardConfigs = toCardConfigs({ configs: [{ config_name: "ko", data_files: [{ split: "train", path: "ko/train-*" }] }, { config_name: "flat", data_files: "all.csv" }] });
    assert.deepEqual(cardConfigs, [{ name: "ko", dataFiles: [{ split: "train", patterns: ["ko/train-*"] }] }, { name: "flat", dataFiles: [{ split: "train", patterns: ["all.csv"] }] }]);
    assert.deepEqual(selectSplitFiles([{ path: "ko/train-1.jsonl", size: 1 }, { path: "en/train-1.jsonl", size: 1 }], { config: "ko", split: "train", cardConfigs }).map((file) => file.path), ["ko/train-1.jsonl"]);
  });
});

describe("응답 파싱", () => {
  it("저장소 id 검사(경로 이탈 차단)", () => {
    for (const ok of ["stanfordnlp/imdb", "imdb", "a-b/c.d_e"]) assert.equal(isRepoId(ok), true, ok);
    for (const bad of ["../x", "a/../b", "a/b/c", "/a", "a/", "a b/c", "a/..", "a?b/c"]) assert.equal(isRepoId(bad), false, bad);
  });
  it("라이선스: cardData(문자열 · 배열) → tags", () => {
    assert.equal(licenseOf({ cardData: { license: ["other"] } }), "other");
    assert.equal(licenseOf({ cardData: { license: "mit" } }), "mit");
    assert.equal(licenseOf({ tags: ["language:en", "license:apache-2.0"] }), "apache-2.0");
    assert.equal(licenseOf({}), null);
  });
  it("whoami-v2", () => {
    assert.deepEqual(toVerifyResult({ name: "u", orgs: [{ name: "o" }], auth: { accessToken: { role: "fineGrained" } } }), { ok: true, name: "u", role: "fineGrained", orgs: ["o"] });
  });
  it("특성 타입 · 변환본 경로", () => {
    assert.equal(featureType({ dtype: "int64", _type: "Value" }), "int64");
    assert.equal(featureType({ _type: "Image" }), "Image");
    assert.equal(featureType([{ dtype: "string" }]), "list");
    assert.equal(convertedPath("https://huggingface.co/datasets/a/b/resolve/refs%2Fconvert%2Fparquet/plain%20text/train/0000.parquet"), "plain text/train/0000.parquet");
    assert.equal(convertedPath("https://huggingface.co/datasets/a/b/resolve/main/x.parquet"), null);
  });
});
