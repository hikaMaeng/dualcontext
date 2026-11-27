// sample-chromium.html → sample-chromium.pdf (Chromium 인쇄, 실제 브라우저 · 오피스가 만드는 PDF 와 비슷한 글 조각 구성).
// 사용: HEADLESS_BROWSER_PLAYWRIGHT_ROOT="$(npm root -g)/playwright" node print_pdf.mjs <폴더>
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const dir = path.resolve(process.argv[2] ?? ".");
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT ?? "playwright");
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(path.join(dir, "sample-chromium.html")).href);
await page.pdf({ path: path.join(dir, "sample-chromium.pdf"), format: "A4", margin: { top: "2cm", bottom: "2cm", left: "2cm", right: "2cm" } });
await browser.close();
console.log(path.join(dir, "sample-chromium.pdf"));
