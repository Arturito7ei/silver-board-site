# Silver Board (public demo)

Static replay of the 7Ei Silver Board room. Live sittings and advisor brains stay in the private product repo.

**Site:** https://arturito7ei.github.io/silver-board-site/

This snapshot is HTML/CSS/JS plus one canned example. No model API. No live session briefs.

The public host opens on a waitlist landing. `Watch a demo sitting` plays the recorded sitting. Localhost (`127.0.0.1`) still opens the room directly.

Nothing is signed up yet. Edit `site-config.js` only:

- `FORM_ENDPOINT` — set the HTTPS URL of a static form service (or a `mailto:` URL). `REPLACE_ME` sends nothing.
- `ANALYTICS_SRC` and `ANALYTICS_DOMAIN` — leave both empty. No analytics script loads until both are set. Use a cookieless script.
