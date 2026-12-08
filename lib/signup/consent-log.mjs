import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/* Consent sentences copied from /home. The hash is of this exact text.
   CONSENT_TEXT_VERSION labels a revision; change it when the sentence changes. */
export const CONSENT_TEXT = {
  beta: "I agree that [OPERATOR_NAME] may use my first name, last name, mobile number and email address to add me to the Silver Board waitlist and to send me product updates by email and by mobile (SMS or messaging). I can withdraw this consent at any time by contacting [CONTACT_EMAIL].",
  interest: "I agree that [OPERATOR_NAME] may use my first name, last name, mobile number, email address, and the interest type I select, to contact me about that interest only. I do not agree to join the beta list. I do not agree to receive marketing, unless I later opt in. I can withdraw this consent at any time by contacting [CONTACT_EMAIL].",
};

export function hashConsent(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function createMemoryStore() {
  const rows = [];
  return {
    rows,
    async append(row) {
      rows.push({ ...row });
    },
  };
}

/* Local JSONL stub. Vercel disk is not durable; production uses DATABASE_URL. */
export function createFileStore(filePath) {
  return {
    async append(row) {
      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      await fs.promises.appendFile(filePath, `${JSON.stringify(row)}\n`, "utf8");
    },
  };
}

const CREATE_SQL = `
CREATE TABLE IF NOT EXISTS consent_log (
  id bigserial PRIMARY KEY,
  email text NOT NULL,
  form text NOT NULL,
  interest_type text,
  consent_text_version text NOT NULL,
  consent_text_sha256 text NOT NULL,
  recorded_at timestamptz NOT NULL,
  page_url text,
  outcome text NOT NULL,
  client_ip text
)`.trim();

const INSERT_SQL = `
INSERT INTO consent_log (
  email, form, interest_type, consent_text_version, consent_text_sha256,
  recorded_at, page_url, outcome, client_ip
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`.trim();

/* Neon SQL-over-HTTP. The host comes from DATABASE_URL at runtime.
   No pg or @neondatabase/serverless dependency: both would be new packages,
   and Neon serves this endpoint on the database host. */
export function sqlEndpoint(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("consent log url");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("consent log url");
  }
  const host = url.hostname;
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("consent log url");
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":") || !/^[a-z0-9.-]+$/i.test(host)) {
    throw new Error("consent log url");
  }
  return `https://${host}/sql`;
}

async function neonQuery(databaseUrl, fetchImpl, query, params) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  if (typeof timer.unref === "function") timer.unref();
  try {
    const response = await fetchImpl(sqlEndpoint(databaseUrl), {
      method: "POST",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "Neon-Connection-String": databaseUrl,
      },
      body: JSON.stringify({ query, params }),
    });
    if (!response.ok) throw new Error("consent log http");
  } finally {
    clearTimeout(timer);
  }
}

export function createPostgresStore({ databaseUrl, fetchImpl }) {
  let ready = false;
  return {
    async append(row) {
      if (!ready) {
        await neonQuery(databaseUrl, fetchImpl, CREATE_SQL, []);
        ready = true;
      }
      await neonQuery(databaseUrl, fetchImpl, INSERT_SQL, [
        row.email,
        row.form,
        row.interest_type,
        row.consent_text_version,
        row.consent_text_sha256,
        row.recorded_at,
        row.page_url,
        row.outcome,
        row.client_ip,
      ]);
    },
  };
}

export function createConsentStore(env, fetchImpl) {
  const databaseUrl = String(env.DATABASE_URL || "").trim();
  if (databaseUrl) return createPostgresStore({ databaseUrl, fetchImpl });
  const file = String(env.CONSENT_LOG_FILE || "").trim();
  if (file) return createFileStore(file);
  return null;
}
