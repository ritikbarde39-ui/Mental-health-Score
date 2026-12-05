/* ==========================================================================
   Mental Health Score AI – Frontend logic
   Vanilla JavaScript · talks to the existing FastAPI backend
   ========================================================================== */

"use strict";

/* --------------------------------------------------------------------------
   1. CONFIGURATION  ← change the backend address here (and only here)
   -------------------------------------------------------------------------- */
const CONFIG = {
  API_BASE_URL: "https://mental-health-score-ad1k.onrender.com", // where your FastAPI server runs
  PREDICT_PATH: "/predict",              // POST endpoint
  REQUEST_TIMEOUT_MS: 20000              // give up after 20 seconds
};
const PREDICT_URL = CONFIG.API_BASE_URL.replace(/\/+$/, "") + CONFIG.PREDICT_PATH;

/* --------------------------------------------------------------------------
   2. FIELD DEFINITIONS – exactly the 12 fields the backend expects
      type "int"    → whole number
      type "float"  → any number
      type "select" → must equal one of the backend's allowed strings
   -------------------------------------------------------------------------- */
const FIELDS = [
  { key: "age",                     label: "Age",                         type: "int",   min: 10, max: 100 },
  { key: "gender",                  label: "Gender",                      type: "select", options: ["Male", "Female"] },
  { key: "country",                 label: "Country",                     type: "select", options: ["Other", "India", "USA", "Canada", "Australia", "UK", "Germany", "Mexico", "Turkey", "France"] },
  { key: "academic_level",          label: "Academic Level",              type: "select", options: ["Undergraduate", "Graduate", "High School"] },
  { key: "most_used_platform",      label: "Most Used Platform",          type: "select", options: ["Facebook", "LinkedIn", "Instagram", "Snapchat", "Twitter", "YouTube", "TikTok", "LINE", "KakaoTalk", "VKontakte", "WhatsApp", "WeChat"] },
  { key: "purpose_of_use",          label: "Purpose of Use",              type: "select", options: ["Networking", "Education", "Entertainment", "News"] },
  { key: "avg_daily_usage_hours",   label: "Average Daily Usage (hours)", type: "float", min: 0, max: 24 },
  { key: "daily_unlocks",           label: "Daily Unlocks",               type: "int",   min: 0, max: null },
  { key: "study_hours",             label: "Study Hours",                 type: "float", min: 0, max: 24 },
  { key: "physical_activity_hours", label: "Physical Activity (hours)",   type: "float", min: 0, max: 24 },
  { key: "sleep_hours_per_night",   label: "Sleep (hours / night)",       type: "float", min: 0, max: 24 },
  { key: "stress_level",            label: "Stress Level",                type: "select", options: ["Low", "Medium", "High", "Very High"] }
];

/* --------------------------------------------------------------------------
   3. DOM REFERENCES
   -------------------------------------------------------------------------- */
const $ = (id) => document.getElementById(id);
const form        = $("predictForm");
const submitBtn   = $("submitBtn");
const loadingEl   = $("loading");
const resultsEl   = $("results");
const apiAlert    = $("apiAlert");
const summaryErr  = $("formSummaryErr");
const progressBar = $("progressBar");
const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* --------------------------------------------------------------------------
   4. VALIDATION
   -------------------------------------------------------------------------- */

/** Validate one field. Returns { valid, message, value }. */
function validateField(def) {
  const el = $(def.key);
  const raw = (el.value ?? "").toString().trim();

  if (raw === "") {
    return { valid: false, message: def.type === "select" ? "Please select an option." : "This field is required." };
  }

  if (def.type === "select") {
    return def.options.includes(raw)
      ? { valid: true, value: raw }
      : { valid: false, message: "Please choose one of the listed options." };
  }

  // Numeric fields
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return { valid: false, message: "Please enter a valid number." };
  }
  if (def.type === "int" && !Number.isInteger(num)) {
    return { valid: false, message: "Please enter a whole number (no decimals)." };
  }
  if (def.min !== null && num < def.min) {
    return { valid: false, message: `Value must be at least ${def.min}.` };
  }
  if (def.max !== null && num > def.max) {
    return { valid: false, message: `Value must be at most ${def.max}.` };
  }
  return { valid: true, value: num };
}

/** Show / clear the error state of a field's wrapper. */
function setFieldState(key, valid, message) {
  const field = $(key).closest(".field");
  const err = $(`${key}-err`);
  field.classList.toggle("invalid", !valid);
  field.classList.toggle("valid", valid);
  err.textContent = valid ? "" : message;
  $(key).setAttribute("aria-invalid", String(!valid));
}

/** Clear all visual validation states. */
function clearFieldStates() {
  FIELDS.forEach(({ key }) => {
    const field = $(key).closest(".field");
    field.classList.remove("invalid", "valid");
    $(`${key}-err`).textContent = "";
    $(key).removeAttribute("aria-invalid");
  });
  summaryErr.hidden = true;
}

