import { createHash } from "node:crypto";
import {
  CONSENT_TEXT,
  createConsentStore,
  hashConsent,
} from "./consent-log.mjs";
import { createRateLimiter } from "./rate-limit.mjs";

export const ALLOWED_ORIGIN = "https://arturito7ei.github.io";
const INVALID = "We could not accept this submission.";
const FAILED = "We could not save your request. Try again later.";
const MAX_BODY = 16 * 1024;
/* "partnership" is the old value of "partner". A cached page can still send it, so it stays allowed. */
const INTEREST_TYPES = new Set(["investor", "pr", "social", "partner", "partnership", "user_corporate", "masterclass"]);
const FIELD_NAMES = ["form", "first_name", "last_name", "mobile", "email", "consent", "interest_type", "company_website"];
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const productionLimiter = createRateLimiter();

function emit(log, message, level) {
  if (typeof log === "function") {
    log(message);
    return;
  }
  if (level === "error") console.error(message);
  else console.warn(message);
}

function json(payload, status, corsOrigin) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  if (corsOrigin) {
    headers["access-control-allow-origin"] = corsOrigin;
    headers.vary = "Origin";
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function invalid(corsOrigin) {
  return json({ ok: false, error: INVALID }, 400, corsOrigin);
}

function failed(status, corsOrigin) {
  return json({ ok: false, error: FAILED }, status, corsOrigin);
}

function allowedOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  if (origin === ALLOWED_ORIGIN) return origin;
  return false;
}

function preflight(corsOrigin) {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": corsOrigin,
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "Content-Type, Accept",
      "access-control-max-age": "86400",
      vary: "Origin",
      "cache-control": "no-store",
    },
  });
}

function clientAddress(request) {
  const first = String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  if (!first || first.length > 64 || !/^[0-9a-fA-F:.]+$/.test(first)) return "unknown";
  return first;
}

function pageUrl(request) {
  const referer = request.headers.get("referer") || "";
  if (!referer || referer.length > 500) return null;
  try {
    const url = new URL(referer);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.href;
  } catch {
    return null;
  }
}

function ipEnabled(env) {
  const flag = String(env.CONSENT_LOG_IP || "").trim().toLowerCase();
  return flag === "1" || flag === "true";
}

function asFields(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return { error: true };
  if (typeof data.company_website === "string" && data.company_website.trim()) return { honeypot: true };
  const fields = {};
  for (const key of FIELD_NAMES) {
    const value = data[key];
    if (value == null) {
      fields[key] = "";
      continue;
    }
    if (typeof value !== "string") return { error: true };
    fields[key] = value;
  }
  return { fields };
}

function parseMultipart(body, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!match) return null;
  const boundary = match[1] || match[2];
  if (!boundary || boundary.length > 120) return null;
  const data = {};
  let count = 0;
  for (const part of body.split(`--${boundary}`)) {
    count += 1;
    if (count > 24) return null;
    let chunk = part;
    if (chunk.startsWith("\r\n")) chunk = chunk.slice(2);
    if (chunk.endsWith("\r\n")) chunk = chunk.slice(0, -2);
    if (!chunk || chunk === "--") continue;
    const splitAt = chunk.indexOf("\r\n\r\n");
    if (splitAt === -1) continue;
    const headers = chunk.slice(0, splitAt);
    let value = chunk.slice(splitAt + 4);
    if (value.endsWith("\r\n")) value = value.slice(0, -2);
    const nameMatch = /content-disposition:[^\r\n]*\bname="([^"]+)"/i.exec(headers);
    if (!nameMatch || /\bfilename=/i.test(headers)) continue;
    if (data[nameMatch[1]] === undefined) data[nameMatch[1]] = value;
  }
  return data;
}

async function readFields(request) {
  const contentType = request.headers.get("content-type") || "";
  const declared = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > MAX_BODY) return { error: true };
  const raw = await request.text();
  if (raw.length > MAX_BODY) return { error: true };
  if (contentType.includes("application/json")) {
    try {
      return asFields(JSON.parse(raw));
    } catch {
      return { error: true };
    }
  }
  if (contentType.includes("application/x-www-form-urlencoded")) {
    const data = {};
    for (const [key, value] of new URLSearchParams(raw)) {
      if (data[key] === undefined) data[key] = value;
    }
    return asFields(data);
  }
  if (contentType.includes("multipart/form-data")) {
    const data = parseMultipart(raw, contentType);
    if (!data) return { error: true };
    return asFields(data);
  }
  return { error: true };
}

function cleanName(value) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80 || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  return trimmed;
}

function normalizeMobile(value) {
  const compact = value.trim().replace(/[\s().-]/g, "");
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) return null;
  return compact;
}

function validate(fields) {
  const form = fields.form.trim();
  if (form !== "beta" && form !== "interest") return null;
  const firstName = cleanName(fields.first_name);
  const lastName = cleanName(fields.last_name);
  if (!firstName || !lastName) return null;
  const email = fields.email.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  const mobile = normalizeMobile(fields.mobile);
  if (!mobile) return null;
  if (fields.consent.trim() !== "yes") return null;
  let interestType = null;
  if (form === "interest") {
    interestType = fields.interest_type.trim();
    if (!INTEREST_TYPES.has(interestType)) return null;
  }
  return { form, firstName, lastName, email, mobile, interestType };
}

