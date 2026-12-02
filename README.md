# Silver Board (public demo)

Static replay of the 7Ei Silver Board room. Live sittings and advisor brains stay in the private product repo.

**Site:** https://arturito7ei.github.io/silver-board-site/

This snapshot is HTML/CSS/JS plus one canned example. No model API. No live session briefs.

The public host opens on a center-stack landing: the title, two actions, a muted product loop, and the default table. `Express your interest` and `Beta / early access` open a sheet on small screens and a modal from 700px. `Watch a demo sitting` in the footer plays the recorded sitting. Localhost (`127.0.0.1`) still opens the room directly.

Nothing is signed up yet. Edit `site-config.js` only:

- `FORM_ENDPOINT` — set the HTTPS URL of a static form service (or a `mailto:` URL) for the beta / waitlist form. `REPLACE_ME` sends nothing.
- `INTEREST_FORM_ENDPOINT` — the same kind of URL for the interest form. `REPLACE_ME` sends nothing.
- `ANALYTICS_SRC` and `ANALYTICS_DOMAIN` — leave both empty. No analytics script loads until both are set. Use a cookieless script.

The beta form asks for first name, last name, mobile number, and email. The interest form asks for those four plus an interest type. Each form has its own required consent box, and neither sends until that box is ticked. A hidden honeypot field stays in each form to catch spam. `terms.html` is the draft terms, disclaimer, and privacy notice. Replace every `[PLACEHOLDER]` and have a lawyer review that page before you rely on it.
