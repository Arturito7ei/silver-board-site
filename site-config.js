/* Owner config for the public landing. No secrets belong in this file.
   Fill these before the waitlist or analytics can run:

   1. FORM_ENDPOINT
      Replace REPLACE_ME with the HTTPS URL of a static form service.
      You can use a mailto: URL instead (the visitor's email app opens).
      While this is REPLACE_ME, the form does not send anything.

   2. INTEREST_FORM_ENDPOINT
      Same rules as FORM_ENDPOINT, for the Express your interest form.
      While this is REPLACE_ME, that form does not send anything.

   3. SHOW_MASTERCLASS
      true shows Tier 3 (Masterclass) on /home/. Set false to hide that tier.
      Default is true. There is no price and no button on that tier.

   4. ANALYTICS_SRC and ANALYTICS_DOMAIN
      Leave both empty and no analytics script loads.
      Cookieless example (Plausible):
        ANALYTICS_SRC = "https://plausible.io/js/script.js"
        ANALYTICS_DOMAIN = "arturito7ei.github.io"
      Events: waitlist_submit, interest_submit, demo_click.
*/
const FORM_ENDPOINT = "https://silver-board-signup.vercel.app/api/signup";
const INTEREST_FORM_ENDPOINT = "https://silver-board-signup.vercel.app/api/signup";
const SHOW_MASTERCLASS = true;
const ANALYTICS_SRC = "";
const ANALYTICS_DOMAIN = "";

window.SILVER_BOARD = {
  FORM_ENDPOINT,
  INTEREST_FORM_ENDPOINT,
  SHOW_MASTERCLASS,
  ANALYTICS_SRC,
  ANALYTICS_DOMAIN,
};
