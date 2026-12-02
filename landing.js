/* Public landing: waitlist form and cookieless analytics slot.
   The room (app.js) calls bindPublicLanding on the static host only. */
function formEndpoint(value) {
  const endpoint = String(value || "").trim();
  if (!endpoint || /REPLACE_ME/i.test(endpoint)) return "";
  if (/^https:\/\//i.test(endpoint)) return endpoint;
  if (/^mailto:/i.test(endpoint)) return endpoint;
  return "";
}

function analyticsConfig(cfg) {
  const src = String(cfg.ANALYTICS_SRC || "").trim();
  const domain = String(cfg.ANALYTICS_DOMAIN || "").trim();
  if (!src || !domain) return null;
  if (/REPLACE_ME/i.test(src) || /REPLACE_ME/i.test(domain)) return null;
  if (!/^https:\/\//i.test(src)) return null;
  return { src, domain };
}

let landingAnalytics = null;

function mountAnalytics(cfg) {
  landingAnalytics = analyticsConfig(cfg);
  if (!landingAnalytics) return;
  window.plausible = window.plausible || function () {
    (window.plausible.q = window.plausible.q || []).push(arguments);
  };
  const script = document.createElement("script");
  script.defer = true;
  script.dataset.domain = landingAnalytics.domain;
  script.src = landingAnalytics.src;
  document.head.appendChild(script);
}

function trackLanding(name) {
  if (!landingAnalytics) return;
  if (typeof window.plausible === "function") window.plausible(name);
}

const WAITLIST_FIELDS = ["first_name", "last_name", "mobile", "email", "consent"];
const CONSENT_ERROR = "Tick the box to agree before joining. We will not add you to the waitlist without that consent.";

function setWaitlistStatus(text) {
  const status = document.getElementById("waitlistStatus");
  if (status) status.textContent = text;
}

function setWaitlistError(text) {
  const error = document.getElementById("waitlistError");
  const consent = document.getElementById("waitlistConsent");
  if (error) error.textContent = text || "";
  if (consent) consent.setAttribute("aria-invalid", text ? "true" : "false");
}

function consentBox(form) {
  return form.querySelector("[name=consent]");
}

function consentIsChecked(form) {
  const box = consentBox(form);
  if (!box) return false;
  if (box.checked) {
    box.setCustomValidity("");
    return true;
  }
  box.setCustomValidity(CONSENT_ERROR);
  return false;
}

function waitlistPayload(form) {
  const data = new FormData(form);
  const body = new FormData();
  for (const key of WAITLIST_FIELDS) {
    const value = data.get(key);
    body.append(key, value == null ? "" : String(value).trim());
  }
  return body;
}

function waitlistBody(form) {
  const lines = [];
  for (const [key, value] of waitlistPayload(form).entries()) {
    lines.push(`${key}: ${value}`);
  }
  return lines.join("\n");
}

async function submitWaitlist(form, endpoint) {
  if (!endpoint) {
    setWaitlistStatus("The waitlist is not open yet. We did not send your details.");
    return;
  }
  if (endpoint.startsWith("mailto:")) {
    const join = endpoint.includes("?") ? "&" : "?";
    const href = `${endpoint}${join}subject=${encodeURIComponent("Silver Board waitlist")}&body=${encodeURIComponent(waitlistBody(form))}`;
    window.location.href = href;
    setWaitlistStatus("Your email app is open. Send the message to join the list.");
    return;
  }
  const response = await fetch(endpoint, {
    method: "POST",
    body: waitlistPayload(form),
    headers: { Accept: "application/json" },
    mode: "cors",
    credentials: "omit",
  });
  if (!response.ok) throw new Error(String(response.status));
  form.reset();
  setWaitlistStatus("You are on the list. We will contact you when a seat opens.");
}

function bindPublicLanding(hooks) {
  const cfg = window.SILVER_BOARD || {};
  mountAnalytics(cfg);
  const form = document.getElementById("waitlistForm");
  const endpoint = formEndpoint(cfg.FORM_ENDPOINT);
  if (form) {
    form.noValidate = true;
    if (endpoint) form.action = endpoint;
    const consent = consentBox(form);
    if (consent) {
      consent.addEventListener("change", () => {
        if (consent.checked) {
          consent.setCustomValidity("");
          setWaitlistError("");
        }
      });
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const honey = form.querySelector("[name=company_website]");
      if (honey && String(honey.value || "").trim()) {
        setWaitlistError("");
        setWaitlistStatus(
          endpoint
            ? "You are on the list. We will contact you when a seat opens."
            : "The waitlist is not open yet. We did not send your details.",
        );
        form.reset();
        return;
      }
      const agreed = consentIsChecked(form);
      setWaitlistError(agreed ? "" : CONSENT_ERROR);
      if (!agreed) {
        if (consent) consent.focus();
        return;
      }
      if (!form.reportValidity()) return;
      trackLanding("waitlist_submit");
      const button = form.querySelector("[type=submit]");
      if (button) button.disabled = true;
      submitWaitlist(form, endpoint)
        .catch(() => {
          setWaitlistStatus("We could not send the form. Try again later.");
        })
        .finally(() => {
          if (button) button.disabled = false;
        });
    });
  }
  const watch = document.getElementById("watchDemo");
  if (watch) {
    watch.addEventListener("click", () => {
      trackLanding("demo_click");
      if (hooks && typeof hooks.onDemo === "function") hooks.onDemo();
    });
  }
  const back = document.getElementById("topbarWaitlist");
  if (back) {
    back.addEventListener("click", () => {
      if (hooks && typeof hooks.onShowLanding === "function") hooks.onShowLanding({ focus: true });
    });
  }
}
