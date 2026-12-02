import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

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

function localFile(urlPath) {
  if (urlPath === "/api/seats") return "data/seats.json";
  if (urlPath === "/api/sessions") return "data/sessions.json";
  const session = urlPath.match(/^\/api\/sessions\/([^/]+)$/);
  if (session) return `data/sessions/${session[1]}.json`;
  let rel = urlPath;
  if (rel.endsWith("/")) rel += "index.html";
  return rel.replace(/^\//, "");
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const rel = localFile(decodeURIComponent(url.pathname));
  const file = path.resolve(root, rel);
  if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  res.writeHead(200, {
    "content-type": types[path.extname(file)] || "application/octet-stream",
    "cache-control": "no-store",
  });
  fs.createReadStream(file).pipe(res);
});

const OLD_CACHE = "silver-board-shell-v3";
const NEW_CACHE = "silver-board-shell-v7";
const OLD_SW = `
const CACHE = ${JSON.stringify(OLD_CACHE)};
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.put("./old-shell", new Response("old"))).then(() => self.skipWaiting()),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
`;

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const origin = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--no-sandbox"],
});

function bustOpacityScript() {
  const bust = document.querySelector(".seat:not(.speaking) .bust.has-art") || document.querySelector(".bust.has-art");
  if (!bust) return null;
  const opacity = (name) => {
    const img = bust.querySelector(`img.${name}`);
    return img ? Number(getComputedStyle(img).opacity) : null;
  };
  return {
    shape: bust.dataset.shape || "",
    base: opacity("base"),
    open: opacity("open"),
    mid: opacity("mid"),
    blink: opacity("blink"),
  };
}

async function assertDefaultTable(page, label) {
  await page.waitForFunction(() => document.querySelectorAll("#seats .seat").length >= 7, { timeout: 8000 });
  const got = await page.evaluate(() =>
    [...document.querySelectorAll("#seats .seat")].map((el) => ({
      key: el.dataset.key || "",
      id: el.id,
      name: el.querySelector(".nameplate b")?.textContent || "",
      src: el.querySelector("img.base")?.getAttribute("src") || "",
    })),
  );
  const keys = got.map((seat) => seat.key);
  const expect = ["buffett", "suntzu", "bezos", "dalio", "jensen", "musk", "suntzu"];
  if (keys.join(",") !== expect.join(",")) {
    throw new Error(`${label}: default seats ${keys.join(",")} !== ${expect.join(",")}`);
  }
  const ids = got.map((seat) => seat.id);
  if (new Set(ids).size !== ids.length) throw new Error(`${label}: duplicate DOM ids ${ids.join(",")}`);
  const sun = got.filter((seat) => seat.key === "suntzu");
  if (sun.length !== 2 || sun.some((seat) => !seat.src.includes("avatars/suntzu-base.webp"))) {
    throw new Error(`${label}: Sun Tzu should sit twice with the same avatar: ${JSON.stringify(sun)}`);
  }
  for (const name of ["Warren Buffett", "Sun Tzu", "Jeff Bezos", "Ray Dalio", "Jensen Huang", "Elon Musk"]) {
    if (!got.some((seat) => seat.name === name)) throw new Error(`${label}: missing name ${name}`);
  }
}

async function assertIdleEyesOpen(page, label) {
  await page.waitForFunction(() => document.querySelectorAll(".bust.has-art").length >= 7, { timeout: 8000 });
  const idle = await page.evaluate(bustOpacityScript);
  const hidden = (value) => value != null && value <= 0.05;
  if (!idle || idle.shape !== "base" || !(idle.base >= 0.95) || !hidden(idle.blink) || !hidden(idle.open) || !hidden(idle.mid)) {
    throw new Error(`${label}: idle seat should rest with eyes open (base only): ${JSON.stringify(idle)}`);
  }
}

async function playDemo(page) {
  await page.evaluate(async () => {
    const data = await fetch("/api/sessions/2026-10-22-example-strengths-augmented-board").then((res) => res.json());
    enqueueEvents(data.events || [], true);
  });
}

