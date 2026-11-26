import { isRunAborted, runNodeKey, type Answer, type AugmentResult, type ContextPlanConfig, type ItemDraft, type LlmCall, type NodeProvided, type UsageStage } from "dualcontext_domain/common";
import type { ItemBuild, PlanCallRef, PlanPorts, Provided } from "dualcontext_domain/server";
import { answerPrompts } from "../../answer/index.js";
import { augment, type Deps } from "../../augment/base/index.js";
import { recordModel, type NodeSink } from "../calls/index.js";
import { parseAnalyze, parseAssess, parseDedupe, parseEvaluate, parsePrerequisites, parseSynthesis } from "../parse/index.js";
import { stripProvidedSections } from "../provided/index.js";
import { outputLimitNote } from "../../writer/index.js";
import { prepareProvided, type ProvidedLimit } from "../provided/index.js";
import { fitOutput } from "../../fit/index.js";
import { usageScope, withUsage } from "../../tokens/scope/index.js";

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 한 번의 기본 증강. 테스트에서 가짜로 바꾼다. */
export type BaseAugment = (deps: Deps, query: string, writerId?: number, provided?: Provided[], search?: string) => Promise<AugmentResult>;

/**
 * 한 번의 계획 실행 동안 어댑터가 남기는 기록. 계획 trace 에는 아이템별 쌍 요약만 있어(자료 없음),
 * 실행 로그의 조사원 탭(자료 포함)과 「증강 후 답변」 재사용에 필요한 원본을 여기서 꺼낸다.
 * - builds: 키 = 아이템 이름 + "\u0000" + 설명(buildKey), 값 = 그 아이템의 AugmentResult. 범위 · 수명 = createPlanPorts 한 번(실행 하나),
 *   상한 = build 호출 수(플래너의 maxItems 가 묶는다). 같은 키를 다시 만들면 덮어쓴다. 실행이 끝나 참조가 사라지면 함께 사라진다(지우는 쪽 없음).
 * - lastAnswer: 마지막 answer 호출의 (컨텍스트, 답변). 하나만 둔다.
 */
export type PlanRecord = { builds: Map<string, AugmentResult>; lastAnswer: { context: string; answer: Answer } | null };

export const buildKey = (item: ItemDraft) => `${item.name}\u0000${item.description}`;

/** 아이템 하나를 조사할 때 쓰는 질의. 설명이 자기완결적이므로 원래 질의 없이도 라우팅 · 수집이 된다. */
export const itemQuery = (item: ItemDraft) => `${item.name}: ${item.description}`;

/** 아이템 노드의 계측 꼬리표. 위치(id)가 없는 호출은 노드를 붙이지 않는다. */
const itemTags = (stage: UsageStage, item: string | undefined) => ({ ...(item ? { node: runNodeKey.item(item) } : {}), stage });

/** 빈틈이 있을 때 라우팅 · 수집에 쓰는 문장. 아이템 질의를 대체하지 않고 덧붙인다(빈틈 목록이 빠뜨린 것이 있어도 원래 주제는 조사한다). */
export const searchQuery = (item: ItemDraft, gaps: string[]) => `${itemQuery(item)}\n더 찾을 것: ${gaps.join("; ")}`;

/** assess · synthesize 프롬프트에 싣는 사전 컨텍스트. 번호는 0부터이고 모델이 source 로 되돌려준다. */
const numbered = (prepared: Provided[]) => prepared.map((entry, index) => `[${index}] ${entry.name}\n${entry.context}`).join("\n\n");

/**
 * 프롬프트 구분자(`<<<이름` · `이름>>>`)를 무력화한다. 질의 · 아이템 · 컨텍스트 · 답변 안에 구분자가 있으면
 * 데이터 구간을 일찍 닫고 지시를 끼워 넣을 수 있으므로, 꺾쇠 셋을 비슷한 모양의 다른 문자(‹‹‹ · ›››)로 바꾼다.
 */
export const neutralize = (text: string) => text.replace(/<{3,}/g, (marks) => "‹".repeat(marks.length)).replace(/>{3,}/g, (marks) => "›".repeat(marks.length));

/** 답변 프롬프트용. answer/index.ts 의 채우기와 같아야 한다(같은 입력이어야 실행 로그가 마지막 답을 「증강 후 답변」으로 재사용할 수 있다). */
const fill = (template: string, values: Record<string, string>) => template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => values[key] ?? "");

