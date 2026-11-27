import assert from "node:assert/strict";
import test from "node:test";
import { lintShortDescriptionChars } from "dualcontext_domain/common";
import { requiresName, textWarnings } from "./rules.js";

const codes = (warnings: ReturnType<typeof textWarnings>) => warnings.map((warning) => warning.code);

test("빈 설명 · 짧은 설명(기준 = 적재 스크립트와 같은 40자)", () => {
  assert.deepEqual(codes(textWarnings({ name: "법률", description: "  ", keywords: [] }, [])), ["empty-description"]);
  const short = textWarnings({ name: "법률", description: "판례 검색", keywords: [] }, []);
  assert.deepEqual(short, [{ code: "short-description", value: 5, threshold: lintShortDescriptionChars }]);
  assert.equal(lintShortDescriptionChars, 40);
  assert.deepEqual(textWarnings({ name: "법률", description: "가".repeat(40), keywords: [] }, []), []);
});

test("만능 표현과 키워드에만 있는 용어(LLM 은 키워드를 보지 않는다)", () => {
  const description = "내부 자료에 없는 일반 사실을 웹에서 찾아 무엇이든 답한다. 시점 민감 정보가 필요한 질문에 쓴다.";
  const warnings = textWarnings({ name: "웹 검색", description, keywords: ["웹", "뉴스", "환율"] }, []);
  assert.deepEqual(warnings.find((warning) => warning.code === "catch-all")?.terms, ["무엇이든", "일반 사실"]);
  assert.deepEqual(warnings.find((warning) => warning.code === "keyword-only-term")?.terms, ["뉴스", "환율"]);
});

test("그룹 라우터가 이름을 직접 말할 때만 고르면, 설명 · 키워드에 이름이 없을 때 경고", () => {
  const prompt = "질의가 조사원의 이름을 직접 언급할 때만 고른다. 아니면 [] 를 답한다.";
  assert.equal(requiresName(prompt), true);
  assert.equal(requiresName("질의에 맞는 조사원을 고른다"), false);
  const description = "이 저장소의 서버 코드와 문서를 찾는다. 배포 스크립트와 설정 파일도 포함한다.";
  assert.deepEqual(textWarnings({ name: "dualcontext", description, keywords: [] }, [prompt]).find((warning) => warning.code === "missing-router-name")?.terms, ["dualcontext"]);
  assert.equal(codes(textWarnings({ name: "dualcontext", description, keywords: ["dualcontext"] }, [prompt])).includes("missing-router-name"), false);
  assert.equal(codes(textWarnings({ name: "dualcontext", description, keywords: [] }, ["질의에 맞는 조사원"])).includes("missing-router-name"), false);
});
