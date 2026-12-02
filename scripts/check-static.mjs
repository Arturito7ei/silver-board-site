import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const errors = [];

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function isFile(rel) {
  const abs = path.resolve(root, rel);
  const relToRoot = path.relative(root, abs);
  if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) return false;
  return fs.existsSync(abs) && fs.statSync(abs).isFile();
}

function checkManifest() {
  const rel = "manifest.webmanifest";
  let manifest;
  try {
    manifest = JSON.parse(read(rel));
  } catch (err) {
    errors.push(`manifest.webmanifest is not valid JSON (${err.message})`);
    return;
  }
  for (const key of ["name", "short_name", "start_url", "display"]) {
    if (typeof manifest[key] !== "string" || manifest[key].trim() === "") {
      errors.push(`manifest.webmanifest is missing a non-empty ${key}`);
    }
  }
  const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
  for (const size of ["192x192", "512x512"]) {
    const icon = icons.find((item) => String(item.sizes || "").split(/\s+/).includes(size) && item.src);
    if (!icon) {
      errors.push(`manifest.webmanifest has no icon with sizes ${size}`);
      continue;
    }
    const src = String(icon.src).replace(/^\.\//, "").split(/[?#]/)[0];
    if (!isFile(src)) errors.push(`manifest icon ${src} (${size}) is missing`);
  }
  const start = String(manifest.start_url || "");
  const startFile = start.replace(/^\.\//, "").split(/[?#]/)[0];
  if (startFile === "" || startFile.endsWith("/")) {
    if (!isFile("index.html")) errors.push("manifest start_url does not resolve to index.html");
  } else if (!isFile(startFile)) {
    errors.push(`manifest start_url ${start} does not exist`);
  }
}

const ASSET = /\.(?:html|css|js|mjs|webmanifest|png|jpe?g|webp|gif|svg|ico|json|txt|woff2?|mp4|webm)$/i;
const SKIP = /^(?:board\/|ledger\.json$)/;
const refs = new Map();

function addRef(raw, from) {
  if (!raw || raw.includes("${")) return;
  const clean = String(raw).trim().replace(/^\.\//, "").split(/[?#]/)[0];
  if (!clean || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(clean) || clean.startsWith("/")) return;
  if (!ASSET.test(clean) || SKIP.test(clean)) return;
  if (!refs.has(clean)) refs.set(clean, from);
}

function collectQuoted(rel) {
  const text = read(rel);
  for (const match of text.matchAll(/["']([^"']+)["']/g)) addRef(match[1], rel);
}

function collectHtmlAttrs(rel) {
  const text = read(rel);
  for (const match of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) addRef(match[1], rel);
}

function collectCssUrls(rel) {
  const text = read(rel);
  for (const match of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) addRef(match[1], rel);
}

checkManifest();
collectHtmlAttrs("index.html");
collectQuoted("index.html");
if (fs.existsSync(path.join(root, "terms.html"))) collectHtmlAttrs("terms.html");
collectQuoted("sw.js");
collectQuoted("app.js");
if (fs.existsSync(path.join(root, "styles.css"))) collectCssUrls("styles.css");

const seats = JSON.parse(read("data/seats.json"));
const shapes = ["base", "open", "mid", "blink"];
for (const advisor of seats.advisors || []) {
  for (const shape of shapes) addRef(`avatars/${advisor.key}-${shape}.webp`, "data/seats.json");
}
const sessions = JSON.parse(read("data/sessions.json"));
for (const session of sessions.sessions || []) {
  addRef(`data/sessions/${session.id}.json`, "data/sessions.json");
}

for (const [rel, from] of refs) {
  if (!isFile(rel)) errors.push(`${rel} (referenced from ${from}) does not exist`);
}

for (const rel of ["robots.txt", "sitemap.xml", "og.png", "site-config.js", "landing.js"]) {
  if (!isFile(rel)) errors.push(`${rel} is missing`);
}
if (isFile("robots.txt") && !read("robots.txt").includes("https://arturito7ei.github.io/silver-board-site/sitemap.xml")) {
  errors.push("robots.txt must point at the /silver-board-site/ sitemap");
}
if (isFile("sitemap.xml")) {
  const sitemap = read("sitemap.xml");
  if (!sitemap.includes("<loc>https://arturito7ei.github.io/silver-board-site/</loc>")) {
    errors.push("sitemap.xml loc must be the /silver-board-site/ page");
  }
}
const page = read("index.html");
for (const needle of [
  'name="description"',
  'rel="canonical"',
  'property="og:image"',
  'name="twitter:card"',
  'id="watchDemo"',
  'id="waitlistForm"',
  'id="interestForm"',
  'name="interest_type"',
  "Express your interest",
  "Beta / early access",
  "Silver Board - Your Dream Team in your pocket",
  "Put one decision on the table.",
  "to contact me about that interest only",
  "add me to the Silver Board waitlist",
  "I do not agree to join the beta list.",
  "[BATCH_SIZE]",
  "[START_DATE]",
  "media/demo-loop.mp4",
  "media/demo-loop.webm",
  "media/demo-poster.jpg",
  "media/demo-fallback.webp",
  'name="company_website"',
  'autocomplete="given-name"',
  'autocomplete="family-name"',
  'autocomplete="tel"',
  'autocomplete="email"',
  'id="waitlistConsent"',
  'href="terms.html"',
  'href="terms.html#privacy"',
]) {
  if (!page.includes(needle)) errors.push(`index.html is missing ${needle}`);
}
for (const banned of [
  'id="waitlistName"',
  'id="waitlistRole"',
  'id="waitlistCompany"',
  'id="waitlistDecision"',
  'name="decision"',
  'name="role"',
]) {
  if (page.includes(banned)) errors.push(`index.html still has removed field ${banned}`);
}
if (!isFile("terms.html")) {
  errors.push("terms.html is missing");
} else {
  const terms = read("terms.html");
  if (!terms.includes("<!-- Draft, pending legal review -->")) {
    errors.push("terms.html is missing the draft HTML comment");
  }
  for (const needle of [
    "Draft, pending legal review",
    "Arturito / 7Ei",
    "to the maximum extent permitted by applicable law",
    "to the extent permitted by law",
    "Article 100",
    "intent or gross negligence",
    "death or personal injury",
    "entertainment and informational purposes only",
    "AI-generated simulations inspired by public figures",
    "not affiliated with, endorsed by, or sponsored by",
    "Swiss law",
    "[OPERATOR_NAME]",
    "[ADDRESS]",
    "[CONTACT_EMAIL]",
    "[RETENTION]",
    "[FORM_PROCESSOR]",
    'id="privacy"',
  ]) {
    if (!terms.includes(needle)) errors.push(`terms.html is missing ${needle}`);
  }
  if (/fictional/i.test(terms)) errors.push("terms.html must not call the personas fictional");
}
const worker = read("sw.js");
if (!worker.includes('const CACHE = "silver-board-shell-v10"')) {
  errors.push("service worker cache is not silver-board-shell-v10");
}
for (const asset of ["media/demo-loop.mp4", "media/demo-loop.webm", "media/demo-poster.jpg", "media/demo-fallback.webp"]) {
  if (!worker.includes(`"./${asset}"`)) errors.push(`service worker shell is missing ${asset}`);
}
if (!read("scripts/smoke-about.mjs").includes('const NEW_CACHE = "silver-board-shell-v10"')) {
  errors.push("smoke test NEW_CACHE is not silver-board-shell-v10");
}
if (isFile("site-config.js")) {
  const cfg = read("site-config.js");
  if (!/FORM_ENDPOINT\s*=/.test(cfg)) errors.push("site-config.js is missing FORM_ENDPOINT");
  if (!/INTEREST_FORM_ENDPOINT\s*=\s*"REPLACE_ME"/.test(cfg)) {
    errors.push("site-config.js is missing INTEREST_FORM_ENDPOINT = \"REPLACE_ME\"");
  }
  if (!/ANALYTICS_SRC\s*=/.test(cfg) || !/ANALYTICS_DOMAIN\s*=/.test(cfg)) {
    errors.push("site-config.js is missing the analytics constants");
  }
}

if (errors.length) {
  for (const err of errors) console.error(err);
  process.exit(1);
}
console.log(`manifest ok; ${refs.size} local assets exist`);
