// 점검 질의 생성(담당 F): 양성 = 표본이 답하는 질문(표본 근거, 베끼지 않은 구어 · 우회 표현), 이웃 = 가까운 조사원이 맡아야 할 질문(expectedOthers).
// 저장하지 않는다(작성자가 고른 뒤 POST /routing-queries). verifyShare 만큼 종류별로 확인용(verify)으로 뗀다.
// 표본: 요청의 profile.samples 가 있으면 그것(근거 = 프로필 표본), 없으면 출처에서 바로 뽑는다(주제 모델 호출 없이).
import type { GenerateQueriesRequest, GenerateQueriesResponse, Researcher, RoutingQueryInput } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import { sampleChunks } from "../../datasets/search/index.js";
import { routableResearchers } from "../draft/index.js";
import type { DatasetContext } from "../../datasets/types.js";
import { withUsage } from "../../tokens/scope/index.js";
import { askModel } from "../quote/index.js";
import { compareNeighbors, defaultSampleSize, type NeighborPorts } from "../profile/index.js";
import { sampleDraft, type SourceContext } from "../profile/sources/index.js";
import { neighborPrompt, neighborResearchers, parseNeighbor, parsePositive, positivePrompt, type GroundSample } from "./prompts.js";
import { splitVerify, uniqueTexts } from "./select.js";

export const maxGenerated = 20;
export const defaultVerifyShare = 0.3;
/** 이웃 질의에 쓰는 이웃 수. */
const neighborLimit = 3;

export type GeneratePorts = { sampleChunks?: Pick<SourceContext, "sampleChunks">["sampleChunks"]; neighbors?: NeighborPorts };

export async function generateQueries(deps: Deps, datasets: DatasetContext, request: GenerateQueriesRequest, ports: GeneratePorts = {}): Promise<GenerateQueriesResponse> {
  const { draft } = request;
  const positive = Math.max(0, Math.min(maxGenerated, Math.floor(request.positive)));
  const neighbor = Math.max(0, Math.min(maxGenerated, Math.floor(request.neighbor)));
  const chat = (prompt: string) => withUsage({ stage: "authoring", researcher: draft.name }, () => deps.model.chat(prompt));
  const queries: RoutingQueryInput[] = [];

  if (positive > 0) {
    let samples: GroundSample[];
    if (request.profile && request.profile.samples.length > 0) samples = request.profile.samples.map((evidence) => ({ evidence, text: evidence.excerpt }));
    else {
      const set = await sampleDraft({ datasets, sampleChunks: ports.sampleChunks ?? sampleChunks }, draft, Math.max(defaultSampleSize, positive));
      samples = set.samples.map((sample) => ({ evidence: sample.evidence, text: sample.title ? `${sample.title}\n${sample.text}` : sample.text }));
    }
    // 데이터가 없는 조사원(웹 검색 · 빈 출처)은 근거를 댈 표본이 없으므로 양성 질의를 만들지 않는다.
    if (samples.length > 0) {
      // 베낌 · 근거 없음으로 버려질 몫을 감안해 조금 더 청하고 positive 개에서 자른다.
      const { prompt, table } = positivePrompt(draft, samples, Math.ceil(positive * 1.5));
      for (const item of uniqueTexts(await askModel("generate", "queries", chat, prompt, (answer) => parsePositive(answer, table, samples))).slice(0, positive)) {
        queries.push({ researcherId: draft.id, text: item.text, kind: "positive", purpose: "tune", expect: "select", expectedOthers: [], source: { generator: "llm", evidence: item.evidence } });
      }
    }
  }

  if (neighbor > 0) {
    const researchers: Researcher[] = await (ports.neighbors?.researchers ?? (() => routableResearchers(deps.pool)))();
    const comparison = await compareNeighbors(deps, draft, neighborLimit, { ...ports.neighbors, researchers: async () => researchers });
    const close = neighborResearchers(comparison, researchers);
    if (close.length > 0) {
      const { prompt, labels } = neighborPrompt(draft, close, Math.ceil(neighbor * 1.5));
      for (const item of uniqueTexts(await askModel("generate", "queries", chat, prompt, (answer) => parseNeighbor(answer, labels))).slice(0, neighbor)) {
        queries.push({ researcherId: draft.id, text: item.text, kind: "neighbor", purpose: "tune", expect: "avoid", expectedOthers: [item.neighbor.id], source: { generator: "llm", evidence: item.evidence } });
      }
    }
  }

  return { queries: splitVerify(queries, request.verifyShare ?? defaultVerifyShare) };
}
