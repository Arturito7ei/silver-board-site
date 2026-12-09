import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { POST, OPTIONS } from "../api/signup.mjs";
import {
  CONSENT_TEXT,
  createFileStore,
  createMemoryStore,
  createPostgresStore,
  hashConsent,
} from "../lib/signup/consent-log.mjs";
import { handleSignup } from "../lib/signup/handler.mjs";
import { createRateLimiter } from "../lib/signup/rate-limit.mjs";

const ORIGIN = "https://arturito7ei.github.io";
const PAGE = "https://arturito7ei.github.io/silver-board-site/home/";
const EMAIL = "ada@example.com";
const MOBILE = "+41790000000";
const INVALID = "We could not accept this submission.";
const FAILED = "We could not save your request. Try again later.";

function mailchimpEnv(extra = {}) {
  return {
    CONSENT_TEXT_VERSION: "v1",
    MAILCHIMP_API_KEY: "mc-test",
    MAILCHIMP_SERVER_PREFIX: "us9",
    MAILCHIMP_AUDIENCE_ID: "list1",
    ...extra,
  };
}

function betaFields(extra = {}) {
  return {
    form: "beta",
    first_name: "Ada",
    last_name: "Lovelace",
    mobile: MOBILE,
    email: EMAIL,
    consent: "yes",
    company_website: "",
    ...extra,
  };
}

function interestFields(extra = {}) {
  return {
    ...betaFields(),
    form: "interest",
    interest_type: "investor",
    ...extra,
  };
}

function requestFor(fields, { method = "POST", headers = {}, raw, contentType } = {}) {
  const init = {
    method,
    headers: {
      origin: ORIGIN,
      referer: PAGE,
      "content-type": contentType || "application/json",
      ...headers,
    },
  };
  if (method !== "GET" && method !== "OPTIONS") {
    init.body = raw ?? JSON.stringify(fields);
  }
  return new Request("https://signup.example.test/api/signup", init);
}

function multipartBody(fields) {
  const boundary = "----silverboard";
  let body = "";
  for (const [key, value] of Object.entries(fields)) {
    body += `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`;
  }
  body += `--${boundary}--\r\n`;
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body,
  };
}

function harness(extra = {}) {
  const calls = [];
  const logs = [];
  const store = extra.store || createMemoryStore();
  const fetchImpl = extra.fetchImpl || (async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  });
  const env = extra.env === undefined ? mailchimpEnv() : extra.env;
  return {
    calls,
    logs,
    store,
    async send(fields, requestOptions) {
      const response = await handleSignup(requestFor(fields, requestOptions), {
        env,
        store: extra.omitStore ? undefined : store,
        fetch: fetchImpl,
        log: (message) => logs.push(message),
        now: () => new Date("2026-12-08T13:58:00.000Z"),
        rateLimit: extra.rateLimit || (() => true),
        ...extra.deps,
      });
      const text = await response.text();
      let body = null;
      if (text) body = JSON.parse(text);
      return { response, body, text };
    },
  };
}

function mailchimpCall(calls) {
  return calls.find((call) => call.url.includes("api.mailchimp.com"));
}

function slackCall(calls) {
  return calls.find((call) => call.url.startsWith("https://hooks.example.test/"));
}

test("home markup field names match the signup contract", () => {
  const html = fs.readFileSync(new URL("../home/index.html", import.meta.url), "utf8");
  for (const name of ["first_name", "last_name", "mobile", "email", "consent", "company_website", "interest_type"]) {
    assert.match(html, new RegExp(`name="${name}"`));
  }
  assert.match(html, /id="waitlistForm"[\s\S]*name="form" value="beta"/);
  assert.match(html, /id="interestForm"[\s\S]*name="form" value="interest"/);
  assert.match(html, /name="consent" type="checkbox" value="yes"/);
  for (const value of ["investor", "pr", "social", "partner", "user_corporate", "masterclass"]) {
    assert.match(html, new RegExp(`<option value="${value}">`));
  }
  const landing = fs.readFileSync(new URL("../landing.js", import.meta.url), "utf8");
  assert.match(landing, /WAITLIST_FIELDS = \[[^\]]*"form"/);
  assert.match(landing, /INTEREST_FIELDS = \[[^\]]*"form"/);
  assert.doesNotMatch(landing, /WAITLIST_FIELDS = \[[^\]]*"company_website"/);
});

