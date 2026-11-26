import type pg from "pg";
import { isRunAborted, type Pair, type WriterConfig } from "dualcontext_domain/common";
import { createSourceLabeler, describeProvided, isWebSource, webSectionNote, webSectionTitle, writeContext, writerFailureNotice, type Provided, type SourceLabeler } from "dualcontext_domain/server";
import type { ModelClient } from "../model/index.js";

const columns = "id, name, engine, mode, prompt, active";

/** writerId 가 없으면 활성 라이터. 활성 라이터도 없으면 결정적 기본 조립으로 되돌아간다. */
export async function loadWriter(pool: pg.Pool, writerId?: number): Promise<WriterConfig | null> {
  const { rows } = await pool.query<WriterConfig>(
    writerId === undefined
      ? `select ${columns} from writers where active`
      : `select ${columns} from writers where id = $1`,
    writerId === undefined ? [] : [writerId]
  );
  return rows[0] ?? null;
}

/**
 * LLM 라이터 입력. 웹 검색 쌍은 머리에 성격을 밝혀(큐레이션 쌍 뒤에 놓는다) 모델이 비중을 정하게 한다.
 * 조사원 하나의 자료는 **처음 나온 쌍에만** 싣고, 같은 조사원의 뒤 쌍은 그 쌍을 가리킨다: 같은 조사원의 쌍들은 같은 자료를 가지며,
 * 자료 몫(`trimMaterials`)도 조사원마다 한 번만 센다. 쌍마다 실으면 프롬프트가 몫의 관점 수 배가 되어 입력 한도를 넘는다.
 */
export function describePairs(pairs: Pair[]): string {
  /** 조사원 id → 자료를 실은 쌍 번호. 수명 = 이 호출. */
  const carried = new Map<number, number>();
  return pairs
    .map((pair, index) => {
      const web = isWebSource(pair.researcher);
      const lines = [`### 쌍 ${index + 1}${web ? ` [${webSectionTitle}]` : ""}`, `조사원: ${pair.researcher.name} (${pair.researcher.description})`];
      if (web) lines.push(`자료 성격: ${webSectionNote}`);
      if (pair.procedure) {
        lines.push(`프로시저: ${pair.procedure.name}`);
        lines.push(`절차: ${pair.procedure.steps.join(" / ")}`);
        lines.push(`추출할 임팩트: ${pair.procedure.impacts.join(" / ")}`);
        lines.push(`출력 형식: ${pair.procedure.outputFormat}`);
      } else lines.push("프로시저: 없음");
      if (pair.error) lines.push(`수집 오류: ${pair.error}`);
      const first = carried.get(pair.researcher.id);
      if (pair.materials.length === 0) lines.push("자료:", "- (없음)");
      else if (first !== undefined) lines.push(`자료: 쌍 ${first}의 자료와 같다.`);
      else {
        carried.set(pair.researcher.id, index + 1);
        lines.push("자료:", ...pair.materials.map((m) => `- [출처: ${m.title}] ${m.text}`));
      }
      return lines.join("\n");
    })
    .join("\n\n");
}

/**
 * LLM 라이터 프롬프트를 채운다. 사전 컨텍스트(provided)가 있으면 모델이 반영하도록 넣는다:
 * 프롬프트에 {{provided}} 가 있으면 그 자리에, 없으면 첫 {{query}} 바로 뒤에(질의를 읽은 직후 배경으로 읽히게),
 * {{query}} 도 없으면 맨 끝에 붙인다. 사전 컨텍스트가 없으면 {{provided}} 는 빈 문자열이고 나머지는 이전과 같은 글이다.
 */
export function fillWriterPrompt(template: string, query: string, pairs: Pair[], provided?: Provided[]): string {
  const text = describePairs(pairs);
  const block = describeProvided(provided).join("\n").trimEnd();
  let placed = block === "" || /\{\{provided\}\}/.test(template);
  const filled = template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    if (key === "query" && !placed) {
      placed = true;
      return `${query}\n\n${block}\n`;
    }
    return ({ query, pairs: text, pair: text, provided: block } as Record<string, string>)[key] ?? "";
  });
  return placed ? filled : `${filled}\n\n${block}`;
}

/** 생성 호출에 알리는 출력 상한. 글자 수는 한국어 글의 어림(토큰당 1.8자)이고, 지켰는지는 토큰을 세어 확인한다. */
export const outputLimitNote = (tokens: number): string => `[출력 제한] 답은 ${tokens}토큰(약 ${Math.floor(tokens * 1.8)}자) 이내로 쓴다. 넘으면 일부가 잘린다.`;

/** 라이터 설정을 도메인이 쓰는 {mode, write} 로 만든다. provided 는 계획기가 넘기는 사전 컨텍스트다(classic 경로는 넘기지 않는다). labels 는 실행의 출처 번호표다(템플릿 라이터와 대체 조립이 쓴다). */
export function createWriter(model: ModelClient, config: WriterConfig | null, labels: SourceLabeler = createSourceLabeler()) {
  if (!config || config.engine === "template") {
    return { mode: config?.mode ?? "batch", write: (query: string, pairs: Pair[], provided?: Provided[], _output?: number) => writeContext(query, pairs, provided, labels) };
  }
  return {
    mode: config.mode,
    async write(query: string, pairs: Pair[], provided?: Provided[], output?: number): Promise<string> {
      const filled = fillWriterPrompt(config.prompt, query, pairs, provided);
      // 쌍별 호출은 결과를 이어 붙이므로 호출 하나에 노드 상한을 알리지 않는다.
      const prompt = output === undefined || config.mode === "per_pair" ? filled : `${filled}\n\n${outputLimitNote(output)}`;
      try {
        return await model.chat(prompt);
      } catch (error) {
        if (isRunAborted(error)) throw error;
        // LLM 라이터 실패를 숨기지 않는다: 결정적 조립 결과 앞에 실패 사실을 적는다.
        const reason = error instanceof Error ? error.message : String(error);
        return `${writerFailureNotice(reason)}\n\n${writeContext(query, pairs, provided, labels)}`;
      }
    }
  };
}