/** 계획 프롬프트를 채운다. 값은 모두 구분자를 무력화한 뒤 넣는다(템플릿 자체의 구분자는 그대로). */
/**
 * 응답 **형식 오류**(파싱 실패)에 같은 프롬프트로 다시 생성하는 횟수(parseRetries = 1, 논리 호출당 생성 최대 2번).
 * 네트워크 · 서버 오류와 유휴 중단의 재시도는 추론 큐(model/)가 지연 재투입으로 한 층에서 맡는다: 예전에는 이 층도 모든 오류를 대기 없이
 * 4번 되풀이해 호출 하나가 최대 HTTP 16번이 되었다(설계 docs/execution-design.md). 취소(RunAborted)는 재시도하지 않는다.
 * 호출 기록(calls)에는 논리 호출마다 한 건이 남고, 파싱 재생성은 별도 기록이다.
 */
export const parseRetries = 1;
export const generationAttempts = 1 + parseRetries;

async function generate<T>(chat: () => Promise<string>, parse: (text: string) => T): Promise<T> {
  let last: unknown;
  for (let generation = 1; generation <= generationAttempts; generation += 1) {
    const text = await chat();
    try {
      return parse(text);
    } catch (error) {
      if (isRunAborted(error)) throw error;
      last = error;
    }
  }
  throw last;
}

export const fillPlanPrompt = (template: string, values: Record<string, string>) => template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => (key in values ? neutralize(values[key]) : ""));
const list = (lines: string[]) => (lines.length > 0 ? lines.join("\n") : "(없음)");

/**
 * 플래너 포트를 채운다. analyze · prerequisites · dedupe · evaluate 는 저장된(또는 이번 실행의) 프롬프트로 채팅 모델을 부르고,
 * answer 는 실행 로그의 「증강 후 답변」과 같은 프롬프트(answerPrompts.after, 컨텍스트가 비면 before)로,
 * build 는 기존 증강 경로(아이템 질의 + 사전 컨텍스트)로 만든다. 모델 호출 · 해석 실패는 던진다(플래너가 격리한다).
 * onNode 가 있으면 포트 호출이 끝날 때(성공 · 실패 모두) 그 호출의 노드 문서 조각을 내보낸다(키 규칙은 common 의 runNodeKey).
 * 포트마다 모델 래퍼를 따로 만들어 병렬 호출의 프롬프트 · 응답이 섞이지 않는다. 호출 위치(ref)가 없는 호출은 노드를 남기지 않는다.
 */