async function assertSpeakingMouth(page, label) {
  await page.waitForSelector(".seat.speaking .bust", { timeout: 8000 });
  const seen = await page.evaluate(async () => {
    const shapes = new Set();
    let mouthVisible = false;
    let samples = 0;
    let bad = 0;
    let example = null;
    const start = performance.now();
    while (performance.now() - start < 1200) {
      const bust = document.querySelector(".seat.speaking .bust");
      if (!bust) break;
      const shape = bust.dataset.shape || "base";
      shapes.add(shape);
      const opacity = (name) => {
        const img = bust.querySelector(`img.${name}`);
        return img ? Number(getComputedStyle(img).opacity) : 0;
      };
      const frames = {
        base: opacity("base"),
        open: opacity("open"),
        mid: opacity("mid"),
        blink: opacity("blink"),
      };
      const full = Object.values(frames).filter((value) => value >= 0.99).length;
      const partial = Object.values(frames).some((value) => value > 0.02 && value < 0.98);
      samples += 1;
      if (full !== 1 || partial) {
        bad += 1;
        example = example || { shape, frames };
      }
      if ((shape === "open" || shape === "mid") && frames[shape] >= 0.99 && frames.blink <= 0.01) mouthVisible = true;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return {
      shapes: [...shapes],
      mouthVisible,
      samples,
      bad,
      example,
      speaking: !!document.querySelector(".seat.speaking"),
    };
  });
  if (!seen.speaking) throw new Error(`${label}: speaking state never became active`);
  if (!seen.mouthVisible || seen.bad) {
    throw new Error(`${label}: speaking seat must show one fully visible mouth frame at every sample: ${JSON.stringify(seen)}`);
  }
}

async function assertReducedMotionStill(page, label) {
  const streamStarted = page.waitForRequest((req) => req.url().includes("/api/stream/"), { timeout: 8000 });
  await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelectorAll(".bust.has-art").length >= 7, { timeout: 8000 });
  await streamStarted;
  await assertIdleEyesOpen(page, label);
  await playDemo(page);
  await page.waitForSelector(".seat.speaking", { timeout: 8000 });
  const seen = await page.evaluate(async () => {
    const shapes = new Set();
    const start = performance.now();
    while (performance.now() - start < 700) {
      const bust = document.querySelector(".seat.speaking .bust");
      if (bust) shapes.add(bust.dataset.shape || "base");
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const blink = document.querySelector(".seat.speaking .bust img.blink");
    return { shapes: [...shapes], blink: blink ? Number(getComputedStyle(blink).opacity) : null };
  });
  if (seen.shapes.some((shape) => shape !== "base") || !(seen.blink <= 0.05)) {
    throw new Error(`${label}: reduced motion should keep eyes open and still: ${JSON.stringify(seen)}`);
  }
}

async function assertPopulated(page, label) {
  const started = Date.now();
  const streamStarted = page.waitForRequest((req) => req.url().includes("/api/stream/"), { timeout: 8000 });
  await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return reg?.active?.state === "activated";
    },
    { timeout: 5000 },
  );
  if (Date.now() - started > 5000) throw new Error(`${label}: service worker activated too late`);
  await page.waitForFunction(() => document.querySelectorAll(".seat").length >= 7, { timeout: 5000 });
  await streamStarted;
  await assertDefaultTable(page, label);
  await assertIdleEyesOpen(page, label);
  await playDemo(page);
  await assertSpeakingMouth(page, label);
  await page.getByRole("button", { name: "About these advisors" }).click();
  const close = page.locator("#aboutClose");
  await close.waitFor({ state: "visible", timeout: 2000 });
  const hit = await page.evaluate(() => {
    const el = document.getElementById("aboutClose");
    const sheet = document.getElementById("aboutSheet");
    const r = el.getBoundingClientRect();
    const inView = r.width > 0 && r.height >= 44 && r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
    const point = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const full = (sheet?.innerText || "").includes("Charter Art. 4");
    const header = document.querySelector(".topbar");
    const seats = document.getElementById("seats");
    const headerZ = Number(getComputedStyle(header).zIndex);
    const seatsZ = Number(getComputedStyle(seats).zIndex);
    return { inView, owned: point === el || el.contains(point), full, headerZ, seatsZ };
  });
  if (!hit.inView || !hit.owned || !hit.full) {
    throw new Error(`${label}: About Close is not fully visible: ${JSON.stringify(hit)}`);
  }
  if (!(hit.headerZ >= 80) || (Number.isFinite(hit.seatsZ) && !(hit.headerZ > hit.seatsZ))) {
    throw new Error(`${label}: header z-index ${hit.headerZ} is not above the seat row ${hit.seatsZ}`);
  }
  await page.keyboard.press("Escape");
  const focusBack = await page.evaluate(() => document.activeElement?.id);
  if (focusBack !== "aboutAdvisors") throw new Error(`${label}: focus did not return to the info button`);
}

async function assertUpgrade(page) {
  await page.route("**/sw.js", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: OLD_SW }),
  );
  await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    async (oldName) => {
      const reg = await navigator.serviceWorker.getRegistration();
      const names = await caches.keys();
      return reg?.active?.state === "activated" && names.includes(oldName);
    },
    OLD_CACHE,
    { timeout: 5000 },
  );
  await page.unroute("**/sw.js");
  const upgraded = page.waitForFunction(
    async (names) => {
      const reg = await navigator.serviceWorker.getRegistration();
      const keys = await caches.keys();
      return reg?.active?.state === "activated" && keys.includes(names.newName) && !keys.includes(names.oldName);
    },
    { oldName: OLD_CACHE, newName: NEW_CACHE },
    { timeout: 8000 },
  );
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg.update();
  });
  await upgraded;
  await page.reload({ waitUntil: "domcontentloaded", timeout: 5000 });
  await page.waitForFunction(() => document.querySelectorAll(".seat").length >= 7, { timeout: 5000 });
}

try {
  const viewports = [
    ["390x844", 390, 844, true],
    ["884x1104", 884, 1104, false],
    ["1440x900", 1440, 900, false],
  ];
  for (const [label, width, height, mobile] of viewports) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      isMobile: mobile,
    });
    try {
      await assertPopulated(page, label);
      console.log(`smoke ok; populated ${label}; About Close visible`);
    } finally {
      await page.close();
    }
  }
  const stillPage = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await stillPage.emulateMedia({ reducedMotion: "reduce" });
    await assertReducedMotionStill(stillPage, "390x844 reduced-motion");
    console.log("smoke ok; reduced motion keeps the speaking seat still with eyes open");
  } finally {
    await stillPage.close();
  }
  const upgradePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await assertUpgrade(upgradePage);
    console.log(`smoke ok; ${OLD_CACHE} replaced by ${NEW_CACHE} without hanging`);
  } finally {
    await upgradePage.close();
  }
} finally {
  await browser.close();
  server.close();
}
