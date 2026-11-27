// 벡터 데이터(데이터셋) 출처: 활성 빌드의 청크 표본(datasets/search 의 sampleChunks, 담당 D). 근거 ref = 청크 행 id.
import { DatasetNotReady } from "../../../../datasets/search/index.js";
import { clip, excerptChars } from "../../../quote/index.js";
import { noData, type SampleSet, type SourceContext } from "../types.js";

export async function sampleDataset(ctx: SourceContext, datasetId: number, n: number): Promise<SampleSet> {
  let chunks: Awaited<ReturnType<Pick<SourceContext, "sampleChunks">["sampleChunks"]>>;
  try {
    chunks = await ctx.sampleChunks(ctx.datasets, datasetId, n);
  } catch (error) {
    // 빌드가 없거나 준비되지 않은 데이터셋은 표본이 없다(오류가 아니라 건너뜀).
    if (error instanceof DatasetNotReady) return noData("chunks");
    throw error;
  }
  if (chunks.length === 0) return noData("chunks");
  const samples = chunks.map((chunk) => ({
    evidence: { kind: "chunk" as const, ref: String(chunk.id), excerpt: clip(chunk.title ? `${chunk.title} — ${chunk.body}` : chunk.body, excerptChars) },
    title: chunk.title,
    text: chunk.body
  }));
  return { source: "chunks", samples, titles: [...new Set(chunks.map((chunk) => chunk.title).filter((title) => title !== ""))], skipped: null };
}