test("consent sentences match the home page copy", () => {
  const html = fs.readFileSync(new URL("../home/index.html", import.meta.url), "utf8");
  function labelText(forId) {
    const match = html.match(new RegExp(`<label for="${forId}">([\\s\\S]*?)</label>`));
    assert.ok(match, forId);
    return match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  }
  assert.equal(labelText("waitlistConsent"), CONSENT_TEXT.beta);
  assert.equal(labelText("interestConsent"), CONSENT_TEXT.interest);
});

test("rejects a missing email without calling out or storing a row", async () => {
  const { send, calls, store, logs } = harness();
  const { response, body } = await send(betaFields({ email: "  " }));
  assert.equal(response.status, 400);
  assert.deepEqual(body, { ok: false, error: INVALID });
  assert.equal(calls.length, 0);
  assert.equal(store.rows.length, 0);
  assert.ok(logs.every((line) => !line.includes(EMAIL) && !line.includes("mc-test")));
});

test("rejects a bad email and a non E.164 mobile", async () => {
  const badEmail = harness();
  const emailResult = await badEmail.send(betaFields({ email: "not-an-email" }));
  assert.equal(emailResult.response.status, 400);
  assert.equal(badEmail.calls.length, 0);

  const badMobile = harness();
  const mobileResult = await badMobile.send(betaFields({ mobile: "0790000000" }));
  assert.equal(mobileResult.response.status, 400);
  assert.equal(badMobile.store.rows.length, 0);
});

test("rejects an over-long name", async () => {
  const { send, store } = harness();
  const { response } = await send(betaFields({ first_name: "A".repeat(81) }));
  assert.equal(response.status, 400);
  assert.equal(store.rows.length, 0);
});

test("rejects the interest form without a known interest type", async () => {
  const { send, calls } = harness();
  const missing = await send(interestFields({ interest_type: "" }));
  assert.equal(missing.response.status, 400);
  const unknown = await send(interestFields({ interest_type: "press" }));
  assert.equal(unknown.response.status, 400);
  assert.equal(calls.length, 0);
});

test("accepts partner, the old partnership value, and user_corporate", async () => {
  for (const type of ["partner", "partnership", "user_corporate"]) {
    const { send, store } = harness();
    const { response } = await send(interestFields({ interest_type: type }));
    assert.equal(response.status, 200, type);
    assert.equal(store.rows[0].interest_type, type);
  }
});

test("rejects a beta submission when consent is missing or not yes", async () => {
  for (const consent of [undefined, "", "no", "YES", "on"]) {
    const { send, calls, store } = harness();
    const fields = betaFields();
    if (consent === undefined) delete fields.consent;
    else fields.consent = consent;
    const { response, body } = await send(fields);
    assert.equal(response.status, 400, `consent ${JSON.stringify(consent)}`);
    assert.equal(body.error, INVALID);
    assert.equal(calls.length, 0);
    assert.equal(store.rows.length, 0);
  }
});

