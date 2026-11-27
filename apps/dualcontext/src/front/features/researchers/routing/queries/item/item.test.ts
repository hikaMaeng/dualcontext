/// <reference types="node" />
// 접근 이름 계약(결함: 목록 항목 입력란도 「질의」라 새 질의 입력란과 getByLabel 이 겹쳤다). 서버 렌더 마크업에서 이름을 읽는다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Texts } from "../../../../../i18n";
import { RSC as CARD } from "../../resource";
import { RSC } from "../resource";
import { QueryRow } from "./index";

const ko: Partial<Record<string, string>> = {
  [RSC.RESEARCHERS_ROUTING_QUERIES_TEXT_LABEL]: "질의",
  [RSC.RESEARCHERS_ROUTING_QUERIES_NEW_TEXT_LABEL]: "새 질의",
  [CARD.RESEARCHERS_ROUTING_EXPECT_LABEL]: "기대",
  [CARD.RESEARCHERS_ROUTING_PURPOSE_LABEL]: "목적"
};
const t = new Proxy({}, { get: (_target, key: string) => ko[key] ?? key }) as Texts;

const row = (index: number) =>
  renderToStaticMarkup(
    createElement(QueryRow, {
      item: { id: index + 1, common: false, researcherId: 1, text: `질문 ${index}`, kind: "manual", purpose: "tune", expect: "select", expectedOthers: [], source: {} },
      index,
      names: new Map(),
      onUpdate: () => undefined,
      onRemove: () => undefined,
      t
    })
  );

test("점검 질의 목록 항목: 글 · 기대 · 목적의 접근 이름에 순번이 붙어 새 질의 입력(「새 질의」 · 「기대」 · 「목적」)과 다른 줄과 겹치지 않는다", () => {
  const first = row(0);
  const second = row(1);
  assert.match(first, /<label class="sr-only" for="routing-query-0-text">질의 1<\/label>/);
  assert.match(second, /<label class="sr-only" for="routing-query-1-text">질의 2<\/label>/);
  assert.match(first, /aria-label="기대 1"/);
  assert.match(first, /aria-label="목적 1"/);
  assert.match(second, /aria-label="기대 2"/);
  for (const name of ["새 질의", "기대", "목적"]) {
    assert.doesNotMatch(first, new RegExp(`aria-label="${name}"`), name);
    assert.doesNotMatch(first, new RegExp(`>${name}</label>`), name);
  }
});
