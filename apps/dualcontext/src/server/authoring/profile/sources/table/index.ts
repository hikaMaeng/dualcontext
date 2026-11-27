// 옛 테이블형 벡터 조사원(pgvector, config.table) 출처: 테이블 행 표본. 근거 ref = `<table>:<idColumn 값 또는 ctid>`.
// 행 순서는 md5(ctid) 로 섞어 같은 테이블이면 같은 표본이 나온다(무작위가 아니라 재현 가능). 표 전체를 정렬하므로 큰 테이블에서는 느릴 수 있다.
// 읽기 전에 수집과 같은 관문(datasets/sources/table/guard)을 지난다: 서비스 자체 테이블 · 고정 형태가 아닌 테이블 · 고정 형태 밖의 컬럼은 읽지 않는다
// (표본 글은 응답과 모델 프롬프트로 나가므로 hf_settings.token 같은 값이 새면 안 된다).
import { assertFixedShapeTable, legacyTableConfig } from "../../../../datasets/sources/table/guard.js";
import { clip, excerptChars } from "../../../quote/index.js";
import { noData, type SampleSet, type SourceContext } from "../types.js";

/** 표본 글의 상한(문자). */
const textChars = 2000;

export async function sampleTable(ctx: SourceContext, config: Record<string, unknown>, n: number): Promise<SampleSet> {
  const { table, textColumn, titleColumn, idColumn } = legacyTableConfig(config, { needVector: false });
  // 테이블이 아직 없으면(적재 전) 표본이 없다. 고정 형태가 아니면 LegacyTableRejected(라우터 400).
  if ((await assertFixedShapeTable(ctx.datasets.pool, table)) === "missing") return noData("chunks");
  const titleSql = titleColumn ? `"${titleColumn}"::text` : `''`;
  const refSql = idColumn ? `"${idColumn}"::text` : `ctid::text`;
  let rows: { title: string | null; text: string | null; ref: string }[];
  try {
    ({ rows } = await ctx.datasets.pool.query(
      `select ${titleSql} as title, left("${textColumn}"::text, $2) as text, ${refSql} as ref from "public"."${table}" order by md5(ctid::text) limit $1`,
      [n, textChars]
    ));
  } catch (error) {
    // 확인과 읽기 사이에 테이블이 지워졌으면 표본이 없다.
    if ((error as { code?: string }).code === "42P01") return noData("chunks");
    throw error;
  }
  const samples = rows
    .filter((row) => (row.text ?? "").trim() !== "")
    .map((row) => ({
      evidence: { kind: "chunk" as const, ref: `${table}:${row.ref}`, excerpt: clip(row.title ? `${row.title} — ${row.text}` : (row.text ?? ""), excerptChars) },
      title: row.title ?? "",
      text: row.text ?? ""
    }));
  if (samples.length === 0) return noData("chunks");
  return { source: "chunks", samples, titles: [...new Set(samples.map((sample) => sample.title).filter((title) => title !== ""))], skipped: null };
}