function mailchimpConfig(env) {
  const apiKey = String(env.MAILCHIMP_API_KEY || "").trim();
  const prefix = String(env.MAILCHIMP_SERVER_PREFIX || "").trim().toLowerCase();
  const audience = String(env.MAILCHIMP_AUDIENCE_ID || "").trim();
  if (!apiKey || !/^[a-z]{2}\d{1,3}$/.test(prefix) || !/^[A-Za-z0-9]+$/.test(audience)) return null;
  return { apiKey, prefix, audience };
}

function slackWebhook(env) {
  const value = String(env.SLACK_WEBHOOK_URL || "").trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return "";
    return url.href;
  } catch {
    return "";
  }
}

async function timedFetch(fetchImpl, url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  if (typeof timer.unref === "function") timer.unref();
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal, redirect: "manual" });
  } finally {
    clearTimeout(timer);
  }
}

async function putMailchimp(fetchImpl, config, signup) {
  const hash = createHash("md5").update(signup.email).digest("hex");
  const url = `https://${config.prefix}.api.mailchimp.com/3.0/lists/${encodeURIComponent(config.audience)}/members/${hash}`;
  const tags = signup.form === "interest" ? ["interest", signup.interestType] : ["beta"];
  const response = await timedFetch(fetchImpl, url, {
    method: "PUT",
    headers: {
      authorization: `Basic ${Buffer.from(`anystring:${config.apiKey}`).toString("base64")}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      email_address: signup.email,
      status_if_new: "pending",
      merge_fields: {
        FNAME: signup.firstName,
        LNAME: signup.lastName,
        PHONE: signup.mobile,
        INTEREST: signup.interestType || "",
      },
      tags,
    }),
  });
  return response.ok;
}

function slackLine(signup) {
  const name = `${signup.firstName} ${signup.lastName}`;
  if (signup.form === "interest") return `Signup: ${name}, form interest, type ${signup.interestType}`;
  return `Signup: ${name}, form beta`;
}

async function postSlack(fetchImpl, webhook, signup) {
  const response = await timedFetch(fetchImpl, webhook, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: slackLine(signup) }),
  });
  return response.ok;
}

export async function handleSignup(request, deps = {}) {
  const env = deps.env || process.env;
  const log = deps.log;
  const fetchImpl = deps.fetch || globalThis.fetch;
  const allow = deps.rateLimit || productionLimiter;
  const now = deps.now || (() => new Date());
  const origin = allowedOrigin(request);
  const corsOrigin = origin || null;

  try {
    if (request.method === "OPTIONS") {
      if (origin !== ALLOWED_ORIGIN) return json({ ok: false, error: INVALID }, 403, null);
      return preflight(origin);
    }
    if (origin === false) return json({ ok: false, error: INVALID }, 403, null);
    if (request.method !== "POST") {
      return json({ ok: false, error: INVALID }, 405, corsOrigin);
    }
    if (!allow(clientAddress(request))) {
      emit(log, "rate limited", "warn");
      return json({ ok: false, error: INVALID }, 429, corsOrigin);
    }

    const parsed = await readFields(request);
    if (parsed.honeypot) return json({ ok: true }, 200, corsOrigin);
    if (parsed.error || !parsed.fields) {
      emit(log, "signup rejected", "warn");
      return invalid(corsOrigin);
    }
    const signup = validate(parsed.fields);
    if (!signup) {
      emit(log, "signup rejected", "warn");
      return invalid(corsOrigin);
    }

    const store = deps.store || createConsentStore(env, fetchImpl);
    if (!store) {
      emit(log, "consent log not configured", "warn");
      return failed(503, corsOrigin);
    }

    const version = String(env.CONSENT_TEXT_VERSION || "v1").trim() || "v1";
    const address = clientAddress(request);
    const row = {
      email: signup.email,
      form: signup.form,
      interest_type: signup.interestType,
      consent_text_version: version,
      consent_text_sha256: hashConsent(CONSENT_TEXT[signup.form]),
      recorded_at: now().toISOString(),
      page_url: pageUrl(request),
      outcome: "accepted",
      client_ip: ipEnabled(env) && address !== "unknown" ? address : null,
    };

    const mailchimp = mailchimpConfig(env);
    if (!mailchimp) {
      row.outcome = "not_configured";
      try {
        await store.append(row);
      } catch {
        emit(log, "consent log failed", "error");
        return failed(500, corsOrigin);
      }
      emit(log, "mailchimp not configured", "warn");
      return failed(503, corsOrigin);
    }

    let mailed = false;
    try {
      mailed = await putMailchimp(fetchImpl, mailchimp, signup);
    } catch {
      mailed = false;
    }
    if (!mailed) {
      row.outcome = "mailchimp_error";
      try {
        await store.append(row);
      } catch {
        emit(log, "consent log failed", "error");
        return failed(500, corsOrigin);
      }
      emit(log, "mailchimp failed", "error");
      return failed(502, corsOrigin);
    }

    try {
      await store.append(row);
    } catch {
      emit(log, "consent log failed", "error");
      return failed(500, corsOrigin);
    }

    const webhook = slackWebhook(env);
    if (webhook) {
      try {
        const posted = await postSlack(fetchImpl, webhook, signup);
        if (!posted) emit(log, "slack failed", "error");
      } catch {
        emit(log, "slack failed", "error");
      }
    }

    return json({ ok: true }, 200, corsOrigin);
  } catch {
    emit(log, "signup failed", "error");
    return failed(500, corsOrigin);
  }
}
