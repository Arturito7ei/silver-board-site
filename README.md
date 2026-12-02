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
