// 크롤 출처: 저장된 크롤 캐시(crawl_pages · crawl_chunks)의 페이지 제목과 장(마크다운 제목 줄). 근거 kind = title, ref = `<url>#<청크 번호>`.
// 크롤 캐시는 조사원 id 에 묶이므로 저장 전 새 초안(id 없음)은 표본이 없다. 프로필은 크롤을 새로 시작하지 않는다.
import { clip, excerptChars } from "../../../quote/index.js";
import { noData, type SampleSet, type SourceContext } from "../types.js";

/** 제목 목록 상한. */
const maxTitles = 50;
/** 표본 글 상한(문자). */
const textChars = 2000;

/** 마크다운 글에서 제목 줄(#)의 글만. */
export const headingsOf = (markdown: string) =>
  markdown
    .split(/\r?\n/)
    .map((line) => /^#{1,6}\s+(.+)$/.exec(line.trim())?.[1]?.trim())
    .filter((heading): heading is string => heading !== undefined && heading !== "");

export async function sampleCrawler(ctx: SourceContext, researcherId: number | null, n: number): Promise<SampleSet> {
  if (researcherId === null) return noData("titles");
  const pool = ctx.datasets.pool;
  const [chunks, pages] = await Promise.all([
    pool.query<{ url: string; title: string; idx: number; text: string }>(
      `select p.url, p.title, c.idx, left(c.text, $3) as text
         from crawl_chunks c join crawl_pages p on p.researcher_id = c.researcher_id and p.url = c.url
        where c.researcher_id = $1 order by md5(c.url || ':' || c.idx) limit $2`,
      [researcherId, n, textChars]
    ),
    pool.query<{ title: string; url: string }>(`select title, url from crawl_pages where researcher_id = $1 order by url limit $2`, [researcherId, maxTitles])
  ]);
  if (chunks.rows.length === 0) return noData("titles");
  const samples = chunks.rows.map((row) => {
    const headings = headingsOf(row.text);
    const title = row.title || row.url;
    return {
      evidence: { kind: "title" as const, ref: `${row.url}#${row.idx}`, excerpt: clip([title, ...headings].join(" › "), excerptChars) },
      title,
      text: row.text
    };
  });
  return { source: "titles", samples, titles: [...new Set(pages.rows.map((page) => page.title || page.url))], skipped: null };
}
