# Silver Board (public demo)

Static replay of the 7Ei Silver Board room. Live sittings and advisor brains stay in the private product repo.

**Site:** https://arturito7ei.github.io/silver-board-site/

This snapshot is HTML/CSS/JS plus one canned example. No model API. No live session briefs.

The public host opens on the recorded sitting. `Join the waitlist` in the header goes to `/home/`. Localhost (`127.0.0.1`) opens the same room.

`/home/` is the center-stack landing: interest form, beta form, the product loop, and the default table. GitHub Pages redirects `/home` to `/home/`. Nothing is signed up yet. Edit `site-config.js` only:

- `FORM_ENDPOINT` — HTTPS URL of a static form service (or a `mailto:` URL) for the beta form. `REPLACE_ME` sends nothing.
- `INTEREST_FORM_ENDPOINT` — the same kind of URL for the interest form. `REPLACE_ME` sends nothing.
- `SHOW_MASTERCLASS` — `true` shows Tier 3. Set `false` to hide it.
- `ANALYTICS_SRC` and `ANALYTICS_DOMAIN` — leave both empty. No analytics script loads until both are set. Use a cookieless script.

`terms.html` is the draft terms, disclaimer, and privacy notice. Replace every `[PLACEHOLDER]` and have a lawyer review that page before you rely on it.

## Signup function

`api/signup.mjs` is a Node.js function for a separate Vercel project. GitHub Pages does not run it. `FORM_ENDPOINT` and `INTEREST_FORM_ENDPOINT` stay `REPLACE_ME`.

POST accepts JSON, urlencoded form data, and multipart form data. Field names match `/home/`: `first_name`, `last_name`, `mobile`, `email`, `consent` (must be `yes`), `form` (`beta` or `interest`), `interest_type` on the interest form only, and `company_website` (honeypot). Mobile is E.164-like: a leading plus and 8 to 15 digits. CORS allows `https://arturito7ei.github.io` only.

Each accepted attempt appends one consent row (email, form, interest type, consent text version, sha256 of the consent sentence, UTC time, page URL from the Referer, outcome). The page URL on a cross-origin POST is often only the site origin. Client IP is stored only when `CONSENT_LOG_IP` is `1` or `true`.

`DATABASE_URL` selects Neon's SQL-over-HTTP endpoint on that host. There is no Postgres npm package. `CONSENT_LOG_FILE` is a local JSONL stub and is not durable on Vercel. Leave it unset in production. The in-memory store is for tests. The rate limit is an in-memory window on one instance (8 POSTs per minute per client address). Instances do not share counters, and a new instance starts empty. It is best effort, not a global limit.

If any Mailchimp variable is missing or malformed, Mailchimp is not called, the log line is `not configured`, and the response is not success. New members are sent as `pending` (double opt-in). Merge tags sent: `FNAME`, `LNAME`, `PHONE`, `INTEREST`. Create `PHONE` and `INTEREST` on the audience as text fields. Tags are the form name and, for interest, the interest type. Slack, when its webhook is set, gets one line with the name, form, and interest type. That line has no email and no phone.

Environment variable names (values stay on the Vercel project, never in git):

- `DATABASE_URL`
- `CONSENT_TEXT_VERSION`
- `CONSENT_LOG_IP`
- `CONSENT_LOG_FILE`
- `MAILCHIMP_API_KEY`
- `MAILCHIMP_SERVER_PREFIX`
- `MAILCHIMP_AUDIENCE_ID`
- `SLACK_WEBHOOK_URL`
