import assert from "node:assert/strict";
import test from "node:test";
import type { Researcher, ResearcherDraft } from "dualcontext_domain/common";
import type { Deps } from "../../../augment/index.js";
import { compareNeighbors, routingText } from "./index.js";

const researcher = (id: number, name: string, description: string, keywords: string[], groupId = 1, enabled = true): Researcher => ({
  id, name, description, keywords, enabled, type: "folder", config: {}, procedureIds: [], defaultProcedureId: null, groupId, router: null
});

const draft: ResearcherDraft = { id: null, name: "보안 공지", description: "OpenSSL 취약점과 패치 공지", keywords: ["CVE"], type: "folder", config: {}, groupId: 1, enabled: true, router: null };

/** 글에 「취약점」이 있으면 [1,0], 「패치」만 있으면 [0.8,0.6], 아니면 [0,1]. */
const vectorOf = (text: string) => (text.includes("취약점") ? [1, 0] : text.includes("패치") ? [0.8, 0.6] : [0, 1]);

test("이웃 대조: 같은 그룹의 켜진 조사원만 유사도순, 겹치는 · 이웃만의 · 초안만의 용어를 나누고 DB 에 쓰지 않는다", async () => {
  const saved = [
    researcher(1, "릴리스 노트", "제품 패치 배포 기록", ["릴리스"]),
    researcher(2, "날씨", "기상 관측", []),
    researcher(3, "다른 그룹", "취약점 분석", [], 2),
    researcher(4, "꺼진 조사원", "취약점 공지", [], 1, false)
  ];
  const texts: string[][] = [];
  const result = await compareNeighbors({ pool: { query: async () => assert.fail("DB 를 읽지 않는다(목록은 포트로)") } } as unknown as Deps, draft, 5, {
    researchers: async () => saved,
    withDraft: (list, given) => [...list, { ...researcher(-1, given.name, given.description, given.keywords) }],
    vectors: async (list, textOf) => {
      texts.push(list.map(textOf));
      return list.map((entry) => vectorOf(textOf(entry)));
    }
  });
  assert.deepEqual(result.neighbors.map((entry) => entry.name), ["릴리스 노트", "날씨"], "다른 그룹 · 꺼진 조사원 제외, 유사도 내림차순");
  assert.equal(result.neighbors[0]?.similarity, 0.8);
  assert.deepEqual(result.neighbors[0]?.shared, ["패치"]);
  assert.ok(result.neighbors[0]?.onlyNeighbor.includes("릴리스"));
  assert.ok(result.unique.includes("CVE") && result.unique.includes("OpenSSL"));
  assert.equal(texts[0]?.[0], routingText(researcher(-1, draft.name, draft.description, draft.keywords)), "라우팅과 같은 글(이름 + 설명 + 키워드)로 임베딩한다");
});

test("이웃 대조: 같은 그룹에 다른 조사원이 없으면 임베딩을 부르지 않는다", async () => {
  const result = await compareNeighbors({} as Deps, draft, 5, {
    researchers: async () => [],
    withDraft: (list, given) => [...list, researcher(-1, given.name, given.description, given.keywords)],
    vectors: async () => assert.fail("부르지 않는다")
  });
  assert.deepEqual(result.neighbors, []);
});
