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
  let clean = String(raw).trim().split(/[?#]/)[0];
  if (!clean || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(clean) || clean.startsWith("/")) return;
  if (clean.startsWith(".")) {
    clean = path.posix.normalize(path.posix.join(path.posix.dirname(from), clean));
  } else {
    clean = clean.replace(/^\.\//, "");
  }
  if (!clean || clean.startsWith("..") || !ASSET.test(clean) || SKIP.test(clean)) return;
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
if (fs.existsSync(path.join(root, "home/index.html"))) collectHtmlAttrs("home/index.html");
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
  for (const loc of [
    "<loc>https://arturito7ei.github.io/silver-board-site/</loc>",
    "<loc>https://arturito7ei.github.io/silver-board-site/home/</loc>",
    "<loc>https://arturito7ei.github.io/silver-board-site/terms.html</loc>",
  ]) {
    if (!sitemap.includes(loc)) errors.push(`sitemap.xml is missing ${loc}`);
  }
}
const page = read("index.html");
for (const needle of [
  'name="description"',
  'rel="canonical"',
  'property="og:image"',
  'name="twitter:card"',
  'href="./home/"',
]) {
  if (!page.includes(needle)) errors.push(`index.html is missing ${needle}`);
}
for (const banned of ['id="landing"', 'id="waitlistForm"', 'id="watchDemo"', "public-pending"]) {
  if (page.includes(banned)) errors.push(`index.html still has landing markup ${banned}`);
}
const home = read("home/index.html");
for (const needle of [
  "Silver Board - Your Dream Team in your pocket",
  "Create your ideal board of advisors with the principles and methods of the greatest minds, dead or alive, fictional or real.",
  'id="landingTitle"',
  'class="hero-lockup"',
  "You state one decision. Named seats debate it. A Ray Dalio seat chairs the board. The Board names the tensions. You get one Signal (for example PROCEED WITH CONDITIONS). Advice only. You decide.",
  "The demo and beta version. There is no price.",
  "Planned. No price published.",
  "Not available. It may come later.",
  "Pricing is not public yet.",
  "They are not the people, and they do not endorse this product. Human override is absolute.",
  "Cite. Ledger. Distill. We use public or licensed sources only.",
  "Watch the demo sitting",
  'id="tierMasterclass"',
  'id="waitlistForm"',
  'id="interestForm"',
  'name="interest_type"',
  "Express your interest",
  "Beta / early access",
  "to contact me about that interest only",
  "add me to the Silver Board waitlist",
  "I do not agree to join the beta list.",
  'name="company_website"',
  'href="../terms.html"',
  'href="../terms.html#privacy"',
  'href="../"',
]) {
  if (!home.includes(needle)) errors.push(`home/index.html is missing ${needle}`);
}
for (const needle of ['<option value="partner">Partner</option>', '<option value="user_corporate">User / Corporate User</option>']) {
  if (!home.includes(needle)) errors.push(`home/index.html is missing ${needle}`);
}
if (home.includes(">Partnership<")) errors.push("home/index.html still labels the interest option Partnership");
for (const banned of [
  "Put one decision on the table.",
  "You state one decision. Named seats debate it. You get one verdict.",
  "This form is for the first beta batch of the demo (Tier 1, working name: Demo). There is no price. We will write when a beta seat opens.",
]) {
  if (home.includes(banned)) errors.push(`home/index.html still has ${JSON.stringify(banned)}`);
}
for (const [file, text] of [["home/index.html", home], ["terms.html", isFile("terms.html") ? read("terms.html") : ""], ["lib/signup/consent-log.mjs", read("lib/signup/consent-log.mjs")]]) {
  for (const banned of ["[OPERATOR_NAME]", "[CONTACT_EMAIL]"]) {
    if (text.includes(banned)) errors.push(`${file} still has ${banned}`);
  }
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
    "The operator of this site is 7Ei, Zug.",
    "The place of jurisdiction is Zurich or Zug,",
    "These providers act on behalf of 7Ei. 7Ei does not sell this data.",
    'id="privacy"',
    'href="index.html"',
  ]) {
    if (!terms.includes(needle)) errors.push(`terms.html is missing ${needle}`);
  }
  if (/fictional/i.test(terms)) errors.push("terms.html must not call the personas fictional");
  for (const banned of ["legal-placeholder", "[RETENTION]", "[FORM_PROCESSOR]", "[MESSAGING_PROVIDER]", "[ADDRESS]", "[VENUE]", "How long we keep it", "Arturito / 7Ei"]) {
    if (terms.includes(banned)) errors.push(`terms.html still has ${banned}`);
  }
}
/* The beta form line "Batch size: [BATCH_SIZE]. Start date: [START_DATE]." was removed on purpose. */
for (const file of ["index.html", "home/index.html", "terms.html", "landing.js", "site-config.js", "app.js"]) {
  if (!isFile(file)) continue;
  const text = read(file);
  for (const banned of ["[BATCH_SIZE]", "[START_DATE]", "legal-placeholder"]) {
    if (text.includes(banned)) errors.push(`${file} still has ${banned}`);
  }
}
const worker = read("sw.js");
if (!worker.includes('const CACHE = "silver-board-shell-v19"')) {
  errors.push("service worker cache is not silver-board-shell-v19");
}
for (const asset of ["./home/index.html", "./terms.html", "./media/demo-loop.mp4", "./media/demo-loop.webm", "./media/demo-poster.jpg", "./media/demo-fallback.webp"]) {
  if (!worker.includes(`"${asset}"`)) errors.push(`service worker shell is missing ${asset}`);
}
if (!read("scripts/smoke-about.mjs").includes('const NEW_CACHE = "silver-board-shell-v19"')) {
  errors.push("smoke test NEW_CACHE is not silver-board-shell-v19");
}
if (isFile("site-config.js")) {
  const cfg = read("site-config.js");
  const signup = "https://silver-board-signup.vercel.app/api/signup";
  if (!cfg.includes(`const FORM_ENDPOINT = "${signup}"`)) {
    errors.push("site-config.js FORM_ENDPOINT is not the signup URL");
  }
  if (!cfg.includes(`const INTEREST_FORM_ENDPOINT = "${signup}"`)) {
    errors.push("site-config.js INTEREST_FORM_ENDPOINT is not the signup URL");
  }
  if (!/SHOW_MASTERCLASS\s*=\s*true/.test(cfg)) errors.push("site-config.js is missing SHOW_MASTERCLASS = true");
  if (!/ANALYTICS_SRC\s*=/.test(cfg) || !/ANALYTICS_DOMAIN\s*=/.test(cfg)) {
    errors.push("site-config.js is missing the analytics constants");
  }
}

if (errors.length) {
  for (const err of errors) console.error(err);
  process.exit(1);
}
console.log(`manifest ok; ${refs.size} local assets exist`);