export function createPlanPorts(deps: Deps, writerId: number | undefined, config: ContextPlanConfig, base: BaseAugment = augment, onNode?: NodeSink): PlanPorts & { record: PlanRecord } {
  const record: PlanRecord = { builds: new Map(), lastAnswer: null };
  const { prompts } = config;
  /**
   * 아이템의 진행 중인 시도가 남긴 점검 · 작성 호출. 키: 아이템 id. 범위 · 수명: 이 포트(실행 하나), 시도 시작(assess)이 새로 만들고
   * build · synthesize 성공이 지운다. 상한: 아이템 수.
   */
  const attempts = new Map<string, { assess: LlmCall[]; synthesize: LlmCall[] }>();
  const attemptOf = (id: string) => attempts.get(id) ?? { assess: [], synthesize: [] };
  /** 사전 컨텍스트 하나의 상한: 예산을 쓰는 실행은 토큰(그 아이템의 몫), 아니면 글자 수. */
  const limitOf = (ref: PlanCallRef | undefined): ProvidedLimit => (ref?.share !== undefined ? { tokens: ref.share, query: ref.ask ?? "" } : config.maxProvidedChars);
  /**
   * 아이템이 만든 컨텍스트를 상한(ref.cap)에 맞춘다(예산을 쓰는 실행만). 최종에 실리지 않는 아이템은 상한을 넘을 때만 중첩된 사전 컨텍스트 섹션을 먼저 뺀다
   * (의존하는 쪽은 어차피 그 섹션을 받지 않는다). 상한 안이면 그대로다.
   */
  const fitItem = async (text: string, item: ItemDraft, ref: PlanCallRef | undefined): Promise<string> => {
    const budget = deps.budget;
    if (!budget?.limits || ref?.cap === undefined || ref.item === undefined || text.trim() === "") return text;
    const node = runNodeKey.item(ref.item);
    budget.cap(node, ref.cap);
    return fitOutput({ model: deps.model, budget, ...(onNode ? { onNode } : {}) }, { node, kind: "output", text, cap: ref.cap, query: itemQuery(item), ...(ref.top === false ? { reduce: stripProvidedSections } : {}) });
  };
  const sentProvided = (provided: Provided[], ids: string[] | undefined, ref?: PlanCallRef): NodeProvided[] =>
    provided.map((entry, index) => {
      const sent = prepareProvided([entry], limitOf(ref))[0]?.context ?? "";
      return { item: ids?.[index] ?? "", name: entry.name, chars: entry.context.length, sent: sent.length, text: sent };
    });
  return {
    record,
    prepare(provided, ref) {
      // 판정 · 작성 · 조사가 같은 글을 보게 build 와 같은 함수로 다듬되, 번호가 어긋나지 않게 개수를 바꾸지 않는다.
      return provided.map((entry) => ({ name: entry.name, context: prepareProvided([entry], limitOf(ref))[0]?.context ?? "" }));
    },
    async assess(query, item, prepared, ref) {
      // 시도의 시작: 같은 아이템의 이전 결과와 노드 기록을 비운다.
      record.builds.delete(buildKey(item));
      const rec = recordModel(deps.model, "assess");
      const prompt = fillPlanPrompt(prompts.assess, { query, item: itemQuery(item), provided: numbered(prepared) });
      try {
        return await withUsage(itemTags("assess", ref?.item), () => generate(() => rec.model.chat(prompt), parseAssess));
      } finally {
        if (ref?.item) {
          attempts.set(ref.item, { assess: rec.calls(), synthesize: [] });
          onNode?.(runNodeKey.item(ref.item), { assessCalls: rec.calls(), synthesizeCalls: [], calls: [], augment: null, error: null });
        }
      }
    },
    async synthesize(query, item, prepared, ref) {
      record.builds.delete(buildKey(item));
      const rec = recordModel(deps.model, "synthesize");
      const filled = fillPlanPrompt(prompts.synthesize, { query, item: itemQuery(item), provided: numbered(prepared) });
      const prompt = ref?.cap === undefined ? filled : `${filled}\n\n${outputLimitNote(ref.cap)}`;
      try {
        let context = await withUsage(itemTags("synthesize", ref?.item), () => generate(() => rec.model.chat(prompt), parseSynthesis));
        context = await fitItem(context, item, ref);
        // 조사를 생략한 아이템의 컨텍스트는 이 글이다(자료 없음).
        if (ref?.item && context.trim() !== "") {
          const { ledger } = usageScope();
          ledger?.materials(runNodeKey.item(ref.item), []);
          ledger?.context(runNodeKey.item(ref.item), context);
        }
        return context;
      } finally {
        if (ref?.item) {
          const attempt = { ...attemptOf(ref.item), synthesize: rec.calls() };
          attempts.set(ref.item, attempt);
          // prepared 는 이미 다듬은 글이라 보낸 그대로 남긴다(원문 길이는 build 단계 기록의 provided 에 있다).
          const given = prepared.map((entry, index) => ({ item: ref.provided?.[index] ?? "", name: entry.name, chars: entry.context.length, sent: entry.context.length, text: entry.context }));
          onNode?.(runNodeKey.item(ref.item), { synthesizeCalls: attempt.synthesize, provided: given });
        }
      }
    },
    async analyze(query, ref) {
      const rec = recordModel(deps.model, "analyze");
      try {
        const prompt = fillPlanPrompt(prompts.analyze, { query, max: String(config.maxItems) });
        return await withUsage({ node: runNodeKey.analyze, stage: "analyze" }, () => generate(() => rec.model.chat(prompt), (text) => parseAnalyze(text, config.maxItems)));
      } finally {
        if (ref) onNode?.(runNodeKey.analyze, { calls: rec.calls() });
      }
    },
    async prerequisites(query, item, known, ref) {
      const prompt = fillPlanPrompt(prompts.prerequisites, {
        query,
        item: itemQuery(item),
        known: list(known.map((entry) => `- ${entry.name}: ${entry.description}`)),
        max: String(config.maxNeedsPerItem)
      });
      const rec = recordModel(deps.model, "prerequisites");
      try {
        return await withUsage(itemTags("prerequisites", ref?.item), () => generate(() => rec.model.chat(prompt), (text) => parsePrerequisites(text, config.maxNeedsPerItem)));
      } finally {
        if (ref?.item) onNode?.(runNodeKey.item(ref.item), { prerequisitesCalls: rec.calls() });
      }
    },
    async dedupe(query, candidates, existing, ref) {
      const prompt = fillPlanPrompt(prompts.dedupe, {
        query,
        candidates: list(candidates.map((entry, index) => `${index}: ${entry.name} — ${entry.description}`)),
        existing: list(existing.map((entry) => `${entry.id}: ${entry.name} — ${entry.description}`)),
        max: String(candidates.length)
      });
      const rec = recordModel(deps.model, "dedupe");
      try {
        return await withUsage({ ...(ref ? { node: runNodeKey.dedupe(ref.round, ref.level) } : {}), stage: "dedupe" }, () => generate(() => rec.model.chat(prompt), (text) => parseDedupe(text, candidates.length, existing.map((entry) => entry.id))));
      } finally {
        if (ref) onNode?.(runNodeKey.dedupe(ref.round, ref.level), { calls: rec.calls() });
      }
    },
    async build(_query, item, provided, ref, gaps): Promise<ItemBuild> {
      // 중첩된 사전 컨텍스트 섹션을 빼고 하나당 maxProvidedChars 로 잘라 넘긴다(깊은 의존성의 누적 방지).
      record.builds.delete(buildKey(item));
      const rec = recordModel(deps.model);
      const given = sentProvided(provided, ref?.provided, ref);
      const attempt = ref?.item ? attemptOf(ref.item) : { assess: [], synthesize: [] };
      if (ref?.item) attempts.delete(ref.item);
      const patch = { assessCalls: attempt.assess, synthesizeCalls: attempt.synthesize, provided: given };
      const sent = prepareProvided(provided, limitOf(ref));
      // 라이터가 자료 몫을 정할 때 이 노드의 출력 상한을 읽으므로 만들기 전에 남긴다.
      if (ref?.item && ref.cap !== undefined) deps.budget?.cap(runNodeKey.item(ref.item), ref.cap);
      let result: AugmentResult;
      try {
        const tools = { ...deps, model: rec.model };
        result = await withUsage(itemTags("other", ref?.item), () => (gaps && gaps.length > 0 ? base(tools, itemQuery(item), writerId, sent, searchQuery(item, gaps)) : base(tools, itemQuery(item), writerId, sent)));
        const fitted = await fitItem(result.context, item, ref);
        if (fitted !== result.context) {
          result = { ...result, context: fitted };
          if (ref?.item) usageScope().ledger?.context(runNodeKey.item(ref.item), fitted);
        }
      } catch (error) {
        if (ref?.item) onNode?.(runNodeKey.item(ref.item), { ...patch, calls: rec.calls(), augment: null, error: failure(error) });
        throw error;
      }
      if (ref?.item) {
        onNode?.(runNodeKey.item(ref.item), {
          ...patch,
          calls: rec.calls(),
          error: null,
          augment: { routing: result.routing, pairs: result.pairs, context: result.context, researcherRouting: result.researcherRouting, writer: result.writer }
        });
      }
      record.builds.set(buildKey(item), result);
      return {
        context: result.context,
        pairs: result.pairs.map((pair) => ({
          researcher: pair.researcher,
          procedure: pair.procedure,
          materialCount: pair.materialCount,
          ...(pair.error !== undefined ? { error: pair.error } : {}),
          procedureRouting: pair.procedureRouting
        }))
      };
    },
    async answer(query, context, ref) {
      const started = Date.now();
      const prompt = context.trim() === "" ? fill(answerPrompts.before, { query }) : fill(answerPrompts.after, { query, context });
      const rec = recordModel(deps.model, "answer");
      try {
        const text = await withUsage({ ...(ref ? { node: runNodeKey.answer(ref.round) } : {}), stage: "answer" }, () => rec.model.chat(prompt));
        record.lastAnswer = { context, answer: { text, error: null, ms: Date.now() - started } };
        return text;
      } finally {
        if (ref) onNode?.(runNodeKey.answer(ref.round), { calls: rec.calls() });
      }
    },
    async evaluate(query, context, answer, ref) {
      const prompt = fillPlanPrompt(prompts.evaluate, { query, context: context.trim() === "" ? "(없음)" : context, answer, max: String(config.reevaluate.maxNewItems) });
      // 부족 항목은 자르지 않고 전부 돌려준다: 통과 판정(maxMissing)은 전체 개수로, 보강 수(maxNewItems)는 플래너가 자른다.
      const rec = recordModel(deps.model, "evaluate");
      try {
        return await withUsage({ ...(ref ? { node: runNodeKey.evaluate(ref.round) } : {}), stage: "evaluate" }, () => generate(() => rec.model.chat(prompt), parseEvaluate));
      } finally {
        if (ref) onNode?.(runNodeKey.evaluate(ref.round), { calls: rec.calls() });
      }
    }
  };
}
