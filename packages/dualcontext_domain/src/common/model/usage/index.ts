/**
 * 토큰 사용량 계약. 서버의 계측(모델 요청 하나하나), 실행 로그 저장(augment_runs.usage), 관리자 화면 · MCP 응답이 같은 모양을 쓴다.
 * 설계: apps/dualcontext/docs/token-usage.md
 */

/** 토큰이 어느 일에 쓰였는가. other = 단계를 붙이지 않은 호출. */
export type UsageStage =
  | "analyze" | "prerequisites" | "dedupe" | "assess" | "synthesize"
  | "split" | "researcher-routing" | "collect" | "procedure-routing" | "writer"
  | "answer" | "evaluate" | "run-search" | "other";

export type UsageKind = "chat" | "embedding";

/**
 * 모델 요청 묶음의 합계. calls = 추론 서버에 보낸 HTTP 요청 수(재시도 · 형식 오류 재생성 포함), failed = 그중 실패.
 * input · output = 실효값(서버가 usage 를 알려 준 요청은 그 값, 아니면 토크나이저 어림). reasoning 은 output 에 **포함된** 추론 토큰이다.
 * measured = 입력 · 출력 모두 서버 값인 요청 수. estimatedInput · estimatedOutput = 같은 요청들을 토크나이저로만 센 값(대조용).
 * 서버가 받지 않은 요청(연결 실패 · 오류 상태 코드)은 토큰이 0 이다. ms = 요청 시간의 합(큐 대기 제외, 병렬이라 실행 시간보다 클 수 있다).
 */
export type TokenTally = {
  calls: number;
  failed: number;
  measured: number;
  input: number;
  output: number;
  reasoning: number;
  estimatedInput: number;
  estimatedOutput: number;
  ms: number;
};

/** 노드 · 단계 · 종류 · 모델 · 조사원이 같은 요청의 합계. node 는 runNodeKey 규칙(그 밖에 query = 실행 질의 자체의 일). */
export type UsageEntry = TokenTally & { node: string; stage: UsageStage; kind: UsageKind; model: string; researcher?: string };

/** 만들어진 글의 크기(토크나이저로 센 값). */
export type TextSize = { tokens: number; chars: number };

/** 한 노드에서 조사원이 컨텍스트 생성에 건넨 자료의 크기. */
export type MaterialUsage = TextSize & { node: string; researcher: string; count: number };

export type RunUsage = {
  /** 어림에 쓴 토크나이저 이름. */
  tokenizer: string;
  entries: UsageEntry[];
  materials: MaterialUsage[];
  /** 키 = 노드 키. 그 노드가 만든 컨텍스트(classic 증강, 컨텍스트 아이템). */
  contexts: Record<string, TextSize>;
  /** 실행이 내놓은 최종 컨텍스트. 아직 없으면 null. */
  context: TextSize | null;
};

/** 모델 호출 한 건(LlmCall)의 토큰. source: server = 둘 다 서버 값, estimate = 둘 다 어림, mixed = 하나만 서버 값. */
export type CallTokens = {
  input: number;
  output: number;
  reasoning: number;
  source: "server" | "estimate" | "mixed";
  estimatedInput: number;
  estimatedOutput: number;
};

/** 실행 목록 한 줄에 싣는 합계. */
export type RunTokenSummary = { input: number; output: number; context: number | null };

export const emptyTally = (): TokenTally => ({ calls: 0, failed: 0, measured: 0, input: 0, output: 0, reasoning: 0, estimatedInput: 0, estimatedOutput: 0, ms: 0 });

const tallyKeys = Object.keys(emptyTally()) as (keyof TokenTally)[];

export function addTally(into: TokenTally, part: TokenTally): TokenTally {
  for (const key of tallyKeys) into[key] += part[key];
  return into;
}

export const sumTally = (entries: TokenTally[]): TokenTally => entries.reduce(addTally, emptyTally());

export type UsageGroup = TokenTally & { key: string };

/** 항목을 keyOf 로 묶어 합친다. 토큰(입력 + 출력)이 많은 순, 같으면 먼저 나온 순. */
export function groupUsage(entries: UsageEntry[], keyOf: (entry: UsageEntry) => string): UsageGroup[] {
  const groups = new Map<string, UsageGroup>();
  for (const entry of entries) {
    const key = keyOf(entry);
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, ...emptyTally() }));
    addTally(group, entry);
  }
  return [...groups.values()].sort((a, b) => b.input + b.output - (a.input + a.output));
}