/** Validate the whole form and build the payload. */
function validateForm() {
  const payload = {};
  const errors = [];

  FIELDS.forEach((def) => {
    const res = validateField(def);
    setFieldState(def.key, res.valid, res.message);
    if (res.valid) payload[def.key] = res.value;
    else errors.push(def.key);
  });

  return { ok: errors.length === 0, payload, errors };
}

/** Update the sidebar progress bar from the number of valid-looking fields. */
function updateProgress() {
  const done = FIELDS.filter((def) => ($(def.key).value ?? "").toString().trim() !== "").length;
  $("progressCount").textContent = done;
  progressBar.style.width = `${(done / FIELDS.length) * 100}%`;
  $("progress").setAttribute("aria-valuenow", done);
}

/* --------------------------------------------------------------------------
   5. API CALL
   -------------------------------------------------------------------------- */

/** Custom error so the UI can tell failure types apart. */
class ApiError extends Error {
  constructor(kind, message, fieldErrors) {
    super(message);
    this.kind = kind;               // "network" | "timeout" | "validation" | "server" | "response"
    this.fieldErrors = fieldErrors; // { fieldKey: message } for 422 responses
  }
}

/** POST the payload to FastAPI and return the numeric prediction. */
async function requestPrediction(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG.REQUEST_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(PREDICT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new ApiError("timeout", "The server took too long to respond. Please try again.");
    }
    // fetch() rejects with TypeError when the server is down, the URL is wrong, or CORS blocks the request
    throw new ApiError("network",
      `Could not reach the backend at ${CONFIG.API_BASE_URL}.\n` +
      "• Make sure the FastAPI server is running.\n" +
      "• Make sure the URL in CONFIG (script.js) is correct.\n" +
      "• If the server is running, your backend may need CORS enabled (see the setup notes).");
  } finally {
    clearTimeout(timer);
  }

  // Try to read the body as JSON (may fail for HTML error pages)
  let body = null;
  try { body = await response.json(); } catch (_) { /* ignore */ }

  if (response.status === 422) {
    throw new ApiError("validation", "The server rejected some of the values.", parseFastApiErrors(body));
  }
  if (!response.ok) {
    const detail = body && typeof body.detail === "string" ? ` (${body.detail})` : "";
    throw new ApiError("server", `The server returned an error (HTTP ${response.status})${detail}. Please try again later.`);
  }

  // Read the real prediction – never invent one
  const score = body ? body.predicted_mental_health_score : undefined;
  if (typeof score !== "number" || !Number.isFinite(score)) {
    throw new ApiError("response", "The server replied, but the response did not contain a valid 'predicted_mental_health_score'.");
  }
  return score;
}

/** Convert FastAPI/Pydantic 422 detail into { fieldKey: message }. */
function parseFastApiErrors(body) {
  const out = {};
  if (body && Array.isArray(body.detail)) {
    body.detail.forEach((item) => {
      const loc = Array.isArray(item.loc) ? item.loc : [];
      const key = loc[loc.length - 1];
      if (FIELDS.some((f) => f.key === key)) out[key] = item.msg || "Invalid value.";
    });
  }
  return out;
}

/* --------------------------------------------------------------------------
   6. UI STATE HELPERS
   -------------------------------------------------------------------------- */
function showAlert(title, message) {
  $("apiAlertTitle").textContent = title;
  $("apiAlertMsg").textContent = message;
  apiAlert.hidden = false;
  apiAlert.scrollIntoView({ behavior: "smooth", block: "center" });
}
function hideAlert() { apiAlert.hidden = true; }

function setLoading(isLoading) {
  loadingEl.hidden = !isLoading;
  submitBtn.disabled = isLoading;
  submitBtn.classList.toggle("busy", isLoading);
  submitBtn.querySelector(".btn-label").textContent = isLoading ? "Predicting…" : "Predict Score";
  document.body.style.overflow = isLoading ? "hidden" : "";
}

/** Animate a number from 0 to `target` (2 decimals, matching the backend rounding). */
function animateNumber(el, target, duration = 1400) {
  if (prefersReducedMotion) { el.textContent = target.toFixed(2); return; }
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = (target * eased).toFixed(2);
    if (t < 1) requestAnimationFrame(tick); else el.textContent = target.toFixed(2);
  };
  requestAnimationFrame(tick);
}

/** Render the result card + input summary. */
function showResults(score, payload) {
  // Score
  animateNumber($("scoreValue"), score);
  $("scoreSr").textContent = `Predicted mental health score: ${score.toFixed(2)}`;

  // Input summary
  const list = $("summaryList");
  list.replaceChildren();
  FIELDS.forEach((def) => {
    const row = document.createElement("div");
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = def.label;
    dd.textContent = String(payload[def.key]); // textContent → safe from injection
    row.append(dt, dd);
    list.appendChild(row);
  });

  // Swap form ↔ results
  document.querySelector(".dash-wrap").hidden = true;
  resultsEl.hidden = false;
  resultsEl.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "start" });
  resultsEl.focus({ preventScroll: true });
}

function showForm() {
  resultsEl.hidden = true;
  document.querySelector(".dash-wrap").hidden = false;
  document.getElementById("predict").scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "start" });
}

