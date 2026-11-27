// 컨테이너 안에서 도는 크롤러 계약 확인. 서버가 실제로 쓰는 클라이언트 코드로 실제 크롤러를 부른다
// (요청 본문 · 응답 해석이 새 Crawl4AI 버전에서도 맞는지). check.sh 가 번들해 `node` 표준 입력으로 넣는다.
import { createWalkDeps } from "../../src/server/collect/crawler/client/index.js";

const base = "http://127.0.0.1:11235";
let violations = 0;

async function check(name: string, run: () => Promise<string>) {
  try {
    console.log(`check name=${name} status=ok detail=${await run()}`);
  } catch (error) {
    violations += 1;
    console.log(`check name=${name} status=violation detail=${(error as Error).message.replace(/\s+/g, " ").slice(0, 300)}`);
  }
}

await check("crawl-contract", async () => {
  const page = await createWalkDeps().fetchPage("https://example.com/");
  if (!/example domain/i.test(page.title)) throw new Error(`unexpected title "${page.title}"`);
  if (page.markdown.trim().length < 20) throw new Error(`markdown too short (${page.markdown.length})`);
  if (!Array.isArray(page.links)) throw new Error("links is not an array");
  return `title="${page.title}" markdown_chars=${page.markdown.length}`;
});

await check("crawl-requires-token", async () => {
  const response = await fetch(`${base}/crawl`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls: ["https://example.com/"] }) });
  if (response.status !== 401 && response.status !== 403) throw new Error(`unauthenticated /crawl answered ${response.status}`);
  return `http=${response.status}`;
});

await check("crawler-blocks-internal-address", async () => {
  const target = `http://127.0.0.1:${process.env.PORT ?? "18081"}/health`;
  try {
    const page = await createWalkDeps().fetchPage(target);
    throw new Error(`reached ${target}: ${page.markdown.slice(0, 80)}`);
  } catch (error) {
    const message = (error as Error).message;
    if (!/block|ssrf/i.test(message)) throw error;
    return "refused";
  }
});

process.exit(violations === 0 ? 0 : 1);
