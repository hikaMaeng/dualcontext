import { splitUsage, type AugmentResult, type McpEffort, type PlanTrace, type RunBudgetRecord, type RunUsage } from "dualcontext_domain/common";

/**
 * MCP 응답의 고정 머리 + 본문. 호스트가 본문을 읽지 않고도 수행 단계와 충분 여부를 알게 한다.
 * 본문은 최종 컨텍스트 하나뿐이다: 서버 안에서 만든 답변 · 평가 점수 · 평가 이유 · 프롬프트는 싣지 않는다(missing 은 부족한 컨텍스트의 이름 · 설명만).
 *
 * coverage: none = 마땅한 조사원이 없어 컨텍스트가 비었다 / partial = high · xhigh 에서 평가가 통과하지 못한 채 멈췄다(충분함을 확인하지 못했다) / ok = 그 외.
 * 평가가 없는 light · middle 은 ok · none 만 낸다.
 */
export type Coverage = "ok" | "partial" | "none";

export type ReplyInput = { effort: McpEffort; result: AugmentResult; plan: PlanTrace | null; elapsedMs: number; /** 이 호출의 토큰 장부. 없으면 토큰 항목을 싣지 않는다. */ usage?: RunUsage; /** 이 호출의 예산 기록. 크기 인자가 있으면 머리에 크기와 맞춘 방법을 싣는다. */ budget?: RunBudgetRecord };

const evaluated = (effort: McpEffort) => effort === "high" || effort === "xhigh";

/** 평가를 거친 effort 에서, 평가가 통과해 멈춘 것이 아니면 partial. */
export function coverageOf({ effort, result, plan }: Pick<ReplyInput, "effort" | "result" | "plan">): Coverage {
  if (result.context.trim() === "") return "none";
  // 선택 시한에 걸려 그때까지 조립된 컨텍스트만 돌려준 경우는 어느 effort 든 partial 이다.
  if (plan?.stop === "deadline") return "partial";
  if (evaluated(effort) && plan !== null && plan.stop !== "passed") return "partial";
  return "ok";
}

/** 마지막 평가가 요구한 부족 컨텍스트(이름 · 설명). 평가가 없으면 빈 배열. */
function missingOf(plan: PlanTrace | null): { name: string; description: string }[] {
  const last = plan?.rounds.at(-1)?.evaluation;
  return last ? last.missing.map(({ name, description }) => ({ name, description })) : [];
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function buildReply(input: ReplyInput): string {
  const { effort, result, plan, elapsedMs, usage, budget } = input;
  const coverage = coverageOf(input);
  const sources = new Set(result.pairs.map((pair) => pair.researcher)).size;
  const head = [`[dualcontext] effort=${effort}`, `coverage=${coverage}`, `sources=${sources}`];
  if (evaluated(effort) && plan !== null) head.push(`reflections=${plan.rounds.length}`);
  head.push(`elapsed=${Math.round(elapsedMs / 1000)}s`);
  if (budget?.size) head.push(`size=${budget.size}`);
  // 돌려주는 컨텍스트의 크기(토크나이저로 센 값)와 이것을 만드느라 서버 안에서 쓴 채팅 입력 · 출력, 임베딩 입력 토큰(섞지 않는다).
  if (usage) {
    const { chat, embedding } = splitUsage(usage.entries);
    head.push(`context_tokens=${coverage === "none" ? 0 : (usage.context?.tokens ?? 0)}`, `input_tokens=${chat.input}`, `output_tokens=${chat.output}`, `embedding_tokens=${embedding.input}`);
  }
  // 올림 안내는 high 가 partial 일 때만 한다. 그 밖(none · xhigh · 평가 없는 단계)은 항상 「-」.
  const next = effort === "high" && coverage === "partial" ? "effort=xhigh" : "-";
  const lines = [head.join(" "), `next: ${next}`];
  // 크기에 맞추려고 일부 단락을 덜어냈다면 호스트가 알아야 한다(어떤 내용이 빠졌는지는 모른다).
  // 크기는 최종 맞춤뿐 아니라 아이템 글(계획 모드)과 단일 글(classic)의 맞춤에서도 지켜진다.
  const methods = new Set(budget?.size ? budget.fits.filter((entry) => entry.kind === "final" || entry.kind === "output").map((entry) => entry.method) : []);
  if (methods.has("cut")) lines.push(`note: trimmed to size=${budget?.size}; some paragraphs were left out, call again with a larger size if details are missing`);
  else if (methods.has("compressed")) lines.push(`note: condensed to size=${budget?.size}; wording is shortened, numbers and names were kept`);
  if (coverage === "partial" && plan?.stop === "deadline") lines.push("note: stopped at the time budget; this context is what was gathered so far and may be incomplete");
  else if (coverage === "partial") for (const { name, description } of missingOf(plan)) lines.push(`missing: ${oneLine(name)}${description ? ` - ${oneLine(description)}` : ""}`);
  lines.push("---");
  lines.push(coverage === "none" ? "No matching source for this query. Do not retry; answer from your own knowledge." : result.context);
  return lines.join("\n");
}

/** 호출 오류의 한 줄(isError 와 함께 돌려준다). */
export function buildError(message: string): string {
  return `error: ${oneLine(message)}. next: effort=light, or answer without context.`;
}
