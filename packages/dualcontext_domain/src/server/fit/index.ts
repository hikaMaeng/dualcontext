import { isRunAborted, type FitMethod, type FitReport, type KeyCount } from "../../common/index.js";
import { cutToFit } from "./cut/index.js";
import { keysOf, numbersOf, sourceKeys } from "./keys/index.js";
import { splitNotices } from "./notices/index.js";
import { compressPrompt, type RetryNote } from "./prompt/index.js";
import { joinUnits, splitUnits } from "./units/index.js";

export { cutToFit, omissionMark } from "./cut/index.js";
export { keysOf, sourceKeys } from "./keys/index.js";

export type FitPorts = {
  count: (text: string) => number;
  /** 모델에 축약을 시킨다. 없으면 덜어내기만 한다. */
  compress?: (prompt: string) => Promise<string>;
};

export type FitRequest = {
  text: string;
  cap: number;
  query: string;
  /** 축약 호출에 넣을 수 있는 원문의 상한(토큰). 넘으면 먼저 덜어낸다. */
  inputLimit?: number;
  /** 틀 문구(결정적으로 지워도 되는 단락의 시작 문장). */
  frames?: string[];
  /** 상한을 넘을 때만, 되풀이를 지우기 전에 먼저 적용하는 결정적 축소(예: 아래 단계 글 섹션 빼기). */
  reduce?: (text: string) => string;
};

export type FitResult = { text: string } & Omit<FitReport, "node" | "kind">;

export const maxAttempts = 2;
/** 질의에 닿는 표기를 이 비율(과 덜어내기가 남기는 수 중 작은 쪽) 이상 남기면 그 축약을 그대로 쓴다. */
export const keepRatio = 0.8;
/** 목표 글자 수의 여유(모델은 글자 수를 정확히 세지 못한다). */
const slack = 0.9;

