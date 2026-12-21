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
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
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
  if (url.pathname === "/home") {
    res.writeHead(301, { location: "/home/" });
    res.end();
    return;
  }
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
const NEW_CACHE = "silver-board-shell-v19";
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
  args: ["--no-sandbox", "--host-resolver-rules=MAP public.test 127.0.0.1"],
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
  const expect = ["musk", "bezos", "buffett", "dalio", "suntzu", "tesla", "aurelius"];
  if (keys.join(",") !== expect.join(",")) {
    throw new Error(`${label}: default seats ${keys.join(",")} !== ${expect.join(",")}`);
  }
  const ids = got.map((seat) => seat.id);
  if (new Set(ids).size !== ids.length) throw new Error(`${label}: duplicate DOM ids ${ids.join(",")}`);
  const sun = got.filter((seat) => seat.key === "suntzu");
  if (sun.length !== 1 || !sun[0].src.includes("avatars/suntzu-base.webp")) {
    throw new Error(`${label}: Sun Tzu should sit once with the suntzu avatar: ${JSON.stringify(sun)}`);
  }
  for (const name of ["Elon Musk", "Jeff Bezos", "Warren Buffett", "Ray Dalio", "Sun Tzu", "Nikola Tesla", "Marcus Aurelius"]) {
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

async function assertPublicRoot(page, label) {
  await page.goto(`http://public.test:${port}/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelectorAll("#seats .seat").length >= 7, { timeout: 8000 });
  if (await page.locator("#landing").count()) throw new Error(`${label}: root still has a landing overlay`);
  if (await page.locator("#waitlistForm").count()) throw new Error(`${label}: root still has the waitlist form`);
  const title = await page.title();
  if (title !== "Silver Board · 7Ei") throw new Error(`${label}: root title is ${JSON.stringify(title)}`);
  const join = page.locator("#topbarWaitlist");
  const href = await join.getAttribute("href");
  if (href !== "./home/") throw new Error(`${label}: join link is ${href}`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  if (overflow) throw new Error(`${label}: root overflows sideways`);
  await assertDefaultTable(page, label);
  if (label.startsWith("390")) {
    await page.waitForSelector(".seat.speaking", { state: "visible", timeout: 8000 });
    await assertSpeakingMouth(page, label);
  }
}

const SIGNUP_URL = "https://silver-board-signup.vercel.app/api/signup";

function assertSignupBody(label, entry, expected) {
  if (!entry) throw new Error(`${label}: signup request was not sent`);
  if (entry.method !== "POST") throw new Error(`${label}: signup method ${entry.method}`);
  if (!/application\/x-www-form-urlencoded/i.test(entry.contentType)) {
    throw new Error(`${label}: signup content type ${entry.contentType}`);
  }
  const params = new URLSearchParams(entry.body);
  const keys = Object.keys(expected);
  for (const key of keys) {
    if (!params.has(key)) throw new Error(`${label}: signup body missing ${key}: ${entry.body}`);
    if (params.get(key) !== expected[key]) throw new Error(`${label}: signup ${key} is ${JSON.stringify(params.get(key))}`);
  }
  for (const key of params.keys()) {
    if (!keys.includes(key)) throw new Error(`${label}: signup has extra field ${key}`);
  }
}

async function messageFits(page, id, dialogId) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.locator(`#${id}`).evaluate((el, sheetId) => {
    const text = el.getBoundingClientRect();
    const dialog = document.getElementById(sheetId).getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      text: (el.textContent || "").trim(),
      overflow: el.scrollWidth > el.clientWidth + 1,
      outside: text.width > 0 && (text.left < dialog.left - 1 || text.right > dialog.right + 1),
      clipped: text.width > 0 && (text.top < dialog.top - 1 || text.bottom > dialog.bottom + 1),
      hidden: style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0,
      pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  }, dialogId);
}

