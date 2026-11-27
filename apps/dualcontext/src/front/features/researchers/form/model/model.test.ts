/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Researcher } from "dualcontext_domain/common";
import { toBody, toDraft, toForm } from "./index";

const base: Researcher = { id: 7, name: "법령", description: "법령 용어", keywords: ["법"], enabled: true, type: "pgvector", config: {}, procedureIds: [], defaultProcedureId: null, groupId: 1, router: null };

test("옛 테이블 조사원: 화면에 입력란이 없는 값(snippetChars · minScore · idColumn · identifierSearch)도 저장 때 보존한다", () => {
  const config = { table: "ds_legal_terms", vectorColumn: "embedding", textColumn: "body", titleColumn: "title", reducedColumn: "embedding_mrl", reducedDim: 256, snippetChars: 2000, minScore: 0.6, idColumn: "source_id", identifierSearch: false, topK: 4 };
  assert.deepEqual(toBody(toForm({ ...base, config })).config, config);
});

test("데이터셋 조사원: datasetId 와 검색 옵션을 그대로 보낸다", () => {
  const config = { datasetId: 3, topK: 5, perDoc: 2, minScore: 0 };
  assert.deepEqual(toBody(toForm({ ...base, config })).config, config);
});

test("라우팅 프로필은 저장 본문과 초안에 같이 실린다", () => {
  const routing = { scope: "법령 조문 해석", examples: ["임대차 갱신 요구권"] };
  const form = toForm({ ...base, config: { datasetId: 3, topK: 3 }, routing });
  assert.deepEqual(toBody(form).routing, routing);
  const draft = toDraft(form);
  assert.equal(draft.id, 7);
  assert.deepEqual(draft.routing, routing);
  assert.deepEqual(draft.config, { datasetId: 3, topK: 3 });
});

test("데이터셋 조사원: 검색 옵션(perDoc · minScore · identifierSearch)을 폼 값으로 읽고 고쳐 저장한다", () => {
  const form = toForm({ ...base, config: { datasetId: 3, topK: 4, perDoc: 3, minScore: 0.5, identifierSearch: true } });
  assert.deepEqual(form.dsSearch, { perDoc: "3", minScore: "0.5", identifierSearch: "on" });
  assert.deepEqual(form.pgExtra, {});
  const edited = { ...form, dsSearch: { perDoc: "", minScore: "0", identifierSearch: "auto" as const } };
  assert.deepEqual(toBody(edited).config, { datasetId: 3, topK: 4, minScore: 0 });
});

test("옛 테이블 조사원을 데이터셋으로 바꾸면 옛 minScore · snippetChars 가 데이터셋 설정에 섞이지 않는다", () => {
  const legacy = { table: "ds_legal_terms", vectorColumn: "embedding", textColumn: "body", snippetChars: 2000, minScore: 0.72, identifierSearch: false, topK: 4 };
  const form = toForm({ ...base, config: legacy });
  assert.deepEqual(form.dsSearch, { perDoc: "", minScore: "", identifierSearch: "auto" });
  assert.deepEqual(toBody({ ...form, datasetId: "9" }).config, { datasetId: 9, topK: 4 });
  // 다시 테이블 방식으로 두면 보존 값이 그대로 돌아간다.
  assert.deepEqual(toBody(form).config, legacy);
});
