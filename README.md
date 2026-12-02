# Silver Board (public demo)

Static replay of the 7Ei Silver Board room. Live sittings and advisor brains stay in the private product repo.

**Site:** https://arturito7ei.github.io/silver-board-site/

This snapshot is HTML/CSS/JS plus one canned example. No model API. No live session briefs.

The public host opens on a waitlist landing. `Watch a demo sitting` plays the recorded sitting. Localhost (`127.0.0.1`) still opens the room directly.

Nothing is signed up yet. Edit `site-config.js` only:

- `FORM_ENDPOINT` — set the HTTPS URL of a static form service (or a `mailto:` URL). `REPLACE_ME` sends nothing.
- `ANALYTICS_SRC` and `ANALYTICS_DOMAIN` — leave both empty. No analytics script loads until both are set. Use a cookieless script.

The waitlist asks for first name, last name, mobile number, and email. All four are required, and the consent box must be ticked or the form does not send. A hidden honeypot field stays in the form to catch spam. `terms.html` is the draft terms, disclaimer, and privacy notice. Replace every `[PLACEHOLDER]` and have a lawyer review that page before you rely on it.
