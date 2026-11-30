import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const playwrightPath = process.env.PLAYWRIGHT_PATH || "playwright";
const { chromium } = require(playwrightPath);

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(root, rel);
  if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const started = Date.now();
try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return reg?.active?.state === "activated";
    },
    { timeout: 5000 },
  );
  const elapsed = Date.now() - started;
  if (elapsed > 5000) throw new Error(`service worker activated too late (${elapsed}ms)`);
  await page.getByRole("button", { name: "About these advisors" }).click();
  const close = page.locator("#aboutClose");
  await close.waitFor({ state: "visible", timeout: 2000 });
  const hit = await page.evaluate(() => {
    const el = document.getElementById("aboutClose");
    const sheet = document.getElementById("aboutSheet");
    const r = el.getBoundingClientRect();
    const inView = r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
    const point = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const full = (sheet?.innerText || "").includes("Charter Art. 4");
    return { inView, owned: point === el || el.contains(point), full, bottom: Math.round(r.bottom), vh: window.innerHeight };
  });
  if (!hit.inView || !hit.owned || !hit.full) {
    throw new Error(`About Close is not fully visible: ${JSON.stringify(hit)}`);
  }
  console.log(`smoke ok; service worker activated in ${elapsed}ms; Close visible at 390x844`);
} finally {
  await browser.close();
  server.close();
}
