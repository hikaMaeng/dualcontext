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
 * - token: maxTokens 토큰 창, overlapTokens 겹침
 * - recursive: 문단 → 문장 → 토큰 순으로 maxTokens 이하가 될 때까지 나눈다(기본)
 * - markdown: 제목에서 먼저 끊고 recursive. 코드 펜스를 쪼개지 않고, 상위 제목 경로를 앞에 붙일 수 있다
 */
export type ChunkMethod = "none" | "token" | "recursive" | "markdown";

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
};
