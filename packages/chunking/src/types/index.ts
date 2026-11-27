// 청킹 계약(타입). 이 패키지는 다른 워크스페이스에 의존하지 않는다: 토크나이저는 `TokenCounter` 모양만 받는다.
// 앱이 저장하는 설정(`dualcontext_domain` 의 DatasetChunking)은 이 타입과 같은 필드를 쓴다. see docs/api.md

/** 글의 토큰 수를 세는 것. `tokenizer` 패키지의 TokenCounter 와 같은 모양이다(구조적 호환). */
export type TokenCounter = {
  /** 토크나이저 이름(빌드 스냅샷 · 화면의 「근사치」 표시에 쓴다). */
  name: string;
  /** 특수 토큰 · 대화 템플릿을 더하지 않은 글의 토큰 수. */
  count: (text: string) => number;
};

/**
 * 청킹 방식.
 * - none: 입력 하나 = 청크 하나(한도를 넘으면 `oversized` 로 알린다. 자르지 않는다)
 * - token: maxTokens 토큰 창, overlapTokens 겹침. 문장 가운데에서 끊길 수 있다(고정 창)
 * - recursive: 문단 → 문장 단위로 나눠 maxTokens 까지 묶는다(기본). 청크의 시작 · 끝은 언제나 문장 단위 경계이고,
 *   홀로 한도를 넘는 문장만 절 → 낱말 → 토큰 창으로 자른다(그 수를 splitSentences 로 알린다)
 * - markdown: 제목에서 먼저 끊고 recursive. 코드 펜스를 쪼개지 않고, 상위 제목 경로를 앞에 붙일 수 있다
 * - semantic: 같은 문장 단위를 임베딩해 이웃 거리가 큰 곳에서 문단을 나눈다(비동기, 임베딩 포트 필요: chunkSemantic)
 */
export type ChunkMethod = "none" | "token" | "recursive" | "markdown" | "semantic";

/** 의미 청킹 설정(semantic 방식만). */
export type SemanticOptions = {
  /** 이웃 문장 거리의 분위수(백분위, 50~99). 이 분위수 이상인 거리에서 나눈다. 출발값 95(상위 5%). */
  breakpointPercentile: number;
  /** 문장 벡터를 만들 때 앞뒤로 붙이는 문장 수(0~3). 출발값 1. */
  windowSentences: number;
};

export type ChunkOptions = {
  method: ChunkMethod;
  /** 청크 하나의 최대 토큰(접두 · 제목 경로 포함). 출발값 512. */
  maxTokens: number;
  /** 이웃 청크와 겹치는 토큰 수(token · recursive · markdown). 출발값 64. maxTokens 보다 작아야 한다. */
  overlapTokens: number;
  /** 이보다 작은 조각은 이웃과 합친다(0 = 합치지 않음). 합친 결과도 maxTokens 이하. */
  minTokens: number;
  /** markdown: 상위 제목 경로(`# A > ## B`)를 청크 앞에 붙인다. */
  headingPrefix: boolean;
  /** markdown: 맨 앞 YAML front matter(`---` … `---`)를 버린다. */
  stripFrontMatter: boolean;
  /**
   * 임베딩 문서 접두 문구 등 청크 밖에서 붙는 토큰 몫. 청크 토큰 + reservedTokens ≤ maxTokens 가 되게 자른다.
   * 0 이면 없다. 임베딩 모델 입력 한도 검사는 호출자가 maxTokens 로 맞춘다.
   */
  reservedTokens: number;
  /** semantic: 의미 청킹 설정. 없으면 defaultSemanticOptions. */
  semantic?: SemanticOptions;
};

/** 청크 하나. `start` · `end` 는 원문(front matter 제거 전 입력)의 UTF-16 위치이고 `text` 는 저장 · 임베딩할 글(제목 경로 접두 포함)이다. */
export type Chunk = {
  index: number;
  text: string;
  /** `text` 의 토큰 수(counter 로 잰 값). */
  tokens: number;
  start: number;
  end: number;
  /** markdown: 이 청크가 속한 제목 경로(바깥 → 안쪽). */
  headings?: string[];
};

/** 한 입력(문서 · 행)을 청킹한 결과. */
export type ChunkResult = {
  chunks: Chunk[];
  /** none 방식에서 maxTokens 를 넘은 청크 수(자르지 않고 그대로 둔다). 다른 방식은 0. */
  oversized: number;
  /** 홀로 한도를 넘어 가운데를 자른 문장 단위(긴 문장 · 큰 코드 블록 · 큰 표 행) 수. recursive · markdown · semantic. 그 밖은 0. */
  splitSentences: number;
  /** 문장 단위 경계가 아닌 청크 경계(시작 · 끝 각각) 수. token 은 고정 창이라 클 수 있다. none 은 0. */
  midSentenceCuts: number;
  /** overlapTokens > 0 인데 앞 청크와 겹치지 않는 청크 수(첫 청크 제외). */
  noOverlapChunks: number;
};

/** 문장 임베딩 포트(semantic). 글들 → 같은 순서의 벡터. 접두 문구 · 모델 · 캐시는 구현 쪽 몫이다. 실패하면 던진다. */
export type SentenceEmbedder = (texts: string[], signal?: AbortSignal) => Promise<number[][]>;

/** semantic 방식의 실행 통제. */
export type SemanticControl = {
  signal?: AbortSignal;
  /** 임베딩 요청 하나에 보내는 글 수. 기본 32. */
  batchSize?: number;
  /** 문서 하나의 문장 단위 상한. 넘으면 임베딩하지 않고 recursive 로 처리한다(fallback). 기본 4,000. */
  maxUnits?: number;
};

/** semantic 결과의 계측. */
export type SemanticStats = {
  /** 문장 단위 수. */
  units: number;
  /** 임베딩에 보낸 글 수(같은 글은 한 번). */
  embedInputs: number;
  /** 임베딩 요청 수. */
  embedCalls: number;
  /** 의미 경계로 나눈 곳 수(제목 경계 포함). */
  breakpoints: number;
  /** 쓴 거리 문턱(1 - 코사인 유사도, 소수 넷째 자리). 계산하지 않았으면 null. */
  threshold: number | null;
  /** 임베딩하지 않고 recursive 로 처리한 이유. 없으면 null. */
  fallback: null | "too-many-units" | "too-few-units";
};

export type SemanticChunkResult = ChunkResult & { semantic: SemanticStats };
