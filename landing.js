/* /home/ landing: waitlist form, interest form, and a cookieless analytics slot.
   This file initialises itself. The demo at the site root does not load it. */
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

const WAITLIST_FIELDS = ["form", "first_name", "last_name", "mobile", "email", "consent"];
const INTEREST_FIELDS = ["form", "first_name", "last_name", "mobile", "email", "interest_type", "consent"];
const WAITLIST_CONSENT_ERROR = "Tick the box to agree before joining. We will not add you to the waitlist without that consent.";
const INTEREST_CONSENT_ERROR = "Tick the box to agree before sending. We will not send your details without that consent.";
const WAITLIST_CLOSED = "The waitlist is not open yet. We did not send your details.";
const INTEREST_CLOSED = "The interest form is not open yet. We did not send your details.";
const SEND_ERROR = "We could not send the form. Try again later.";
const RATE_ERROR = "Too many attempts. Wait a minute and try again.";

let sheetOpener = null;

function setFormText(id, text) {
  const node = document.getElementById(id);
  if (node) node.textContent = text || "";
}

function revealFormMessage(id) {
  const node = document.getElementById(id);
  const dialog = node && node.closest("dialog");
  if (!node || !node.textContent || !dialog) return;
  const pad = 12;
  const nodeBox = node.getBoundingClientRect();
  const dialogBox = dialog.getBoundingClientRect();
  const pastBottom = nodeBox.bottom - (dialogBox.bottom - pad);
  const pastTop = dialogBox.top + pad - nodeBox.top;
  if (pastBottom > 0) dialog.scrollBy(0, pastBottom);
  else if (pastTop > 0) dialog.scrollBy(0, -pastTop);
}

function showFormMessage(id, text) {
  setFormText(id, text);
  revealFormMessage(id);
  if (typeof requestAnimationFrame !== "function") return;
  requestAnimationFrame(() => requestAnimationFrame(() => revealFormMessage(id)));
}

function consentBox(form) {
  return form.querySelector("[name=consent]");
}

function consentIsChecked(form, message) {
  const box = consentBox(form);
  if (!box) return false;
  if (box.checked) {
    box.setCustomValidity("");
    return true;
  }
  box.setCustomValidity(message);
  return false;
}

function formPayload(form, fields) {
  const data = new FormData(form);
  const body = new URLSearchParams();
  for (const key of fields) {
    const value = data.get(key);
    body.set(key, value == null ? "" : String(value).trim());
  }
  return body;
}

function payloadText(form, fields) {
  const lines = [];
  for (const [key, value] of formPayload(form, fields).entries()) {
    lines.push(`${key}: ${value}`);
  }
  return lines.join("\n");
}

async function submitNamedForm(form, endpoint, fields, copy) {
  if (!endpoint) {
    setFormText(copy.statusId, copy.closed);
    return;
  }
  if (endpoint.startsWith("mailto:")) {
    const join = endpoint.includes("?") ? "&" : "?";
    const href = `${endpoint}${join}subject=${encodeURIComponent(copy.subject)}&body=${encodeURIComponent(payloadText(form, fields))}`;
    window.location.href = href;
    setFormText(copy.statusId, copy.mailto);
    return;
  }
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      body: formPayload(form, fields).toString(),
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      mode: "cors",
      credentials: "omit",
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(15000)
        : undefined,
    });
  } catch {
    const failure = new Error("network");
    failure.status = 0;
    throw failure;
  }
  if (!response.ok) {
    const failure = new Error(String(response.status));
    failure.status = response.status;
    throw failure;
  }
  form.reset();
  setFormText(copy.errorId, "");
  showFormMessage(copy.statusId, copy.success);
}

function bindNamedForm(form, endpoint, fields, copy) {
  if (!form) return;
  form.noValidate = true;
  if (endpoint) form.action = endpoint;
  const consent = consentBox(form);
  if (consent) {
    consent.addEventListener("change", () => {
      if (consent.checked) {
        consent.setCustomValidity("");
        setFormText(copy.errorId, "");
        consent.setAttribute("aria-invalid", "false");
      }
    });
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const honey = form.querySelector("[name=company_website]");
    if (honey && String(honey.value || "").trim()) {
      setFormText(copy.errorId, "");
      if (consent) consent.setAttribute("aria-invalid", "false");
      setFormText(copy.statusId, endpoint ? copy.success : copy.closed);
      form.reset();
      return;
    }
    const agreed = consentIsChecked(form, copy.consentError);
    setFormText(copy.errorId, agreed ? "" : copy.consentError);
    if (consent) consent.setAttribute("aria-invalid", agreed ? "false" : "true");
    if (!agreed) {
      if (consent) consent.focus();
      return;
    }
    if (!form.reportValidity()) return;
    trackLanding(copy.eventName);
    const button = form.querySelector("[type=submit]");
    const label = button ? button.textContent : "";
    setFormText(copy.errorId, "");
    setFormText(copy.statusId, "");
    if (button) {
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      button.textContent = "Sending…";
    }
    submitNamedForm(form, endpoint, fields, copy)
      .catch((err) => {
        setFormText(copy.statusId, "");
        showFormMessage(copy.errorId, err && err.status === 429 ? RATE_ERROR : SEND_ERROR);
      })
      .finally(() => {
        if (button) {
          button.disabled = false;
          button.removeAttribute("aria-busy");
          button.textContent = label;
        }
        revealFormMessage(copy.statusId);
        revealFormMessage(copy.errorId);
        if (typeof requestAnimationFrame !== "function") return;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          revealFormMessage(copy.statusId);
          revealFormMessage(copy.errorId);
        }));
      });
  });
}