test("honeypot returns 200 and does nothing else", async () => {
  const { send, calls, store, logs } = harness();
  const { response, body } = await send(betaFields({
    company_website: "https://spam.example",
    email: "not-an-email",
    consent: "",
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(body, { ok: true });
  assert.equal(calls.length, 0);
  assert.equal(store.rows.length, 0);
  assert.equal(logs.length, 0);
});

test("trims fields and accepts urlencoded and multipart bodies", async () => {
  const urlencoded = harness();
  const params = new URLSearchParams(betaFields({
    first_name: "  Ada  ",
    email: "  Ada@Example.com ",
    mobile: "+41 79 000 00 00",
  }));
  const urlResult = await urlencoded.send(null, {
    raw: params.toString(),
    contentType: "application/x-www-form-urlencoded",
  });
  assert.equal(urlResult.response.status, 200);
  assert.equal(urlencoded.store.rows[0].email, "ada@example.com");
  assert.equal(urlencoded.store.rows[0].first_name, undefined);
  assert.equal(urlencoded.calls[0] && JSON.parse(urlencoded.calls[0].init.body).merge_fields.FNAME, "Ada");
  assert.equal(JSON.parse(urlencoded.calls[0].init.body).merge_fields.PHONE, MOBILE);

  const multi = harness();
  const part = multipartBody(interestFields({ last_name: " Lovelace " }));
  const multiResult = await multi.send(null, {
    raw: part.body,
    contentType: part.contentType,
  });
  assert.equal(multiResult.response.status, 200);
  assert.equal(multi.store.rows[0].form, "interest");
  assert.equal(JSON.parse(multi.calls[0].init.body).merge_fields.LNAME, "Lovelace");
});

test("CORS preflight allows only the GitHub Pages origin", async () => {
  const allowed = await handleSignup(requestFor(null, {
    method: "OPTIONS",
    headers: { origin: ORIGIN, "access-control-request-method": "POST" },
  }), { env: {}, log() {}, rateLimit: () => true });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), ORIGIN);
  assert.match(allowed.headers.get("access-control-allow-methods"), /POST/);
  assert.match(allowed.headers.get("access-control-allow-headers"), /content-type/i);
  assert.equal(allowed.headers.get("vary"), "Origin");
  assert.equal(await allowed.text(), "");

  const denied = await handleSignup(requestFor(null, {
    method: "OPTIONS",
    headers: { origin: "https://example.com" },
  }), { env: {}, log() {} });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);

  const { send } = harness();
  const posted = await send(betaFields());
  assert.equal(posted.response.headers.get("access-control-allow-origin"), ORIGIN);

  const foreign = await handleSignup(requestFor(betaFields(), {
    headers: { origin: "https://example.com" },
  }), { env: mailchimpEnv(), store: createMemoryStore(), fetch: async () => { throw new Error("should not fetch"); }, log() {} });
  assert.equal(foreign.status, 403);
});

test("missing Mailchimp env logs not configured and does not fake success", async () => {
  const { send, calls, store, logs } = harness({
    env: { CONSENT_TEXT_VERSION: "v1", MAILCHIMP_SERVER_PREFIX: "us9", MAILCHIMP_AUDIENCE_ID: "list1" },
  });
  const { response, body } = await send(betaFields());
  assert.equal(response.status, 503);
  assert.deepEqual(body, { ok: false, error: FAILED });
  assert.equal(calls.length, 0);
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0].outcome, "not_configured");
  assert.ok(logs.some((line) => line.includes("not configured")));
  assert.ok(logs.every((line) => !line.includes(EMAIL) && !line.includes(MOBILE)));
});

test("missing consent storage logs not configured and skips Mailchimp", async () => {
  const { send, calls, logs } = harness({ omitStore: true, env: mailchimpEnv() });
  const { response, body } = await send(betaFields());
  assert.equal(response.status, 503);
  assert.equal(body.ok, false);
  assert.equal(calls.length, 0);
  assert.ok(logs.some((line) => line.includes("not configured")));
});

test("Mailchimp upsert uses pending, merge fields, and tags", async () => {
  const beta = harness();
  const betaResult = await beta.send(betaFields());
  assert.equal(betaResult.response.status, 200);
  assert.deepEqual(betaResult.body, { ok: true });
  const betaCall = mailchimpCall(beta.calls);
  assert.ok(betaCall);
  assert.equal(betaCall.init.method, "PUT");
  const hash = createHash("md5").update(EMAIL).digest("hex");
  assert.equal(betaCall.url, `https://us9.api.mailchimp.com/3.0/lists/list1/members/${hash}`);
  const betaBody = JSON.parse(betaCall.init.body);
  assert.equal(betaBody.email_address, EMAIL);
  assert.equal(betaBody.status_if_new, "pending");
  assert.equal(betaBody.status, undefined);
  assert.deepEqual(betaBody.merge_fields, {
    FNAME: "Ada",
    LNAME: "Lovelace",
    PHONE: MOBILE,
    INTEREST: "",
  });
  assert.deepEqual(betaBody.tags, ["beta"]);
  const decoded = Buffer.from(betaCall.init.headers.authorization.replace("Basic ", ""), "base64").toString();
  assert.equal(decoded, "anystring:mc-test");

  const interest = harness();
  await interest.send(interestFields({ interest_type: "partnership" }));
  const interestBody = JSON.parse(mailchimpCall(interest.calls).init.body);
  assert.equal(interestBody.merge_fields.INTEREST, "partnership");
  assert.deepEqual(interestBody.tags, ["interest", "partnership"]);
});

