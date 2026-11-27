// 데이터셋 검색의 순수 규칙(담당 D): 후보 수 · ef_search · 식별자 검색 켜기 · 행 id 중복 제거 + 문서당 perDoc + minScore + topK.
// 옛 테이블 조사원(collect/pgvector)은 제목으로 중복을 없애 같은 문서의 청크가 하나만 남았다. 여기서는 행 id 로 없애고 문서당 perDoc 개까지 둔다.
import { datasetSearchDefaults, type DatasetMapping, type DatasetSearchHit, type DatasetSource } from "dualcontext_domain/common";

/** pgvector 의 hnsw.ef_search 최대값. */
const maxEfSearch = 1000;
/** pgvector 의 hnsw.ef_search 기본값(이보다 낮추지 않는다). */
const defaultEfSearch = 40;
/** 식별자 일치 행은 벡터 결과 앞에 붙는다. 합쳐서 topK 보다 이만큼까지만 더 싣는다(옛 경로와 같은 값). */
export const maxExtraIdentifierRows = 3;
/** 표기 하나가 이만큼보다 많은 행에 걸리면 식별자가 아니라 흔한 말로 보고 버린다(옛 경로와 같은 값). */
export const maxLiteralHits = 5;

/** 벡터 후보 수: topK × candidateFactor(8). perDoc 으로 버려질 몫까지 미리 뽑는다. */
export const candidateCount = (topK: number): number => topK * datasetSearchDefaults.candidateFactor;

/** HNSW 는 ef_search 개까지만 후보를 낸다: 후보 수에 맞춰 올린다(기본 40 아래로는 내리지 않고, 최대 1,000). */
export const efSearchFor = (topK: number): number => Math.min(maxEfSearch, Math.max(defaultEfSearch, candidateCount(topK)));

/** 식별자 검색: 명시값이 있으면 그것, 없으면 행 수가 임계(5,000) 이하일 때만(순차 스캔이라). */
export const identifierEnabled = (option: boolean | undefined, rows: number): boolean => option ?? rows <= datasetSearchDefaults.identifierRowThreshold;

/**
 * 번호 참조(「질문 61」 → source_id)를 할지. 옛 경로(collect/pgvector)처럼 번호 열이 실제로 있을 때만 한다:
 * - 빌드 테이블: 매핑의 원본 ID(sourceId) 템플릿을 채운 표 출처만. 비우면 source_id 는 행 번호 · 파일 경로라 번호 열이 아니다.
 * - 기존 테이블: 출처에 idColumn: true 를 선언한 경우만(옛 조사원의 idColumn 과 같다. 등록 때 기본은 꺼짐).
 * 활성 빌드의 설정 스냅샷으로 판단한다(설정을 고쳐도 재빌드 전까지는 적재한 설정).
 */
export function numberRefsEnabled(snapshot: { source?: DatasetSource | null; mapping?: DatasetMapping | null } | null): boolean {
  if (!snapshot) return false;
  if (snapshot.source?.kind === "table") return snapshot.source.idColumn === true;
  return (snapshot.mapping?.sourceId ?? "").trim() !== "";
}

type Hit = DatasetSearchHit;

/**
 * 식별자 일치(exact, 앞에 둔다)와 벡터 결과(vector, 점수 내림차순)를 합친다.
 * - 같은 행 id 는 한 번만(제목이 같아도 다른 행이면 둘 다 남는다).
 * - 벡터 결과는 minScore 미만을 버린다(식별자 일치는 점수가 없어 거르지 않는다).
 * - 같은 docId 는 perDoc 개까지(식별자 일치도 센다).
 * - 개수: 벡터 결과까지 topK 개 + 식별자 일치가 있으면 최대 3개 더.
 */
export function pickHits(exact: Hit[], vector: Hit[], options: { topK: number; perDoc: number; minScore: number }): Hit[] {
  const seen = new Set<number>();
  const perDoc = new Map<string, number>();
  const take = (hit: Hit): boolean => {
    if (seen.has(hit.id)) return false;
    const count = perDoc.get(hit.docId) ?? 0;
    if (count >= options.perDoc) return false;
    seen.add(hit.id);
    perDoc.set(hit.docId, count + 1);
    return true;
  };
  const picked = exact.filter(take);
  const limit = options.topK + Math.min(picked.length, maxExtraIdentifierRows);
  for (const hit of vector) {
    if (picked.length >= limit) break;
    if (hit.score === null || hit.score < options.minScore) continue;
    if (take(hit)) picked.push(hit);
  }
  return picked.slice(0, limit);
}