/** 같은 단락의 되풀이와 틀 문구를 지운다(머리글은 남긴다). */
export function cleanText(text: string, frames: string[] = []): string {
  const seen = new Set<string>();
  return joinUnits(
    splitUnits(text).filter((unit) => {
      if (unit.level > 0) return true;
      if (frames.some((frame) => unit.text.startsWith(frame))) return false;
      const key = unit.text.replace(/\s+/g, " ");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
  );
}

/**
 * 글을 상한에 맞춘다: 안이면 그대로 → 중복 · 틀 제거 → 모델 축약(최대 2번) → 단락 덜어내기. 어느 경우든 결과는 상한 안이다.
 * 축약 결과는 (1) 상한 안 (2) 질의에 닿는 표기를 min(keepRatio, 덜어내기가 남기는 수) 이상 남김 (3) 원문에 없는 수가 없음 을 만족하면 바로 쓴다.
 * 만족하는 것이 없으면 상한 안의 후보(축약 결과들, 덜어낸 글) 중 새 수가 적고 질의 표기를 많이 남긴 것을 쓴다(같으면 축약 결과).
 * 라이터 실패 표지 줄은 덜어내지 않는다: 상한을 넘으면 표지를 떼어 두고 본문만 남은 몫에 맞춘 뒤 맨 앞에 붙인다(표지 하나도 못 담는 상한은 예외).
 * 취소(RunAborted)는 삼키지 않는다. 모델 실패는 error 에 남기고 덜어내기로 간다.
 * see apps/dualcontext/docs/context-budget.md
 */
export async function fitText(request: FitRequest, ports: FitPorts): Promise<FitResult> {
  const { text, cap } = request;
  const { count } = ports;
  const before = count(text);
  if (before > cap) {
    // 결정적 축소를 먼저 한다: 빠지는 섹션(아래 단계의 글)에 든 표지는 이 글의 표지가 아니다.
    const { reduce, ...rest } = request;
    const { body, notice } = splitNotices(reduce ? reduce(text) : text);
    // 표지와 본문을 잇는 빈 줄 몫까지 뺀다.
    const room = cap - count(notice) - 2;
    if (notice !== "" && room > 0) {
      const fitted = await fitBody({ ...rest, text: body, cap: room }, ports);
      const result = [notice, fitted.text].filter(Boolean).join("\n\n");
      return { ...fitted, text: result, cap, before, after: count(result), method: fitted.method === "as-is" ? "cleaned" : fitted.method };
    }
  }
  return fitBody(request, ports);
}

async function fitBody(request: FitRequest, ports: FitPorts): Promise<FitResult> {
  const { text, cap, query } = request;
  const { count } = ports;
  const source = sourceKeys(text, query);
  const numbers = new Set([...numbersOf(text), ...numbersOf(query)]);
  const before = count(text);
  let attempts = 0;
  let failure: string | undefined;

  const measure = (result: string) => {
    const kept = keysOf(result);
    const of = (keys: Set<string>): KeyCount => ({ total: keys.size, kept: [...keys].filter((key) => kept.has(key)).length });
    const added = [...new Set(numbersOf(result).filter((value) => !numbers.has(value)))];
    return { keys: of(source.all), priority: of(source.priority), added, missing: [...source.priority].filter((key) => !kept.has(key)) };
  };
  const done = (result: string, method: FitMethod): FitResult => {
    const { keys, priority, added } = measure(result);
    return { text: result, cap, before, after: count(result), method, attempts, keys, priority, added: added.length, ...(failure ? { error: failure } : {}) };
  };

  if (before <= cap) return done(text, "as-is");
  const cleaned = cleanText(request.reduce ? request.reduce(text) : text, request.frames);
  if (count(cleaned) <= cap) return done(cleaned, "cleaned");

  // 덜어내기는 원문 그대로의 부분집합이라 늘 만들 수 있다. 모델 축약은 적어도 이만큼 표기를 남겨야 의미가 있다(상한은 keepRatio).
  const cut = cutToFit(cleaned, cap, query, count);
  const cutMeasure = measure(cut);
  const required = Math.min(keepRatio * source.priority.size, cutMeasure.priority.kept);
  const candidates: { text: string; method: FitMethod; kept: number; added: number }[] = [];
  if (ports.compress) {
    const input = request.inputLimit !== undefined && count(cleaned) > request.inputLimit ? cutToFit(cleaned, request.inputLimit, query, count) : cleaned;
    const chars = Math.max(100, Math.floor(((cap * input.length) / count(input)) * slack));
    let retry: RetryNote | undefined;
    while (attempts < maxAttempts) {
      attempts += 1;
      let output: string;
      try {
        output = (await ports.compress(compressPrompt(query, input, chars, retry))).trim();
      } catch (error) {
        if (isRunAborted(error)) throw error;
        failure = error instanceof Error ? error.message : String(error);
        break;
      }
      const fits = output !== "" && count(output) <= cap;
      const { priority, added, missing } = measure(output);
      if (fits && added.length === 0 && priority.kept >= required) return done(output, "compressed");
      if (fits) candidates.push({ text: output, method: "compressed", kept: priority.kept, added: added.length });
      // 다시 시켜 고칠 수 있는 실패만 다시 시킨다: 상한 초과 · 지어낸 수 · 기준에 근접한 부족. 기준의 절반에도 못 미치면 되풀이해도 늘지 않는다(호출 하나가 수 분이다).
      if (fits && added.length === 0 && priority.kept < required * 0.5) break;
      retry = { over: !fits, missing, added };
    }
  }
  candidates.push({ text: cut, method: "cut", kept: cutMeasure.priority.kept, added: cutMeasure.added.length });
  // 정렬은 안정적이라 점수가 같으면 먼저 담긴 축약 결과가 앞선다. 빈 글은 다른 후보가 있으면 쓰지 않는다.
  const [best] = candidates.sort((a, b) => Number(a.text === "") - Number(b.text === "") || a.added - b.added || b.kept - a.kept);
  return done(best.text, best.method);
}
