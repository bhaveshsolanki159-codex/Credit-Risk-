(() => {
  "use strict";

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const form = $("form");
  const verdict = $("verdict");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const state = {
    useLenderFields: true,
    threshold: null, // 0 to 1, comes from the server
  };

  const pct = (x) => `${Math.round(x * 100)}%`;
  const radioValue = (name) => {
    const el = form.querySelector(`input[name="${name}"]:checked`);
    return el ? el.value : "";
  };
  const num = (id) => {
    const v = $(id).value.trim();
    return v === "" ? NaN : Number(v);
  };

  // ---------- theme ----------
  const root = document.documentElement;
  try {
    const saved = localStorage.getItem("theme");
    if (saved === "dark" || saved === "light") root.dataset.theme = saved;
  } catch (e) { /* storage can be blocked, that is fine */ }

  $("themeToggle").addEventListener("click", () => {
    const isDark = root.dataset.theme
      ? root.dataset.theme === "dark"
      : window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = isDark ? "light" : "dark";
    try { localStorage.setItem("theme", root.dataset.theme); } catch (e) { /* ignore */ }
  });

  // ---------- decorative rosette ----------
  (function drawRosette() {
    const svg = $("rosette");
    const ns = "http://www.w3.org/2000/svg";
    for (let i = 0; i < 48; i++) {
      const e = document.createElementNS(ns, "ellipse");
      e.setAttribute("rx", 330);
      e.setAttribute("ry", 90);
      e.setAttribute("transform", `rotate(${(i * 180) / 48})`);
      svg.appendChild(e);
    }
    const c = document.createElementNS(ns, "circle");
    c.setAttribute("r", 340);
    svg.appendChild(c);
  })();

  // ---------- load settings from the server ----------
  function applyFlagLine() {
    const flagLine = $("flagLine");
    if (state.threshold === null) { flagLine.hidden = true; return; }
    const t = state.threshold * 100;
    $("zoneOk").style.width = `${t}%`;
    $("zoneFlag").style.left = `${t}%`;
    flagLine.style.left = `${t}%`;
    flagLine.classList.toggle("flag-left", t < 14);
    flagLine.classList.toggle("flag-right", t > 86);
    $("flagLabel").textContent = `Flag line ${pct(state.threshold)}`;
    flagLine.hidden = false;
  }

  function applyLenderFields() {
    $("lenderFields").hidden = !state.useLenderFields;
  }

  async function loadMeta() {
    try {
      const res = await fetch("/api/meta");
      if (!res.ok) throw new Error("meta failed");
      const meta = await res.json();
      state.useLenderFields = !!meta.use_lender_fields;
      state.threshold = typeof meta.threshold === "number" ? meta.threshold : null;
    } catch (e) {
      // If the server is not reachable the form still works; the flag line appears after the first result.
    }
    applyLenderFields();
    applyFlagLine();
  }

  // ---------- loan share of income (live) ----------
  function updateShare() {
    const income = num("income");
    const amnt = num("amnt");
    const out = $("shareValue");
    if (income > 0 && amnt > 0) {
      out.textContent = `${Math.round((amnt / income) * 100)}%`;
    } else {
      out.textContent = "–";
    }
  }
  $("income").addEventListener("input", updateShare);
  $("amnt").addEventListener("input", updateShare);

  // ---------- validation ----------
  const errEl = (key) => $(`err-${key}`);

  function setError(key, message) {
    const el = errEl(key);
    if (!el) return;
    el.textContent = message || "";
    const box = el.parentElement.querySelector(".field, .seg");
    if (box) box.classList.toggle("invalid", !!message);
    const input = $(key);
    if (input) input.setAttribute("aria-invalid", message ? "true" : "false");
  }

  function clearErrors() {
    ["age", "income", "emp", "home", "intent", "amnt", "grade", "rate", "prior", "hist"].forEach((k) => setError(k, ""));
    $("formError").textContent = "";
  }

  function validate() {
    clearErrors();
    const errors = {};
    const age = num("age");
    const income = num("income");
    const emp = num("emp");
    const amnt = num("amnt");
    const hist = num("hist");

    if (!Number.isInteger(age)) errors.age = "Enter the age as a whole number.";
    else if (age < 18 || age > 100) errors.age = "Age must be between 18 and 100.";

    if (!(income > 0)) errors.income = "Enter a yearly income above 0.";
    else if (income > 1000000) errors.income = "Incomes above $1,000,000 are outside what the model was trained on.";

    if (Number.isNaN(emp)) errors.emp = "Enter how many years the applicant has been in their job. Use 0 if less than a year.";
    else if (emp < 0 || emp > 60) errors.emp = "Years in job must be between 0 and 60.";
    else if (Number.isInteger(age) && emp > age) errors.emp = "Time in job cannot be longer than the applicant's age.";

    if (!radioValue("home")) errors.home = "Pick one.";
    if (!$("intent").value) errors.intent = "Choose a purpose.";

    if (!(amnt > 0)) errors.amnt = "Enter a loan amount above 0.";
    else if (income > 0 && amnt / income > 1.5) errors.amnt = "The loan is more than 150% of yearly income. Check the amounts.";

    if (state.useLenderFields) {
      if (!radioValue("grade")) errors.grade = "Pick a grade from A to G.";
      const rate = num("rate");
      if (Number.isNaN(rate)) errors.rate = "Enter the interest rate.";
      else if (rate < 0 || rate > 40) errors.rate = "Interest rate must be between 0% and 40%.";
    }

    if (!radioValue("prior")) errors.prior = "Pick Yes or No.";

    if (Number.isNaN(hist)) errors.hist = "Enter the years of credit history. Use 0 if none.";
    else if (!Number.isInteger(hist) || hist < 0 || hist > 60) errors.hist = "Use a whole number between 0 and 60.";
    else if (Number.isInteger(age) && hist > age - 14) errors.hist = "Credit history looks too long for this age.";

    Object.entries(errors).forEach(([k, m]) => setError(k, m));

    const first = Object.keys(errors)[0];
    if (first) {
      $("formError").textContent = "Fix the highlighted fields and try again.";
      const target = $(first) || form.querySelector(`input[name="${first}"]`);
      if (target) target.focus();
      return false;
    }
    return true;
  }

  // ---------- build the request ----------
  function buildPayload() {
    const income = num("income");
    const amnt = num("amnt");
    const payload = {
      person_age: num("age"),
      person_income: income,
      person_home_ownership: radioValue("home"),
      person_emp_length: num("emp"),
      loan_intent: $("intent").value,
      loan_amnt: amnt,
      loan_percent_income: Math.round((amnt / income) * 100) / 100, // the training data used 2 decimals
      cb_person_default_on_file: radioValue("prior"),
      cb_person_cred_hist_length: num("hist"),
    };
    if (state.useLenderFields) {
      payload.loan_grade = radioValue("grade");
      payload.loan_int_rate = num("rate");
    }
    return payload;
  }

  // ---------- result animation ----------
  let rafId = null;
  function countUp(el, target, ms) {
    if (rafId) cancelAnimationFrame(rafId);
    if (reduceMotion) { el.textContent = `${Math.round(target)}%`; return; }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / ms);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = `${Math.round(target * eased)}%`;
      if (t < 1) rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }

  function resetRuler() {
    $("fill").style.width = "0%";
    const pin = $("pin");
    pin.classList.remove("landed");
    pin.style.left = "0%";
    $("pinValue").textContent = "0%";
  }

  function showResult(data) {
    const prob = Math.min(1, Math.max(0, data.default_probability));
    const high = data.default_prediction === 1;

    if (typeof data.threshold === "number") {
      state.threshold = data.threshold;
      applyFlagLine();
    }

    verdict.classList.remove("is-safe", "is-risk");
    $("vTitle").textContent = high ? "High risk" : "Low risk";
    const flag = pct(state.threshold);
    $("vText").textContent = high
      ? `The model estimates a ${pct(prob)} chance that this loan defaults. That is above the ${flag} line this lender uses to flag a loan.`
      : `The model estimates a ${pct(prob)} chance that this loan defaults. That is below the ${flag} line this lender uses to flag a loan.`;

    // Start from zero, then move on the next frame so the transition plays
    resetRuler();
    verdict.classList.add(high ? "is-risk" : "is-safe");
    const pin = $("pin");
    pin.hidden = false;

    requestAnimationFrame(() => requestAnimationFrame(() => {
      $("fill").style.width = `${prob * 100}%`;
      pin.style.left = `${prob * 100}%`;
      countUp($("pinValue"), prob * 100, 1300);
    }));
    setTimeout(() => pin.classList.add("landed"), reduceMotion ? 0 : 1300);

    renderChecks();
    $("vTitle").focus({ preventScroll: true });

    if (window.matchMedia("(max-width: 959px)").matches) {
      verdict.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    }
  }

  // General rule-of-thumb checks on the inputs (these do NOT come from the model)
  function renderChecks() {
    const list = $("checks");
    list.innerHTML = "";
    const notes = [];

    const income = num("income");
    const amnt = num("amnt");
    const share = income > 0 ? amnt / income : 0;
    if (share >= 0.3) notes.push(`The loan is ${Math.round(share * 100)}% of yearly income. A bigger share of income going to the loan usually means more risk.`);
    if (radioValue("prior") === "Y") notes.push("The applicant has defaulted before.");
    if (state.useLenderFields) {
      if (num("rate") >= 15) notes.push(`The interest rate is ${num("rate")}%, which is high.`);
      if (["D", "E", "F", "G"].includes(radioValue("grade"))) notes.push(`Loan grade ${radioValue("grade")} is in the riskier half of the scale.`);
    }
    if (num("emp") < 1) notes.push("The applicant has been in their job for less than a year.");
    if (num("hist") < 3) notes.push("The applicant has a short credit history.");

    if (notes.length === 0) {
      const li = document.createElement("li");
      li.className = "fine";
      li.textContent = "Nothing unusual in these inputs.";
      list.appendChild(li);
    } else {
      notes.forEach((text, i) => {
        const li = document.createElement("li");
        li.textContent = text;
        li.style.animationDelay = `${0.2 + i * 0.12}s`;
        list.appendChild(li);
      });
    }
    $("checksWrap").hidden = false;
  }

  // ---------- submit ----------
  const submitBtn = $("submitBtn");

  function setLoading(on) {
    submitBtn.classList.toggle("loading", on);
    submitBtn.disabled = on;
    submitBtn.setAttribute("aria-busy", on ? "true" : "false");
  }

  // Map server field names to the form's ids so server-side errors land on the right input
  const FIELD_MAP = {
    person_age: "age", person_income: "income", person_home_ownership: "home",
    person_emp_length: "emp", loan_intent: "intent", loan_amnt: "amnt",
    loan_percent_income: "amnt", cb_person_default_on_file: "prior",
    cb_person_cred_hist_length: "hist", loan_grade: "grade", loan_int_rate: "rate",
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!validate()) return;

    setLoading(true);
    try {
      const res = await fetch("/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });

      if (res.status === 422) {
        const body = await res.json().catch(() => ({}));
        let shown = false;
        if (Array.isArray(body.detail)) {
          body.detail.forEach((d) => {
            const field = FIELD_MAP[d.loc && d.loc[d.loc.length - 1]];
            if (field) { setError(field, d.msg); shown = true; }
          });
        }
        $("formError").textContent = shown
          ? "The server rejected some values. Check the highlighted fields."
          : (typeof body.detail === "string" ? body.detail : "The server could not accept these values.");
        return;
      }
      if (!res.ok) throw new Error(`Server returned ${res.status}`);

      showResult(await res.json());
    } catch (err) {
      $("formError").textContent = "Could not reach the model. Check your connection and try again. If the server was idle, the first request can take up to a minute.";
    } finally {
      setLoading(false);
    }
  });

  // clear a field's error as soon as the user edits it
  form.addEventListener("input", (e) => {
    const t = e.target;
    const key = t.name === "home" || t.name === "grade" || t.name === "prior" ? t.name : t.id;
    if (key && errEl(key)) setError(key, "");
  });

  // ---------- examples ----------
  const EXAMPLES = {
    safe: { age: 36, income: 92000, emp: 9, home: "MORTGAGE", intent: "HOMEIMPROVEMENT", amnt: 9000, grade: "A", rate: 7.5, prior: "N", hist: 12 },
    risky: { age: 23, income: 26000, emp: 0.5, home: "RENT", intent: "MEDICAL", amnt: 15000, grade: "D", rate: 15.5, prior: "Y", hist: 2 },
  };

  function setRadio(name, value) {
    const el = form.querySelector(`input[name="${name}"][value="${value}"]`);
    if (el) el.checked = true;
  }

  function fillExample(kind) {
    clearErrors();
    form.reset();
    if (kind !== "clear") {
      const ex = EXAMPLES[kind];
      $("age").value = ex.age;
      $("income").value = ex.income;
      $("emp").value = ex.emp;
      $("intent").value = ex.intent;
      $("amnt").value = ex.amnt;
      $("rate").value = ex.rate;
      $("hist").value = ex.hist;
      setRadio("home", ex.home);
      setRadio("grade", ex.grade);
      setRadio("prior", ex.prior);
    }
    updateShare();
    if (kind === "clear") {
      verdict.classList.remove("is-safe", "is-risk");
      $("vTitle").textContent = "Waiting for an application";
      $("vText").textContent = "Fill in the form and press Check risk. The result appears here.";
      $("pin").hidden = true;
      resetRuler();
      $("checksWrap").hidden = true;
    }
  }

  document.querySelectorAll("[data-example]").forEach((btn) => {
    btn.addEventListener("click", () => fillExample(btn.dataset.example));
  });

  // ---------- go ----------
  loadMeta();
})();