test("Mailchimp failure stays a generic error and still records consent", async () => {
  const { send, store, logs } = harness({
    fetchImpl: async () => new Response(`{"email":"${EMAIL}"}`, { status: 400 }),
  });
  const { response, body, text } = await send(betaFields());
  assert.equal(response.status, 502);
  assert.deepEqual(body, { ok: false, error: FAILED });
  assert.equal(text.includes(EMAIL), false);
  assert.equal(store.rows[0].outcome, "mailchimp_error");
  assert.ok(logs.some((line) => line.includes("mailchimp failed")));
  assert.ok(logs.every((line) => !line.includes(EMAIL) && !line.includes("mc-test")));
});

test("Slack line has the name, form, and type, and never the phone or email", async () => {
  const { send, calls } = harness({
    env: mailchimpEnv({ SLACK_WEBHOOK_URL: "https://hooks.example.test/incoming" }),
  });
  const { response } = await send(interestFields());
  assert.equal(response.status, 200);
  const slack = slackCall(calls);
  assert.ok(slack);
  assert.equal(slack.init.method, "POST");
  const text = JSON.parse(slack.init.body).text;
  assert.match(text, /Ada Lovelace/);
  assert.match(text, /interest/);
  assert.match(text, /investor/);
  assert.equal(text.includes(EMAIL), false);
  assert.equal(text.includes(MOBILE), false);
  assert.equal(text.includes("\n"), false);
});

test("Slack is skipped when the webhook is unset", async () => {
  const { send, calls } = harness();
  await send(betaFields());
  assert.equal(calls.length, 1);
  assert.ok(mailchimpCall(calls));
});

test("Slack failure does not undo an accepted signup", async () => {
  const { send, logs, store } = harness({
    env: mailchimpEnv({ SLACK_WEBHOOK_URL: "https://hooks.example.test/incoming" }),
    fetchImpl: async (url) => {
      if (String(url).includes("hooks.example.test")) return new Response("no", { status: 500 });
      return new Response("{}", { status: 200 });
    },
  });
  const { response, body } = await send(betaFields());
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(store.rows[0].outcome, "accepted");
  assert.ok(logs.some((line) => line === "slack failed"));
  assert.ok(logs.every((line) => !line.includes("hooks.example.test")));
});

test("consent log row stores the hash, version, page, and no IP by default", async () => {
  const { send, store } = harness();
  await send(interestFields(), {
    headers: { "x-forwarded-for": "203.0.113.9, 198.51.100.2" },
  });
  assert.equal(store.rows.length, 1);
  const row = store.rows[0];
  assert.equal(row.email, EMAIL);
  assert.equal(row.form, "interest");
  assert.equal(row.interest_type, "investor");
  assert.equal(row.consent_text_version, "v1");
  assert.equal(row.consent_text_sha256, hashConsent(CONSENT_TEXT.interest));
  assert.equal(row.consent_text_sha256, createHash("sha256").update(CONSENT_TEXT.interest, "utf8").digest("hex"));
  assert.equal(row.recorded_at, "2026-12-08T13:58:00.000Z");
  assert.equal(row.page_url, PAGE);
  assert.equal(row.outcome, "accepted");
  assert.equal(row.client_ip, null);
  assert.equal(JSON.stringify(row).includes("203.0.113.9"), false);
});

test("CONSENT_LOG_IP can store the client address when enabled", async () => {
  const { send, store, logs } = harness({ env: mailchimpEnv({ CONSENT_LOG_IP: "1" }) });
  await send(betaFields(), { headers: { "x-forwarded-for": "203.0.113.9" } });
  assert.equal(store.rows[0].client_ip, "203.0.113.9");
  assert.equal(store.rows[0].interest_type, null);
  assert.ok(logs.every((line) => !line.includes("203.0.113.9")));
});

