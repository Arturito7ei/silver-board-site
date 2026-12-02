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
const NEW_CACHE = "silver-board-shell-v10";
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

async function assertPublicLanding(page, label) {
  const leaked = [];
  page.on("request", (req) => {
    const url = req.url();
    if (req.method() !== "GET") leaked.push(`${req.method()} ${url}`);
    if (/plausible|google-analytics|googletagmanager|gtag|segment\.com/i.test(url)) leaked.push(url);
  });
  await page.goto(`http://public.test:${port}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#landingTitle", { timeout: 5000 });
  const title = await page.title();
  if (title !== "Silver Board - Your Dream Team in your pocket") {
    throw new Error(`${label}: title is ${JSON.stringify(title)}`);
  }
  const landingText = await page.locator("#landing").innerText();
  for (const needle of [
    "Put one decision on the table.",
    "Silver Board is an AI board of advisors.",
    "You state one decision. Named seats debate it. You get one verdict.",
    "Express your interest",
    "Beta / early access",
    "The seats are AI simulations inspired by public figures. They are not those people. They do not endorse this product.",
    "Watch a demo sitting",
    "Dalio",
    "Buffett",
    "Sun Tzu · 1",
    "Bezos",
    "Jensen Huang",
    "Elon Musk",
    "Sun Tzu · 2",
  ]) {
    if (!landingText.includes(needle)) throw new Error(`${label}: landing is missing ${JSON.stringify(needle)}`);
  }
  const keep = await page.evaluate(() => getComputedStyle(document.querySelector("#landingTitle .keep")).whiteSpace);
  if (keep !== "nowrap") throw new Error(`${label}: "in your pocket" is not kept together (${keep})`);
  if (/\/silver-board|sessions\/|Precedence/.test(landingText)) {
    throw new Error(`${label}: landing still shows developer copy`);
  }
  const sources = await page.evaluate(() => ({
    mp4: !!document.querySelector("video source[type='video/mp4']"),
    webm: !!document.querySelector("video source[type='video/webm']"),
    poster: document.querySelector("video")?.getAttribute("poster") || "",
    fallback: !!document.querySelector(".demo-fallback"),
  }));
  if (!sources.mp4 || !sources.webm || sources.poster !== "media/demo-poster.jpg" || !sources.fallback) {
    throw new Error(`${label}: demo media is incomplete: ${JSON.stringify(sources)}`);
  }
  const hiddenBits = await page.evaluate(() => {
    const visible = (id) => {
      const el = document.getElementById(id);
      if (!el) return false;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    return {
      settings: visible("settingsBtn"),
      apiKey: visible("settingsApiKey"),
      knowledge: visible("knowledgePane"),
      shell: visible("stage"),
      landing: visible("landing"),
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  });
  if (!hiddenBits.landing || hiddenBits.shell || hiddenBits.settings || hiddenBits.apiKey || hiddenBits.knowledge) {
    throw new Error(`${label}: public landing chrome is wrong: ${JSON.stringify(hiddenBits)}`);
  }
  if (hiddenBits.overflow) throw new Error(`${label}: landing overflows sideways`);
  await page.locator("[data-open=beta]").click();
  await page.waitForSelector("#beta[open]");
  const formShape = await page.evaluate(() => {
    const form = document.getElementById("waitlistForm");
    const shown = [...form.querySelectorAll("input, textarea, select")]
      .filter((el) => !el.closest(".hp"))
      .map((el) => ({
        name: el.name,
        type: el.type,
        required: el.required,
        auto: el.getAttribute("autocomplete"),
      }));
    const honey = form.querySelector("[name=company_website]");
    const trap = honey ? honey.closest(".hp") : null;
    const rect = trap ? trap.getBoundingClientRect() : null;
    return {
      shown,
      honey: trap ? { w: rect.width, h: rect.height, tab: honey.tabIndex } : null,
      removed: ["waitlistName", "waitlistRole", "waitlistCompany", "waitlistDecision"].filter((id) => document.getElementById(id)),
    };
  });
  const expectFields = [
    ["first_name", "text", "given-name"],
    ["last_name", "text", "family-name"],
    ["mobile", "tel", "tel"],
    ["email", "email", "email"],
    ["consent", "checkbox", null],
  ];
  const gotFields = formShape.shown.map((field) => `${field.name}:${field.type}:${field.auto}:${field.required}`).join(",");
  const wantFields = expectFields.map(([name, type, auto]) => `${name}:${type}:${auto}:true`).join(",");
  if (gotFields !== wantFields || formShape.removed.length) {
    throw new Error(`${label}: waitlist fields changed: ${JSON.stringify(formShape)}`);
  }
  if (!formShape.honey || formShape.honey.w > 2 || formShape.honey.h > 2) {
    throw new Error(`${label}: honeypot should stay hidden: ${JSON.stringify(formShape.honey)}`);
  }
  await page.waitForFunction(() => document.getElementById("waitlistForm")?.noValidate === true);
  await page.locator("#waitlistFirst").fill("Ada");
  await page.locator("#waitlistLast").fill("Lovelace");
  await page.locator("#waitlistMobile").fill("+41790000000");
  await page.locator("#waitlistEmail").fill("ada@example.com");
  await page.locator("#waitlistForm button[type=submit]").click();
  const blocked = ((await page.locator("#waitlistError").textContent()) || "").trim();
  if (!/tick the box to agree/i.test(blocked) || !/without that consent/i.test(blocked)) {
    throw new Error(`${label}: unticked consent did not show a clear error: ${blocked}`);
  }
  const earlyStatus = ((await page.locator("#waitlistStatus").textContent()) || "").trim();
  if (/not open yet|on the list|could not send/i.test(earlyStatus)) {
    throw new Error(`${label}: unticked consent still submitted: ${earlyStatus}`);
  }
  await page.locator("#waitlistConsent").check();
  const cleared = ((await page.locator("#waitlistError").textContent()) || "").trim();
  if (cleared) throw new Error(`${label}: consent error stayed after ticking: ${cleared}`);
  await page.locator("#waitlistForm button[type=submit]").click();
  const status = (await page.locator("#waitlistStatus").textContent()) || "";
  if (!/not open yet/i.test(status) || !/did not send/i.test(status)) {
    throw new Error(`${label}: placeholder form did not explain that nothing was sent: ${status}`);
  }
  if (leaked.length) throw new Error(`${label}: tracking or form POST ran while unset: ${leaked.join(", ")}`);
  await page.keyboard.press("Escape");
  await page.waitForSelector("#beta", { state: "hidden" });
  const betaFocus = await page.evaluate(() => document.activeElement?.getAttribute("data-open"));
  if (betaFocus !== "beta") throw new Error(`${label}: Esc did not return focus to Beta / early access (${betaFocus})`);

  await page.locator("[data-open=interest]").click();
  await page.waitForSelector("#interest[open]");
  const interestShape = await page.evaluate(() => {
    const form = document.getElementById("interestForm");
    const shown = [...form.querySelectorAll("input, textarea, select")]
      .filter((el) => !el.closest(".hp"))
      .map((el) => `${el.name}:${el.type}:${el.getAttribute("autocomplete")}:${el.required}`);
    const consent = document.querySelector("#interestConsent + .consent-copy, label[for=interestConsent]")?.textContent || "";
    const legal = document.querySelector("#interest .legal-line")?.textContent || "";
    const honey = form.querySelector("[name=company_website]");
    const trap = honey ? honey.closest(".hp") : null;
    const rect = trap ? trap.getBoundingClientRect() : null;
    const dialog = document.getElementById("interest").getBoundingClientRect();
    return {
      shown: shown.join(","),
      consent,
      legal,
      honey: trap ? { w: rect.width, h: rect.height } : null,
      dialogTop: dialog.top,
      dialogBottom: dialog.bottom,
      dialogWidth: dialog.width,
      innerHeight: window.innerHeight,
      innerWidth: window.innerWidth,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  });
  const wantInterest = [
    "first_name:text:given-name:true",
    "last_name:text:family-name:true",
    "mobile:tel:tel:true",
    "email:email:email:true",
    "interest_type:select-one:null:true",
    "consent:checkbox:null:true",
  ].join(",");
  if (interestShape.shown !== wantInterest) {
    throw new Error(`${label}: interest fields changed: ${interestShape.shown}`);
  }
  if (!interestShape.consent.includes("to contact me about that interest only") || !interestShape.consent.includes("I do not agree to join the beta list.")) {
    throw new Error(`${label}: interest consent text changed`);
  }
  if (interestShape.consent.includes("add me to the Silver Board waitlist")) {
    throw new Error(`${label}: interest form is using the waitlist consent`);
  }
  if (!interestShape.legal.includes("Read the Privacy notice and the Terms.")) {
    throw new Error(`${label}: interest form is missing the privacy and terms line: ${interestShape.legal}`);
  }
  if (!interestShape.honey || interestShape.honey.w > 2 || interestShape.honey.h > 2) {
    throw new Error(`${label}: interest honeypot should stay hidden`);
  }
  if (interestShape.overflow) throw new Error(`${label}: interest sheet overflows sideways`);
  const phone = interestShape.innerWidth < 700;
  if (phone && interestShape.dialogBottom < interestShape.innerHeight - 8) {
    throw new Error(`${label}: phone interest form should sit on the bottom edge`);
  }
  if (!phone && interestShape.dialogTop < 24) {
    throw new Error(`${label}: wide interest form should be a centered modal`);
  }
  await page.keyboard.press("Tab");
  const trapped = await page.evaluate(() => document.getElementById("interest").contains(document.activeElement));
  if (!trapped) throw new Error(`${label}: Tab left the interest dialog`);
  await page.locator("#interestFirst").fill("Ada");
  await page.locator("#interestLast").fill("Lovelace");
  await page.locator("#interestMobile").fill("+41790000000");
  await page.locator("#interestEmail").fill("ada@example.com");
  await page.locator("#interestType").selectOption("investor");
  await page.locator("#interestForm button[type=submit]").click();
  const interestBlocked = ((await page.locator("#interestError").textContent()) || "").trim();
  if (!/tick the box to agree/i.test(interestBlocked) || !/without that consent/i.test(interestBlocked)) {
    throw new Error(`${label}: unticked interest consent did not show a clear error: ${interestBlocked}`);
  }
  await page.locator("#interestConsent").check();
  await page.locator("#interestForm button[type=submit]").click();
  const interestStatus = (await page.locator("#interestStatus").textContent()) || "";
  if (!/not open yet/i.test(interestStatus) || !/did not send/i.test(interestStatus)) {
    throw new Error(`${label}: placeholder interest form did not explain that nothing was sent: ${interestStatus}`);
  }
  if (leaked.length) throw new Error(`${label}: tracking or form POST ran while unset: ${leaked.join(", ")}`);
  await page.keyboard.press("Escape");
  await page.waitForSelector("#interest", { state: "hidden" });
  const interestFocus = await page.evaluate(() => document.activeElement?.getAttribute("data-open"));
  if (interestFocus !== "interest") throw new Error(`${label}: Esc did not return focus to Express your interest (${interestFocus})`);

  await page.waitForFunction(() => document.querySelectorAll(".seat").length >= 7, { timeout: 8000 });
  await page.locator("#watchDemo").click();
  await page.waitForSelector("#landing", { state: "hidden", timeout: 5000 });
  await page.waitForSelector(".seat.speaking", { state: "visible", timeout: 8000 });
  const settingsAfter = await page.locator("#settingsBtn").isVisible();
  if (settingsAfter) throw new Error(`${label}: settings stayed visible after the demo opened`);
  await assertDefaultTable(page, `${label} demo`);
  await assertSpeakingMouth(page, `${label} demo`);
}

async function assertTerms(page, label) {
  await page.goto(`${origin}/terms.html`, { waitUntil: "domcontentloaded" });
  const text = await page.locator("body").innerText();
  const html = await page.content();
  for (const needle of [
    "Draft, pending legal review",
    "to the maximum extent permitted by applicable law",
    "to the extent permitted by law",
    "Code of Obligations, Article 100",
    "intent or gross negligence",
    "death or personal injury",
    "entertainment and informational purposes only",
    "not financial, investment, legal, tax, or other professional advice",
    "AI-generated simulations inspired by public figures",
    "not affiliated with, endorsed by, or sponsored by",
    "governed by Swiss law",
    "[OPERATOR_NAME]",
    "[ADDRESS]",
    "[CONTACT_EMAIL]",
    "[RETENTION]",
    "[FORM_PROCESSOR]",
    "Privacy notice",
    "withdraw your consent",
  ]) {
    if (!text.includes(needle)) throw new Error(`${label}: terms page is missing "${needle}"`);
  }
  if (!html.includes("<!-- Draft, pending legal review -->")) {
    throw new Error(`${label}: terms page is missing the draft HTML comment`);
  }
  if (/fictional/i.test(text)) throw new Error(`${label}: terms page must not call the personas fictional`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  if (overflow) throw new Error(`${label}: terms page overflows sideways`);
  const back = page.locator("footer a[href='index.html']");
  if (!(await back.isVisible())) throw new Error(`${label}: terms page is missing the footer link home`);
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
  const layoutPage = await browser.newPage({ viewport: { width: 430, height: 932 }, hasTouch: true, isMobile: true });
  try {
    await layoutPage.emulateMedia({ reducedMotion: "reduce" });
    await layoutPage.goto(`http://public.test:${port}/`, { waitUntil: "domcontentloaded" });
    await layoutPage.waitForSelector("#landingTitle");
    const reduced = await layoutPage.evaluate(() => {
      const video = document.querySelector(".demo-video");
      const fallback = document.querySelector(".demo-fallback");
      return {
        video: getComputedStyle(video).display,
        fallback: getComputedStyle(fallback).display,
        paused: video.paused,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      };
    });
    if (reduced.video !== "none" || reduced.fallback === "none" || !reduced.paused) {
      throw new Error(`430 reduced-motion landing should show the still: ${JSON.stringify(reduced)}`);
    }
    if (reduced.overflow) throw new Error("430 reduced-motion landing overflows sideways");
    await layoutPage.locator("[data-open=interest]").click();
    await layoutPage.waitForSelector("#interest[open]");
    const sheet = await layoutPage.evaluate(() => {
      const box = document.getElementById("interest").getBoundingClientRect();
      return {
        top: box.top,
        bottom: box.bottom,
        width: box.width,
        height: window.innerHeight,
        innerWidth: window.innerWidth,
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    if (sheet.bottom < sheet.height - 8 || sheet.width < sheet.innerWidth - 2 || sheet.overflow) {
      throw new Error(`430 interest form should be a bottom sheet: ${JSON.stringify(sheet)}`);
    }
    await layoutPage.keyboard.press("Escape");
    await layoutPage.waitForSelector("#interest", { state: "hidden" });
    await layoutPage.setViewportSize({ width: 900, height: 1100 });
    const wide = await layoutPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    if (wide) throw new Error("900 landing overflows sideways");
    await layoutPage.locator("[data-open=interest]").click();
    await layoutPage.waitForSelector("#interest[open]");
    const modal = await layoutPage.evaluate(() => {
      const box = document.getElementById("interest").getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, height: window.innerHeight, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
    });
    if (modal.top < 24 || modal.bottom > modal.height - 8 || modal.overflow) {
      throw new Error(`900 interest form should be a centered modal: ${JSON.stringify(modal)}`);
    }
    console.log("smoke ok; 430 reduced-motion still and 900 modal");
  } finally {
    await layoutPage.close();
  }
  const publicViews = [
    ["390x844 public", 390, 844, true],
    ["884x1104 public", 884, 1104, false],
    ["1440x900 public", 1440, 900, false],
  ];
  for (const [label, width, height, mobile] of publicViews) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      isMobile: mobile,
    });
    try {
      await assertPublicLanding(page, label);
      console.log(`smoke ok; public landing ${label}`);
    } finally {
      await page.close();
    }
  }
  const upgradePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await assertTerms(upgradePage, "390x844 terms");
    await upgradePage.setViewportSize({ width: 900, height: 1100 });
    await assertTerms(upgradePage, "900x1100 terms");
    await upgradePage.setViewportSize({ width: 1440, height: 900 });
    await assertTerms(upgradePage, "1440x900 terms");
    console.log("smoke ok; terms page at 390, 900, and 1440");
    await upgradePage.setViewportSize({ width: 390, height: 844 });
    await assertUpgrade(upgradePage);
    console.log(`smoke ok; ${OLD_CACHE} replaced by ${NEW_CACHE} without hanging`);
  } finally {
    await upgradePage.close();
  }
} finally {
  await browser.close();
  server.close();
}
