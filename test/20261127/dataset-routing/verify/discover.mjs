import { createRequire } from "node:module";
const require = createRequire(`${process.env.PWROOT}/package.json`);
const { chromium } = require(process.env.PWROOT);
const [origin, hash, ...clicks] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 1200 }, locale: "ko-KR" });
await page.goto(`${origin}/${hash}`);
await page.waitForTimeout(1500);
for (const c of clicks) { const [kind, ...rest] = c.split(":"); const v = rest.join(":");
  if (kind === "tid") await page.getByTestId(v).click(); else if (kind === "sel") { const [tid, val] = v.split("="); await page.getByTestId(tid).selectOption(val); } else if (kind === "btn") await page.getByRole("button", { name: v }).first().click(); else if (kind === "tab") await page.getByRole("tab", { name: v }).click();
  await page.waitForTimeout(800); }
console.log(page.url());
console.log(await page.locator("main").ariaSnapshot());
await browser.close();