test("in-memory rate limit blocks the next POST on that instance", async () => {
  const { send, store } = harness({ rateLimit: createRateLimiter({ limit: 2, windowMs: 60_000 }) });
  assert.equal((await send(betaFields())).response.status, 200);
  assert.equal((await send(betaFields())).response.status, 200);
  const blocked = await send(betaFields());
  assert.equal(blocked.response.status, 429);
  assert.equal(blocked.body.error, INVALID);
  assert.equal(store.rows.length, 2);
});

test("file consent store appends one JSON line", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "consent-"));
  const file = path.join(dir, "consent.jsonl");
  const store = createFileStore(file);
  await store.append({ email: EMAIL, form: "beta", outcome: "accepted" });
  await store.append({ email: "bea@example.com", form: "interest", outcome: "accepted" });
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[0]).email, EMAIL);
  assert.equal(JSON.parse(lines[1]).form, "interest");
});

test("postgres adapter uses Neon SQL-over-HTTP and parameterized inserts", async () => {
  const calls = [];
  const databaseUrl = "postgres://db.example.test/consent?sslmode=require";
  const store = createPostgresStore({
    databaseUrl,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ rowCount: 1 }), { status: 200 });
    },
  });
  await store.append({
    email: EMAIL,
    form: "beta",
    interest_type: null,
    consent_text_version: "v1",
    consent_text_sha256: hashConsent(CONSENT_TEXT.beta),
    recorded_at: "2026-12-08T13:58:00.000Z",
    page_url: PAGE,
    outcome: "accepted",
    client_ip: null,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://db.example.test/sql");
  assert.match(JSON.parse(calls[0].init.body).query, /CREATE TABLE IF NOT EXISTS consent_log/i);
  const insert = JSON.parse(calls[1].init.body);
  assert.match(insert.query, /INSERT INTO consent_log/i);
  assert.equal(insert.query.includes(EMAIL), false);
  assert.equal(insert.params[0], EMAIL);
  assert.equal(calls[1].init.headers["Neon-Connection-String"], databaseUrl);
  assert.equal(calls[1].init.method, "POST");
});

test("a storage exception returns a generic error and does not log the cause", async () => {
  const store = {
    rows: [],
    async append() {
      throw new Error("connect ECONNREFUSED postgres://db.example.test/consent");
    },
  };
  const { send, logs } = harness({ store });
  const { response, body, text } = await send(betaFields());
  assert.equal(response.status, 500);
  assert.deepEqual(body, { ok: false, error: FAILED });
  assert.equal(text.includes("ECONNREFUSED"), false);
  assert.equal(text.includes("postgres"), false);
  assert.ok(logs.some((line) => line === "consent log failed"));
  assert.ok(logs.every((line) => !line.includes("postgres") && !line.includes(EMAIL)));
});

test("api entry exposes POST and OPTIONS on the Node Web handler", async () => {
  assert.equal(typeof POST, "function");
  assert.equal(typeof OPTIONS, "function");
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    return new Response("{}", { status: 200 });
  };
  const previousEnv = { ...process.env };
  delete process.env.DATABASE_URL;
  delete process.env.CONSENT_LOG_FILE;
  delete process.env.MAILCHIMP_API_KEY;
  delete process.env.MAILCHIMP_SERVER_PREFIX;
  delete process.env.MAILCHIMP_AUDIENCE_ID;
  delete process.env.SLACK_WEBHOOK_URL;
  try {
    const response = await POST(requestFor(betaFields()));
    assert.equal(response.status, 503);
    assert.equal(calls.length, 0);
    const preflight = await OPTIONS(requestFor(null, { method: "OPTIONS" }));
    assert.equal(preflight.status, 204);
  } finally {
    globalThis.fetch = previous;
    for (const key of Object.keys(process.env)) {
      if (!(key in previousEnv)) delete process.env[key];
    }
    Object.assign(process.env, previousEnv);
  }
});
