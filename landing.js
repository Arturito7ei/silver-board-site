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

function setWaitlistStatus(text) {
  const status = document.getElementById("waitlistStatus");
  if (status) status.textContent = text;
}

function waitlistBody(form) {
  const data = new FormData(form);
  data.delete("company_website");
  const lines = [];
  for (const [key, value] of data.entries()) {
    lines.push(`${key}: ${String(value).trim()}`);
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
  const body = new FormData(form);
  body.delete("company_website");
  const response = await fetch(endpoint, {
    method: "POST",
    body,
    headers: { Accept: "application/json" },
    mode: "cors",
    credentials: "omit",
  });
  if (!response.ok) throw new Error(String(response.status));
  form.reset();
  setWaitlistStatus("You are on the list. We will email you when a seat opens.");
}

function bindPublicLanding(hooks) {
  const cfg = window.SILVER_BOARD || {};
  mountAnalytics(cfg);
  const form = document.getElementById("waitlistForm");
  const endpoint = formEndpoint(cfg.FORM_ENDPOINT);
  if (form) {
    if (endpoint) form.action = endpoint;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const honey = form.querySelector("[name=company_website]");
      if (honey && String(honey.value || "").trim()) {
        setWaitlistStatus(
          endpoint
            ? "You are on the list. We will email you when a seat opens."
            : "The waitlist is not open yet. We did not send your details.",
        );
        form.reset();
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