/* --------------------------------------------------------------------------
   7. EVENT HANDLERS
   -------------------------------------------------------------------------- */
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  hideAlert();

  const { ok, payload, errors } = validateForm();
  if (!ok) {
    summaryErr.textContent = `Please fix ${errors.length} highlighted field${errors.length > 1 ? "s" : ""} before predicting.`;
    summaryErr.hidden = false;
    const first = $(errors[0]);
    first.closest(".field").classList.add("shake");
    setTimeout(() => first.closest(".field").classList.remove("shake"), 450);
    first.focus();
    return;
  }
  summaryErr.hidden = true;

  setLoading(true);
  try {
    const score = await requestPrediction(payload);
    setLoading(false);
    showResults(score, payload);
  } catch (err) {
    setLoading(false);
    handleApiError(err);
  }
});

function handleApiError(err) {
  if (!(err instanceof ApiError)) {
    showAlert("Unexpected error", "Something unexpected happened. Please try again.");
    console.error(err);
    return;
  }
  switch (err.kind) {
    case "validation": {
      const entries = Object.entries(err.fieldErrors || {});
      entries.forEach(([key, msg]) => setFieldState(key, false, msg));
      showAlert("Invalid input", entries.length
        ? "The server rejected the highlighted fields. Please correct them and try again."
        : err.message);
      if (entries.length) $(entries[0][0]).focus();
      break;
    }
    case "network":  showAlert("Backend unavailable", err.message); updateApiStatus(false); break;
    case "timeout":  showAlert("Request timed out", err.message); break;
    case "server":   showAlert("Server error", err.message); break;
    default:         showAlert("Unexpected response", err.message);
  }
}

// Live validation: validate a field once the user has interacted with it
FIELDS.forEach((def) => {
  const el = $(def.key);
  const revalidate = () => {
    updateProgress();
    const field = el.closest(".field");
    // Only show errors after first touch; always clear errors once fixed
    if (field.classList.contains("invalid") || field.dataset.touched) {
      const res = validateField(def);
      setFieldState(def.key, res.valid, res.message);
    }
  };
  el.addEventListener("input", revalidate);
  el.addEventListener("change", revalidate);
  el.addEventListener("blur", () => {
    if ((el.value ?? "") !== "") el.closest(".field").dataset.touched = "1";
    revalidate();
  });
});

// Reset
form.addEventListener("reset", () => {
  clearFieldStates();
  hideAlert();
  FIELDS.forEach(({ key }) => delete $(key).closest(".field").dataset.touched);
  // Wait for the browser to actually clear the values, then update progress
  setTimeout(updateProgress, 0);
});

$("againBtn").addEventListener("click", () => {
  form.reset();
  showForm();
});
$("apiAlertClose").addEventListener("click", hideAlert);

/* --------------------------------------------------------------------------
   8. NAVIGATION, SCROLL EFFECTS, BACKEND STATUS
   -------------------------------------------------------------------------- */
const nav = $("nav");
const burger = $("burger");
const navLinks = $("navLinks");

window.addEventListener("scroll", () => nav.classList.toggle("scrolled", window.scrollY > 20), { passive: true });
nav.classList.toggle("scrolled", window.scrollY > 20);

function closeMenu() { burger.setAttribute("aria-expanded", "false"); navLinks.classList.remove("open"); }
burger.addEventListener("click", () => {
  const open = burger.getAttribute("aria-expanded") === "true";
  burger.setAttribute("aria-expanded", String(!open));
  navLinks.classList.toggle("open", !open);
});
navLinks.querySelectorAll("a").forEach((a) => a.addEventListener("click", closeMenu));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

// Scroll-reveal
const revealEls = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in window && !prefersReducedMotion) {
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
  }, { threshold: 0.12 });
  revealEls.forEach((el, i) => { el.style.transitionDelay = `${(i % 3) * 90}ms`; io.observe(el); });
} else {
  revealEls.forEach((el) => el.classList.add("in"));
}

// Highlight the active nav link
const sections = ["home", "features", "how", "predict"].map((id) => $(id));
const spy = new IntersectionObserver((entries) => {
  entries.forEach((e) => {
    if (e.isIntersecting) {
      navLinks.querySelectorAll("a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === `#${e.target.id}`));
    }
  });
}, { rootMargin: "-45% 0px -50% 0px" });
sections.forEach((s) => s && spy.observe(s));

// Backend status pill (simple reachability check on the API root)
function updateApiStatus(online) {
  const pill = $("apiStatus");
  pill.classList.toggle("online", online);
  pill.classList.toggle("offline", !online);
  $("apiStatusText").textContent = online ? "API online" : "API offline";
}
async function checkBackend() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    // Any HTTP response (even an error status) proves the server is up.
    await fetch(CONFIG.API_BASE_URL.replace(/\/+$/, "") + "/", { signal: controller.signal });
    updateApiStatus(true);
  } catch (_) {
    updateApiStatus(false);
  } finally {
    clearTimeout(timer);
  }
}

/* --------------------------------------------------------------------------
   9. INIT
   -------------------------------------------------------------------------- */
$("year").textContent = new Date().getFullYear();
updateProgress();
checkBackend();