async function assertHome(page, label) {
  const leaked = [];
  const signups = [];
  page.on("request", (req) => {
    const url = req.url().split("?")[0];
    if (req.method() !== "GET" && url !== SIGNUP_URL) leaked.push(`${req.method()} ${req.url()}`);
    if (/plausible|google-analytics|googletagmanager|gtag|segment\.com/i.test(req.url())) leaked.push(req.url());
  });
  await page.route(SIGNUP_URL, async (route) => {
    const request = route.request();
    const body = request.postData() || "";
    signups.push({
      method: request.method(),
      contentType: request.headers()["content-type"] || "",
      body,
    });
    const interest = /(^|&)form=interest(&|$)/.test(body);
    const status = interest ? 429 : 200;
    await route.fulfill({
      status,
      headers: {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
      },
      body: JSON.stringify({ ok: status === 200 }),
    });
  });
  const response = await page.goto(`http://public.test:${port}/home`, { waitUntil: "domcontentloaded" });
  if (!page.url().endsWith("/home/")) throw new Error(`${label}: /home did not redirect to /home/ (${page.url()})`);
  if (response && response.status() >= 400) throw new Error(`${label}: home status ${response.status()}`);
  await page.waitForSelector("#landingTitle");
  const title = await page.title();
  if (title !== "Silver Board - Your Dream Team in your pocket") throw new Error(`${label}: home title ${JSON.stringify(title)}`);
  const text = await page.locator("#landing").innerText();
  for (const needle of [
    "Silver Board",
    "Your Dream Team in your pocket",
    "Create your ideal board of advisors with the principles and methods of the greatest minds, dead or alive, fictional or real.",
    "You get one Signal (for example PROCEED WITH CONDITIONS). Advice only. You decide.",
    "The demo and beta version. There is no price.",
    "Planned. No price published.",
    "Not available. It may come later.",
    "Pricing is not public yet.",
    "Human override is absolute.",
    "Cite. Ledger. Distill. We use public or licensed sources only.",
    "Watch the demo sitting",
    "Sun Tzu",
    "Nikola Tesla",
    "Marcus Aurelius",
    "Elon Musk",
  ]) {
    if (!text.includes(needle)) throw new Error(`${label}: home is missing ${JSON.stringify(needle)}`);
  }
  const betaCopy = await page.locator("#beta").textContent();
  for (const banned of ["[BATCH_SIZE]", "[START_DATE]", "Batch size:", "Start date:", "No number is set."]) {
    if (betaCopy.includes(banned)) throw new Error(`${label}: beta form still has ${JSON.stringify(banned)}`);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  if (overflow) throw new Error(`${label}: home overflows sideways`);
  const demoHref = await page.locator("footer a").last().getAttribute("href");
  if (demoHref !== "../") throw new Error(`${label}: demo link is ${demoHref}`);
  await page.locator("[data-open=beta]").first().click();
  await page.waitForSelector("#beta[open]");
  await page.locator("#waitlistFirst").fill("Ada");
  await page.locator("#waitlistLast").fill("Lovelace");
  await page.locator("#waitlistMobile").fill("+41790000000");
  await page.locator("#waitlistEmail").fill("ada@example.com");
  await page.locator("#waitlistForm button[type=submit]").click();
  const blocked = ((await page.locator("#waitlistError").textContent()) || "").trim();
  if (!/tick the box to agree/i.test(blocked)) throw new Error(`${label}: beta consent was not required: ${blocked}`);
  await page.locator("#waitlistConsent").check();
  await page.locator("#waitlistForm button[type=submit]").click();
  await page.waitForFunction(() => {
    const button = document.querySelector("#waitlistForm button[type=submit]");
    const status = document.getElementById("waitlistStatus");
    const error = document.getElementById("waitlistError");
    return button && !button.disabled && button.getAttribute("aria-busy") !== "true"
      && /on the list/i.test(status?.textContent || "")
      && !(error?.textContent || "").trim();
  });
  const betaFit = await messageFits(page, "waitlistStatus", "beta");
  if (betaFit.overflow || betaFit.outside || betaFit.clipped || betaFit.hidden || betaFit.pageOverflow) {
    throw new Error(`${label}: beta success message does not fit: ${JSON.stringify(betaFit)}`);
  }
  assertSignupBody(label, signups.find((entry) => /(^|&)form=beta(&|$)/.test(entry.body)), {
    form: "beta",
    first_name: "Ada",
    last_name: "Lovelace",
    mobile: "+41790000000",
    email: "ada@example.com",
    consent: "yes",
  });
  await page.keyboard.press("Escape");
  await page.waitForSelector("#beta", { state: "hidden" });
  await page.locator(".tier [data-open=interest]").click();
  await page.waitForSelector("#interest[open]");
  const shape = await page.evaluate(() => {
    const box = document.getElementById("interest").getBoundingClientRect();
    const shown = [...document.querySelectorAll("#interestForm input, #interestForm select")]
      .filter((el) => !el.closest(".hp"))
      .map((el) => `${el.name}:${el.type}:${el.required}`)
      .join(",");
    return {
      shown,
      top: box.top,
      bottom: box.bottom,
      width: box.width,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      type: document.getElementById("interestType").value,
    };
  });
  if (!shape.shown.includes("interest_type:select-one:true") || !shape.shown.includes("consent:checkbox:true")) {
    throw new Error(`${label}: interest fields changed: ${shape.shown}`);
  }
  if (shape.type) throw new Error(`${label}: Full Board preselected an interest type (${shape.type})`);
  if (shape.overflow) throw new Error(`${label}: open interest form overflows sideways`);
  if (shape.innerWidth < 700) {
    if (shape.bottom < shape.innerHeight - 8 || shape.width < shape.innerWidth - 2) {
      throw new Error(`${label}: interest form should be a bottom sheet: ${JSON.stringify(shape)}`);
    }
  } else if (shape.top < 24) {
    throw new Error(`${label}: interest form should be a centered modal: ${JSON.stringify(shape)}`);
  }
  await page.locator("#interestFirst").fill("Ada");
  await page.locator("#interestLast").fill("Lovelace");
  await page.locator("#interestMobile").fill("+41790000000");
  await page.locator("#interestEmail").fill("ada@example.com");
  await page.locator("#interestType").selectOption("partner");
  await page.locator("#interestConsent").check();
  await page.locator("#interestForm button[type=submit]").click();
  await page.waitForFunction(() => {
    const button = document.querySelector("#interestForm button[type=submit]");
    const error = document.getElementById("interestError");
    const status = document.getElementById("interestStatus");
    return button && !button.disabled && button.getAttribute("aria-busy") !== "true"
      && /too many attempts/i.test(error?.textContent || "")
      && !(status?.textContent || "").trim();
  });
  const interestFit = await messageFits(page, "interestError", "interest");
  if (interestFit.overflow || interestFit.outside || interestFit.clipped || interestFit.hidden || interestFit.pageOverflow) {
    throw new Error(`${label}: interest error message does not fit: ${JSON.stringify(interestFit)}`);
  }
  assertSignupBody(label, signups.find((entry) => /(^|&)form=interest(&|$)/.test(entry.body)), {
    form: "interest",
    first_name: "Ada",
    last_name: "Lovelace",
    mobile: "+41790000000",
    email: "ada@example.com",
    interest_type: "partner",
    consent: "yes",
  });
  if (leaked.length) throw new Error(`${label}: home sent an unexpected request: ${leaked.join(", ")}`);
  await page.keyboard.press("Escape");
  const focus = await page.evaluate(() => document.activeElement?.getAttribute("data-open"));
  if (focus !== "interest") throw new Error(`${label}: Esc did not return focus to the tier interest button (${focus})`);
}

async function assertHomeStill(page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`http://public.test:${port}/home/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".demo-fallback");
  const reduced = await page.evaluate(() => ({
    video: getComputedStyle(document.querySelector(".demo-video")).display,
    fallback: getComputedStyle(document.querySelector(".demo-fallback")).display,
    paused: document.querySelector(".demo-video").paused,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  }));
  if (reduced.video !== "none" || reduced.fallback === "none" || !reduced.paused || reduced.overflow) {
    throw new Error(`home reduced motion should show the still: ${JSON.stringify(reduced)}`);
  }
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
  const publicViews = [
    ["390x844 public", 390, 844, true],
    ["430x932 public", 430, 932, true],
    ["900x1100 public", 900, 1100, false],
    ["1440x900 public", 1440, 900, false],
  ];
  for (const [label, width, height, mobile] of publicViews) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      isMobile: mobile,
    });
    try {
      await assertPublicRoot(page, label);
      console.log(`smoke ok; public root ${label}`);
      await assertHome(page, label);
      console.log(`smoke ok; home ${label}`);
    } finally {
      await page.close();
    }
  }
  const homeStill = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await assertHomeStill(homeStill);
    await homeStill.goto(`${origin}/terms.html`, { waitUntil: "domcontentloaded" });
    const terms = await homeStill.locator("body").innerText();
    if (!terms.includes("Privacy notice") || !terms.includes("The operator of this site is 7Ei, Zug.")) {
      throw new Error("terms page is missing its notice");
    }
    const back = await homeStill.locator("footer a[href='index.html']").getAttribute("href");
    if (back !== "index.html") throw new Error("terms page does not link back to the demo");
    const termsOverflow = await homeStill.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    if (termsOverflow) throw new Error("terms page overflows sideways");
    console.log("smoke ok; home reduced-motion still and terms link home");
  } finally {
    await homeStill.close();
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