function closeOpenSheets() {
  document.querySelectorAll("dialog.sheet[open]").forEach((dialog) => dialog.close());
}

function openSheet(id, opener) {
  const dialog = document.getElementById(id);
  if (!dialog || typeof dialog.showModal !== "function" || dialog.open) return;
  closeOpenSheets();
  sheetOpener = opener || null;
  dialog.showModal();
  document.body.classList.add("form-open");
}

function bindSheets() {
  document.querySelectorAll("[data-open]").forEach((button) => {
    button.addEventListener("click", () => {
      openSheet(button.getAttribute("data-open"), button);
      const preset = button.getAttribute("data-interest");
      if (!preset) return;
      const select = document.querySelector("#interestForm [name=interest_type]");
      if (select && [...select.options].some((option) => option.value === preset)) select.value = preset;
    });
  });
  document.querySelectorAll("dialog.sheet").forEach((dialog) => {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
      if (!document.querySelector("dialog.sheet[open]")) document.body.classList.remove("form-open");
      const opener = sheetOpener;
      sheetOpener = null;
      if (opener && typeof opener.focus === "function") opener.focus();
    });
    dialog.querySelectorAll("[data-close]").forEach((button) => {
      button.addEventListener("click", () => dialog.close());
    });
  });
  const which = new URLSearchParams(location.search).get("form");
  if (which === "interest" || which === "beta") {
    openSheet(which, document.querySelector(`[data-open="${which}"]`));
  }
}

function bindDemoMotion() {
  const video = document.querySelector(".demo-video");
  if (!video) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const apply = () => {
    if (reduce.matches) {
      video.pause();
      video.autoplay = false;
      return;
    }
    const play = video.play();
    if (play && typeof play.catch === "function") play.catch(() => {});
  };
  apply();
  if (typeof reduce.addEventListener === "function") reduce.addEventListener("change", apply);
}

function applyLandingFlags(cfg) {
  if (cfg.SHOW_MASTERCLASS === false) {
    const tier = document.getElementById("tierMasterclass");
    if (tier) tier.hidden = true;
  }
}

function bindPublicLanding(hooks) {
  const cfg = window.SILVER_BOARD || {};
  mountAnalytics(cfg);
  applyLandingFlags(cfg);
  bindSheets();
  bindDemoMotion();
  bindNamedForm(document.getElementById("waitlistForm"), formEndpoint(cfg.FORM_ENDPOINT), WAITLIST_FIELDS, {
    statusId: "waitlistStatus",
    errorId: "waitlistError",
    consentError: WAITLIST_CONSENT_ERROR,
    closed: WAITLIST_CLOSED,
    success: "You are on the list. We will contact you when a seat opens.",
    mailto: "Your email app is open. Send the message to join the list.",
    subject: "Silver Board waitlist",
    eventName: "waitlist_submit",
  });
  bindNamedForm(document.getElementById("interestForm"), formEndpoint(cfg.INTEREST_FORM_ENDPOINT), INTEREST_FIELDS, {
    statusId: "interestStatus",
    errorId: "interestError",
    consentError: INTEREST_CONSENT_ERROR,
    closed: INTEREST_CLOSED,
    success: "We have your interest. We will contact you about that only.",
    mailto: "Your email app is open. Send the message to share your interest.",
    subject: "Silver Board interest",
    eventName: "interest_submit",
  });
  const watch = document.getElementById("watchDemo");
  if (watch) {
    watch.addEventListener("click", () => {
      closeOpenSheets();
      trackLanding("demo_click");
      if (hooks && typeof hooks.onDemo === "function") hooks.onDemo();
    });
  }
  const back = document.getElementById("topbarWaitlist");
  if (back && back.tagName !== "A") {
    back.addEventListener("click", () => {
      if (hooks && typeof hooks.onShowLanding === "function") hooks.onShowLanding({ focus: true });
    });
  }
}

if (document.getElementById("waitlistForm") || document.getElementById("interestForm")) {
  bindPublicLanding();
}
