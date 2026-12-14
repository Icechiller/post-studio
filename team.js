// LendLoom Team (preview): workspaces for Archie, Wren, Remy and Tally. Loaded after crm.js for accounts with
// profiles.crm_enabled. Nothing here calls an AI model: every answer comes from the rules and reference data in
// this file, so it costs nothing to run. Each agent's "brain" is one function (archieRead, wrenList, remySave,
// tallyCoach) so a model can replace or sit on top of it later without changing the screens.
(() => {
  const K = window.CRM.kit, { F, label, name, money, today, plusDays, daysSince, nice, plural, wrap, two, rowItem, smallBtn, act, uuid } = K;
  const D = () => K.data();
  const agentsOn = () => isPro() || HAZEL_ON; // Pro, or the owner's free test switch
  let VIEW = "hub", T = { scenarios: [], docs: [], reviews: [] }, LOADED = false;
  // A second tap right after a save is ignored, so a double tap can't save twice or land on the next row's button.
  let CALM = 0;
  const calm = (fn) => act(async (e) => { if (Date.now() - CALM < 900) return; await fn(e); }), settle = () => { CALM = Date.now(); };

  // ---------- small form controls that keep their value in memory (the Pipeline's fields save to the database) ----------
  const SCORE = { live: (v) => v.replace(/\D/g, "").slice(0, 3), parse: (v) => v ? Number(v) : null,
    check: (v) => !v || (Number(v) >= 300 && Number(v) <= 850) ? "" : "Credit scores run from 300 to 850.", props: { inputMode: "numeric", placeholder: "e.g. 700" } };
  function inp(text, value, f, set, props = {}) {
    const shown = value == null ? "" : f === F.money ? money(value) : String(value);
    const i = el("input", { type: "text", value: shown, ...(f.props || {}), ...props,
      oninput: () => { if (f.live) i.value = f.live(i.value); i._say(""); const v = i.value.trim(); set(f.parse ? f.parse(v) : v); },
      onblur: () => { const bad = f.check ? f.check(i.value.trim()) : ""; i._say(bad, !!bad); } });
    return wrap(text, i);
  }
  function sel(text, options, value, set) {
    const s = el("select", { onchange: () => set(s.value) }, options.map(([v, t]) => el("option", { value: v, textContent: t })));
    s.value = value ?? ""; return wrap(text, s);
  }
  const area = (text, value, set, props = {}) => { const t = el("textarea", { value: value || "", style: "min-height:70px", oninput: () => set(t.value), ...props }); return wrap(text, t); };
  // Settings boxes save a moment after you stop typing (phones don't reliably tell us when you leave a box).
  const lazy = (fn) => { let t; return (v) => { clearTimeout(t); t = setTimeout(act(async () => { await fn(typeof v === "string" ? v.trim() : v); toast("Saved."); }), 800); }; };
  const card = (title, ...kids) => el("div", { className: "card" }, title ? el("h2", { textContent: title }) : null, kids.flat(Infinity));
  const sub = (text) => el("p", { className: "muted small", style: "margin:2px 0 8px", textContent: text });
  const face = (letter) => el("div", { className: "tm-face", textContent: letter });

  // =====================================================================================================
  // ARCHIE, Scenario Researcher
  // Baseline agency guidelines, checked against the sources below in December 2026. Lenders add overlays.
  // =====================================================================================================
  const CHECKED = "December 2026";
  const LIMITS = { year: 2027, conforming: 855400, conformingHigh: 1283100, fhaFloor: 556010, fhaCeiling: 1283100 };
  const SRC = {
    cll: ["FHFA: 2027 conforming loan limits", "https://www.fhfa.gov/news/news-release/fhfa-announces-conforming-loan-limit-for-2027"],
    matrix: ["Fannie Mae Eligibility Matrix", "https://singlefamily.fanniemae.com/media/20786/display"],
    dti: ["Fannie Mae Selling Guide B3-6-02", "https://selling-guide.fanniemae.com/sel/b3-6-02/debt-income-ratios"],
    score: ["Fannie Mae Selling Guide B3-5.1-01", "https://selling-guide.fanniemae.com/sel/b3-5.1-01/general-requirements-credit-scores"],
    fhaLimits: ["HUD: 2027 FHA loan limits", "https://hud.gov/news/hud-no-26-103"],
    fha: ["HUD Handbook 4000.1 (FHA lender page)", "https://hud.gov/hud-partners/single-family-lender"],
    va: ["VA Lenders Handbook, chapter 4", "https://www.benefits.va.gov/warms/pam26_7.asp"],
    usda: ["USDA rule 7 CFR 3555.151", "https://www.law.cornell.edu/cfr/text/7/3555.151"],
    usdaMap: ["USDA eligibility site", "https://eligibility.sc.egov.usda.gov/"],
  };
  const A_TYPES = [["conventional", "Conventional"], ["fha", "FHA"], ["va", "VA"], ["usda", "USDA"], ["jumbo", "Jumbo"], ["non_qm", "Non-QM (bank statement, P&L, 1099...)"], ["dscr", "DSCR"]];
  const A_PURPOSE = [["purchase", "Purchase"], ["refinance", "Rate-and-term refinance"], ["cash_out", "Cash-out refinance"]];
  const A_OCC = [["primary", "Primary residence"], ["second_home", "Second home"], ["investment", "Investment property"]];
  const A_PROP = [["single_family", "Single family (1 unit)"], ["condo", "Condo"], ["multi_unit", "2-4 units"], ["manufactured", "Manufactured"]];
  const LENDER_SET = ["jumbo", "non_qm", "dscr"]; // programs each lender writes its own rules for
  const blank = () => ({ loan_type: "conventional", purpose: "purchase", occupancy: "primary", property_type: "single_family", score: null, price: null, amount: null, income: null, housing: null, debts: null, lender: "", doc_id: "", contact_id: "", question: "" });
  let S = blank(), RESULT = null;

  function convMaxLtv(s) {
    const multi = s.property_type === "multi_unit", mh = s.property_type === "manufactured", co = s.purpose === "cash_out";
    if (s.occupancy === "investment") return co ? (multi ? 70 : 75) : s.purpose === "purchase" ? (multi ? 75 : 85) : 75;
    if (s.occupancy === "second_home") return co ? 75 : 90;
    if (co) return mh ? 65 : multi ? 75 : 80;
    return mh || multi ? 95 : 97;
  }
  const pct = (n) => (Math.round(n * 10) / 10) + "%";
  // Archie's brain: a scenario in, a list of findings out. Pure function, no network.
  function archieRead(s) {
    const out = [], add = (st, text, src) => out.push({ st, text, src });
    const ltv = s.amount && s.price ? s.amount / s.price * 100 : null;
    const front = s.income && s.housing ? s.housing / s.income * 100 : null, back = s.income && s.housing ? (s.housing + (s.debts || 0)) / s.income * 100 : null;
    const one = s.property_type !== "multi_unit", occ = label(A_OCC, s.occupancy).toLowerCase();
    const needPrimary = (prog, src) => s.occupancy !== "primary" && add("no", `${prog} loans are for primary residences. This scenario is a ${occ}.`, src);

    if (s.loan_type === "conventional") {
      if (s.amount && one) {
        if (s.amount <= LIMITS.conforming) add("ok", `Loan amount is within the ${LIMITS.year} baseline conforming limit of ${money(LIMITS.conforming)} for one unit.`, SRC.cll);
        else if (s.amount <= LIMITS.conformingHigh) add("warn", `Loan amount is above the ${LIMITS.year} baseline limit of ${money(LIMITS.conforming)}. It only stays conforming if the county is a high-cost area (limits run up to ${money(LIMITS.conformingHigh)}). Check the county limit; otherwise this is a jumbo.`, SRC.cll);
        else add("no", `Loan amount is above the highest ${LIMITS.year} one-unit conforming limit for the contiguous states (${money(LIMITS.conformingHigh)}). Treat it as a jumbo.`, SRC.cll);
      } else if (s.amount) add("info", `Loan limits are higher for 2-4 units. Check the ${LIMITS.year} limit for the unit count and county.`, SRC.cll);
      if (s.occupancy === "second_home" && !one) add("no", "Second homes must be one-unit properties.", SRC.matrix);
      if (ltv != null) { const max = convMaxLtv(s);
        if (ltv > max) add("no", `LTV of ${pct(ltv)} is above the ${max}% maximum for a ${occ}, ${label(A_PURPOSE, s.purpose).toLowerCase()}, ${label(A_PROP, s.property_type).toLowerCase()}.`, SRC.matrix);
        else add("ok", `LTV of ${pct(ltv)} is within the ${max}% maximum for a ${occ}, ${label(A_PURPOSE, s.purpose).toLowerCase()}, ${label(A_PROP, s.property_type).toLowerCase()}.`, SRC.matrix);
        if (ltv > 95 && ltv <= max) add("warn", "Above 95% LTV has extra conditions: a fixed rate, automated underwriting, and on a standard purchase at least one first-time buyer (or an affordable program such as HomeReady).", SRC.matrix);
        if (ltv > 80) add("info", "Mortgage insurance is required above 80% LTV.", SRC.matrix);
      }
      if (s.score != null) {
        if (s.score < 620) add("warn", `Score of ${s.score}: Desktop Underwriter stopped applying a 620 minimum in November 2025 and now relies on its own risk assessment, so this is not an automatic no. Manual underwriting still has score minimums, and many lenders keep a 620 overlay. Ask the lender before going further.`, SRC.score);
        else add("ok", `Score of ${s.score} clears the 620 line many lenders still use. Desktop Underwriter itself no longer applies a minimum score; its risk assessment decides.`, SRC.score);
      }
      if (back != null) {
        if (back > 50) add("no", `Total DTI of ${pct(back)} is above the 50% maximum for loans run through Desktop Underwriter.`, SRC.dti);
        else if (back > 45) add("warn", `Total DTI of ${pct(back)} is inside DU's 50% maximum but above the 45% ceiling for manual underwriting. Expect the rest of the file to carry it.`, SRC.dti);
        else if (back > 36) add("ok", `Total DTI of ${pct(back)} is within DU's 50% maximum. A manual underwrite above 36% needs the score and reserves in the Eligibility Matrix.`, SRC.dti);
        else add("ok", `Total DTI of ${pct(back)} is within the 36% manual-underwriting baseline and DU's 50% maximum.`, SRC.dti);
      }
    }

    if (s.loan_type === "fha") {
      needPrimary("FHA", SRC.fha);
      let maxLtv = null;
      if (s.score != null) {
        if (s.score < 500) add("no", `Score of ${s.score} is below FHA's 500 minimum.`, SRC.fha);
        else if (s.score < 580) { maxLtv = 90; add("warn", `Score of ${s.score}: FHA limits scores from 500 to 579 to 90% LTV (10% down), and manual underwriting holds them to 31/43 ratios with no compensating factors. Many lenders don't go below 580.`, SRC.fha); }
        else { maxLtv = 96.5; add("ok", `Score of ${s.score} qualifies for FHA's maximum financing (3.5% down).`, SRC.fha); }
      }
      if (ltv != null && s.purpose === "purchase") { const max = maxLtv || 96.5;
        add(ltv > max ? "no" : "ok", `LTV of ${pct(ltv)} is ${ltv > max ? "above" : "within"} the ${max}% maximum for a purchase${maxLtv === 90 ? " at this score" : ""} (before financed upfront MIP).`, SRC.fha); }
      if (ltv != null && s.purpose === "cash_out") add(ltv > 80 ? "no" : "ok", `LTV of ${pct(ltv)} is ${ltv > 80 ? "above" : "within"} FHA's 80% maximum for a cash-out refinance.`, SRC.fha);
      if (s.purpose === "refinance") add("info", "FHA refinance limits depend on the type (streamline, simple, rate-and-term). Check Handbook 4000.1 for the one you're using.", SRC.fha);
      if (s.amount && one) {
        if (s.amount <= LIMITS.fhaFloor) add("ok", `Base loan amount is within the ${LIMITS.year} FHA floor of ${money(LIMITS.fhaFloor)}, which applies in every county.`, SRC.fhaLimits);
        else if (s.amount <= LIMITS.fhaCeiling) add("warn", `Base loan amount is above the ${LIMITS.year} FHA floor of ${money(LIMITS.fhaFloor)}. It only works if the county's limit is higher (the ceiling is ${money(LIMITS.fhaCeiling)}). Look up the county.`, SRC.fhaLimits);
        else add("no", `Base loan amount is above the ${LIMITS.year} FHA ceiling of ${money(LIMITS.fhaCeiling)} for one unit.`, SRC.fhaLimits);
      } else if (s.amount) add("info", `FHA limits are higher for 2-4 units. Look up the ${LIMITS.year} limit for the county and unit count.`, SRC.fhaLimits);
      if (back != null) { const over = (front != null && front > 31) || back > 43;
        add(over ? "warn" : "ok", over ? `Ratios of ${pct(front)} / ${pct(back)} are above FHA's 31/43 manual-underwriting benchmark. An automated approval can go higher; a manual underwrite needs compensating factors.` : `Ratios of ${pct(front)} / ${pct(back)} are within FHA's 31/43 manual-underwriting benchmark.`, SRC.fha); }
      add("info", "FHA charges an upfront and an annual mortgage insurance premium. Use the current MIP tables when you price it.", SRC.fha);
    }

    if (s.loan_type === "va") {
      needPrimary("VA", SRC.va);
      add("info", "The borrower needs VA eligibility and a Certificate of Eligibility. With full entitlement there is no down payment requirement and no VA loan limit; with partial entitlement the county conforming limit comes into play.", SRC.va);
      if (s.score != null) add(s.score < 620 ? "warn" : "ok", s.score < 620 ? `Score of ${s.score}: VA sets no minimum score, but lenders do, commonly around 620. Ask the lender for its VA minimum.` : `Score of ${s.score}: VA sets no minimum score, and this clears the 620 many lenders use.`, SRC.va);
      if (back != null) add(back > 41 ? "warn" : "ok", back > 41 ? `Total DTI of ${pct(back)} is above VA's 41% guideline. That is not an automatic decline, but residual income has to be strong enough to carry it.` : `Total DTI of ${pct(back)} is within VA's 41% guideline.`, SRC.va);
      add("info", "VA also tests residual income (money left each month after major expenses) by region and family size. A funding fee applies unless the veteran is exempt.", SRC.va);
    }

    if (s.loan_type === "usda") {
      needPrimary("USDA", SRC.usda);
      if (s.purpose === "cash_out") add("no", "USDA guaranteed loans don't offer cash-out refinances.", SRC.usda);
      add("warn", "The property has to be in a USDA-eligible rural area. Check the address on USDA's eligibility site.", SRC.usdaMap);
      add("warn", "Household income (every adult in the home, not just the borrowers) can't exceed 115% of the area median. Check the county limit on USDA's site.", SRC.usdaMap);
      if (back != null) { const over = (front != null && front > 29) || back > 41;
        add(over ? "warn" : "ok", over ? `Ratios of ${pct(front)} / ${pct(back)} are above USDA's 29/41 baseline. It needs an Accept from USDA's underwriting system or a debt ratio waiver with compensating factors.` : `Ratios of ${pct(front)} / ${pct(back)} are within USDA's 29/41 baseline.`, SRC.usda); }
      add("info", "No down payment is required. USDA charges an upfront guarantee fee and an annual fee.", SRC.usda);
    }

    if (s.loan_type === "jumbo") {
      if (s.amount && one && s.amount <= LIMITS.conforming) add("warn", `This loan amount is within the ${LIMITS.year} conforming limit of ${money(LIMITS.conforming)}, so it may not need to be a jumbo at all.`, SRC.cll);
      add("info", "Jumbo loans are not an agency program. Each lender or investor sets its own score, LTV, DTI and reserve requirements, usually tighter than conforming.");
    }
    if (s.loan_type === "non_qm") add("info", "Non-QM programs are written by each lender. Common documentation paths are 12 or 24 months of bank statements, a profit and loss statement, 1099s or asset-based income, and the rules for each differ by lender.");
    if (s.loan_type === "dscr") {
      if (s.occupancy !== "investment") add("no", `DSCR loans are for investment properties. This scenario is a ${occ}.`);
      add("info", "DSCR loans qualify on the property's rent compared with its payment instead of the borrower's personal income. The minimum ratio, score, LTV and reserves are set by each lender.");
    }
    if (s.property_type === "condo") add("info", "Condo: the project has to pass the program's review or approval (FHA and VA keep approved lists; conventional loans need a project review).");
    if (s.property_type === "manufactured") add("info", "Manufactured home: expect extra property requirements (foundation, titling as real estate) and fewer lenders.");

    const asks = LENDER_SET.includes(s.loan_type) ? ["Minimum credit score at this LTV", `Maximum LTV for a ${occ}, ${label(A_PROP, s.property_type).toLowerCase()}`, "Maximum DTI, or the minimum DSCR", "Months of reserves required", "How income is documented and calculated", "Any limits on loan amount, cash-out or property type"] : [];
    return { ltv, front, back, items: out, asks, lenderSet: LENDER_SET.includes(s.loan_type) };
  }

  // Searching an uploaded lender guide: no AI, just the passages that best match the scenario and the question.
  const STOP = new Set("what when where which will with would that this they them then than have does from into about your their there here could should need needs want know been being were also only very much many more most some such each other after before under over between while because these those much".split(" "));
  function guideTerms(s) {
    const terms = new Map(), put = (w, n) => terms.set(w, Math.max(terms.get(w) || 0, n));
    (s.question || "").toLowerCase().split(/[^a-z0-9%-]+/).filter(w => w.length >= 4 && !STOP.has(w)).forEach(w => put(w, 3));
    ["credit score", "fico", "ltv", "loan-to-value", "dti", "debt-to-income", "reserves"].forEach(w => put(w, 1));
    ({ non_qm: ["bank statement", "profit and loss", "1099"], dscr: ["dscr", "debt service", "rental income"], jumbo: ["jumbo", "loan amount"] }[s.loan_type] || []).forEach(w => put(w, 2));
    ({ primary: ["primary residence", "owner-occupied"], second_home: ["second home"], investment: ["investment", "non-owner"] }[s.occupancy] || []).forEach(w => put(w, 2));
    ({ condo: ["condo"], multi_unit: ["2-4 unit", "units"], manufactured: ["manufactured"] }[s.property_type] || []).forEach(w => put(w, 2));
    if (s.purpose === "cash_out") put("cash-out", 2), put("cash out", 2);
    return terms;
  }
  function searchGuide(pages, terms) {
    const hits = [];
    for (const pg of pages) {
      const parts = (pg.t.match(/[^.!?\n]+[.!?]?\s*/g) || [pg.t]); let buf = "";
      const flush = () => { const low = buf.toLowerCase(); let score = 0; const found = [];
        for (const [w, n] of terms) { const c = low.split(w).length - 1; if (c) { score += n * Math.min(c, 3); found.push(w); } }
        if (score && buf.trim().length > 40) hits.push({ p: pg.p, text: buf.trim().slice(0, 480), score, found }); buf = ""; };
      for (const part of parts) { buf += part; if (buf.length > 380) flush(); }
      flush();
    }
    return hits.sort((a, b) => b.score - a.score || a.p - b.p).slice(0, 5);
  }
  const marked = (text, words) => { if (!words.length) return [text];
    const re = new RegExp("(" + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "ig");
    return text.split(re).map((part, i) => i % 2 ? el("mark", { textContent: part }) : part); };

  // Reading a guide: PDFs are read in the browser (the PDF itself is never stored, only its text); text files as they are.
  async function readGuide(file) {
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
      let lib;
      try { lib = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs"); lib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs"; }
      catch { throw new Error("The PDF reader couldn't load. Check your connection, or paste the guide's text instead."); }
      const pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise, pages = [];
      if (pdf.numPages > 800) throw new Error("That PDF has more than 800 pages. Upload the section you need, or paste the text.");
      for (let p = 1; p <= pdf.numPages; p++) { const c = await (await pdf.getPage(p)).getTextContent(); const t = c.items.map(i => i.str + (i.hasEOL ? "\n" : " ")).join("").replace(/[ \t]+/g, " ").trim(); if (t) pages.push({ p, t }); }
      if (pages.reduce((n, x) => n + x.t.length, 0) < 200) throw new Error("I couldn't find readable text in that PDF. It may be scanned images. Paste the guide's text instead.");
      return pages;
    }
    return textPages(await file.text());
  }
  const textPages = (text) => { const out = []; text = text.replace(/\r/g, "").trim(); for (let i = 0, p = 1; i < text.length; p++) { let end = Math.min(text.length, i + 3000); if (end < text.length) { const cut = text.lastIndexOf("\n", end); if (cut > i + 1500) end = cut; } out.push({ p, t: text.slice(i, end).trim() }); i = end; } return out; };
  const GUIDES = new Map(); // doc id -> pages, once downloaded
  async function guidePages(doc) {
    if (!GUIDES.has(doc.id)) { const { data, error } = await sb.storage.from("files").download(`${UID}/${doc.text_path}`); if (error) throw new Error("Couldn't open that guide: " + error.message); GUIDES.set(doc.id, JSON.parse(await data.text())); }
    return GUIDES.get(doc.id);
  }
  async function saveGuide(lender, fileName, pages) {
    const id = uuid(), path = `guidelines/${id}.json`, chars = pages.reduce((n, x) => n + x.t.length, 0);
    if (chars > 6e6) throw new Error("That guide is too large to store. Upload the section you need.");
    const up = await sb.storage.from("files").upload(`${UID}/${path}`, new Blob([JSON.stringify(pages)], { type: "application/json" }), { contentType: "application/json", upsert: true });
    if (up.error) throw new Error(up.error.message);
    await q(sb.from("guideline_docs").insert({ id, user_id: UID, lender, file_name: fileName, pages: pages.length, chars, text_path: path }));
    GUIDES.set(id, pages); return id;
  }

  const ICON = { ok: ["✓", "tm-ok"], warn: ["!", "tm-warn"], no: ["✕", "tm-no"], info: ["i", "tm-info"] };
  function archieResult(box, s, r, hits, doc) {
    const count = (st) => r.items.filter(i => i.st === st).length;
    const facts = [r.ltv != null && `LTV ${pct(r.ltv)}`, r.back != null && `DTI ${r.front != null ? pct(r.front) + " / " : ""}${pct(r.back)}`].filter(Boolean).join(" · ");
    const verdict = count("no") ? `${plural(count("no"), "item")} outside the published baseline` : count("warn") ? `Nothing ruled out. ${plural(count("warn"), "item")} to check` : r.lenderSet ? "Depends on the lender's guidelines" : "Fits the published baseline";
    box.replaceChildren(el("div", { className: "card", id: "archieResult" }, el("h2", { textContent: "Archie's read" }),
      el("p", { style: "margin:4px 0 2px;font-weight:700", textContent: `${label(A_TYPES, s.loan_type).split(" (")[0]}: ${verdict}` }),
      facts ? sub(facts) : sub("Add a price, loan amount, income and payment for LTV and DTI checks."),
      r.lenderSet ? el("div", { className: "tm-note" }, el("b", { textContent: s.lender ? `I don't have ${s.lender}'s guidelines built in. ` : "This program is written by each lender, and I don't have every lender's guidelines. " }),
        doc ? `Below is what I found in the guide you uploaded${doc.lender ? " for " + doc.lender : ""}.` : "Below is what generally applies and what to ask. Upload the lender's guide under Lender guides and I'll search it for this scenario.") : null,
      r.items.map(i => el("div", { className: "tm-item" }, el("span", { className: "tm-ic " + ICON[i.st][1], textContent: ICON[i.st][0] }),
        el("div", {}, el("div", { textContent: i.text }), i.src ? el("a", { className: "muted small", href: i.src[1], target: "_blank", rel: "noopener", textContent: "Source: " + i.src[0] }) : null))),
      r.asks.length ? el("div", { style: "margin-top:12px" }, el("b", { className: "small", textContent: "Ask the lender:" }), el("ul", { className: "tm-asks" }, r.asks.map(a => el("li", { textContent: a })))) : null,
      doc ? el("div", { style: "margin-top:14px" }, el("b", { className: "small", textContent: `From ${doc.lender || doc.file_name} (${doc.file_name}):` }),
        hits.length ? hits.map(h => el("div", { className: "tm-quote" }, el("div", { className: "muted small", textContent: `Page ${h.p}` }), el("div", { className: "small" }, marked(h.text, h.found))))
          : el("p", { className: "muted small", style: "margin:6px 0 0", textContent: "I didn't find passages that match this scenario. Try describing what you need in the question box using the guide's own words." }),
        hits.length ? sub("These are the closest passages, not an answer. Read them in the guide before relying on them.") : null) : null,
      el("p", { className: "muted small", style: "margin:14px 0 0", textContent: `Baseline agency guidelines as checked in ${CHECKED}. Lenders add their own overlays and the automated underwriting findings decide the file. Confirm against the current guide and the lender before telling a client anything.` })));
  }
  async function askArchie(box) {
    for (const k of ["score"]) if (S[k] != null && (S[k] < 300 || S[k] > 850)) return toast("Credit scores run from 300 to 850.", true);
    if (S.amount && S.price && S.amount > S.price * 1.1) return toast("The loan amount is larger than the price. Check the two numbers.", true);
    const r = archieRead(S), doc = T.docs.find(d => d.id === S.doc_id) || null; let hits = [];
    if (doc) hits = searchGuide(await guidePages(doc), guideTerms(S));
    RESULT = { s: { ...S }, r, hits, doc }; archieResult(box, S, r, hits, doc);
    const { doc_id, contact_id, question, ...inputs } = S;
    const row = { id: uuid(), user_id: UID, contact_id: contact_id || null, inputs: { ...inputs, doc_id }, question: question || "" }, prev = T.scenarios[0];
    const same = prev && JSON.stringify([prev.inputs, prev.question, prev.contact_id || null]) === JSON.stringify([row.inputs, row.question, row.contact_id]);
    if (!same) { await q(sb.from("scenarios").insert(row)); T.scenarios.unshift({ ...row, created_at: new Date().toISOString() }); } // running the same scenario again doesn't save a copy
    settle(); drawSaved(); box.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  const scenarioTitle = (x) => [label(A_TYPES, x.inputs.loan_type).split(" (")[0], label(A_PURPOSE, x.inputs.purpose), money(x.inputs.amount)].filter(Boolean).join(" · ");
  let drawSaved = () => {};
  function archieView(root) {
    const result = el("div"), form = el("div"), saved = el("div"), guides = el("div");
    const set = (k) => (v) => { S[k] = v; };
    const drawForm = () => {
      const borrowers = D().contacts.filter(c => D().loans.some(l => l.contact_id === c.id));
      const lenderDocs = T.docs.filter(d => !S.lender || !d.lender || d.lender.toLowerCase() === S.lender.toLowerCase());
      form.replaceChildren(card("Your scenario", sub("Fill in what you know. Archie checks it against the published baseline for the program and shows his sources."),
        borrowers.length ? sel("Start from a client (optional)", [["", "Type it in myself"], ...borrowers.map(c => [c.id, name(c)])], S.contact_id, (id) => {
          S.contact_id = id; const l = D().loans.find(x => x.contact_id === id); if (l) { const a = l.application || {};
            Object.assign(S, { loan_type: l.loan_type, purpose: l.purpose === "refinance" ? "refinance" : l.purpose, amount: l.amount != null ? Number(l.amount) : null, price: a.est_price || null,
              occupancy: a.occupancy || "primary", property_type: a.property_type || "single_family", score: ({ "740+": 740, "700-739": 700, "660-699": 660, "620-659": 620 })[a.credit_range] || null }); }
          drawForm(); }) : null,
        two(sel("Loan type", A_TYPES, S.loan_type, (v) => { S.loan_type = v; if (!LENDER_SET.includes(v)) { S.lender = ""; S.doc_id = ""; } drawForm(); }), sel("Purpose", A_PURPOSE, S.purpose, set("purpose"))),
        LENDER_SET.includes(S.loan_type) ? el("div", { className: "tm-note", style: "margin-top:12px" }, "Each lender writes its own rules for this program. Name the lender and pick its guide if you've uploaded one.",
          two(inp("Lender (optional)", S.lender, F.text, (v) => { S.lender = v; }, { onchange: drawForm, placeholder: "Lender name" }),
            sel("Lender guide", [["", lenderDocs.length ? "No guide" : "None uploaded yet"], ...lenderDocs.map(d => [d.id, `${d.lender || "Guide"}: ${d.file_name}`])], lenderDocs.some(d => d.id === S.doc_id) ? S.doc_id : "", set("doc_id")))) : null,
        two(sel("Occupancy", A_OCC, S.occupancy, set("occupancy")), sel("Property", A_PROP, S.property_type, set("property_type"))),
        two(inp("Price or value", S.price, F.money, set("price")), inp("Loan amount", S.amount, F.money, set("amount"))),
        two(inp("Credit score", S.score, SCORE, set("score")), inp("Monthly income", S.income, F.money, set("income"))),
        two(inp("New housing payment / mo", S.housing, F.money, set("housing")), inp("Other monthly debts", S.debts, F.money, set("debts"))),
        area("What are you trying to figure out? (optional)", S.question, set("question"), { placeholder: "e.g. Can they use gift funds for the whole down payment?" }),
        el("div", { className: "row" }, el("button", { className: "btn primary", id: "askArchie", textContent: "Ask Archie", onclick: calm(() => askArchie(result)) }),
          el("button", { className: "btn soft", style: "flex:0 0 auto", textContent: "Clear", onclick: () => { S = blank(); RESULT = null; result.replaceChildren(); drawForm(); } }))));
    };
    drawSaved = () => saved.replaceChildren(T.scenarios.length ? card("Saved scenarios", T.scenarios.slice(0, 8).map(x => rowItem(scenarioTitle(x), [x.contact_id && name(K.contact(x.contact_id)), nice(x.created_at), x.question].filter(Boolean).join(" · "),
      smallBtn("Delete", act(async (e) => { e.stopPropagation(); await q(sb.from("scenarios").delete().eq("user_id", UID).eq("id", x.id)); T.scenarios = T.scenarios.filter(y => y.id !== x.id); drawSaved(); })),
      () => { S = { ...blank(), ...x.inputs, contact_id: x.contact_id || "", question: x.question || "" }; drawForm(); window.scrollTo(0, 0); toast("Scenario loaded. Tap Ask Archie to run it again."); }))) : "");
    const drawGuides = () => {
      const lender = el("input", { type: "text", placeholder: "Lender name" }), file = el("input", { type: "file", accept: ".pdf,.txt,.md,application/pdf,text/plain", style: "display:none" });
      const paste = el("textarea", { placeholder: "Or paste the guideline text here", style: "min-height:70px" }), status = el("div", { className: "muted small", style: "min-height:18px;margin-top:6px" });
      const add = async (fileName, getPages) => { if (!lender.value.trim()) { lender.focus(); return toast("Type the lender's name first.", true); }
        status.textContent = "Reading the guide…"; try { const pages = await getPages(); status.textContent = "Saving…"; S.doc_id = await saveGuide(lender.value.trim(), fileName, pages);
          T.docs = await q(sb.from("guideline_docs").select("*").eq("user_id", UID).order("created_at", { ascending: false })); toast(`Saved. Archie can now search ${lender.value.trim()}'s guide.`); drawGuides(); drawForm(); }
        catch (e) { status.textContent = ""; toast(e.message, true); } };
      file.onchange = () => { const f = file.files[0]; if (f) add(f.name, () => readGuide(f)); };
      guides.replaceChildren(card("Lender guides", sub("Upload a lender's guideline PDF (or paste its text) and Archie will pull the passages that match your scenario. Only the text is stored, in your private folder. Upload only documents you're allowed to keep."),
        T.docs.map(d => rowItem(d.lender || "Guide", `${d.file_name} · ${plural(d.pages, "page")} · added ${nice(d.created_at)}`, smallBtn("Delete", act(async () => {
          if (!confirm(`Delete ${d.lender || "this"} guide?`)) return; await q(sb.from("guideline_docs").delete().eq("user_id", UID).eq("id", d.id)); await sb.storage.from("files").remove([`${UID}/${d.text_path}`]);
          T.docs = T.docs.filter(x => x.id !== d.id); GUIDES.delete(d.id); if (S.doc_id === d.id) S.doc_id = ""; drawGuides(); drawForm(); })))),
        el("div", { style: "display:flex;gap:8px;margin-top:10px" }, lender, el("button", { className: "btn soft", style: "flex:0 0 auto", textContent: "Upload PDF or text file", onclick: () => { if (!lender.value.trim()) { lender.focus(); return toast("Type the lender's name first.", true); } file.click(); } })), file,
        el("div", { style: "margin-top:8px" }, paste), el("div", { className: "row", style: "margin-top:8px" }, el("button", { className: "btn soft", textContent: "Save pasted text", onclick: act(async () => {
          if (paste.value.trim().length < 200) return toast("Paste at least a few paragraphs of the guide.", true); await add("Pasted text", async () => textPages(paste.value)); }) })), status));
    };
    drawForm(); drawSaved(); drawGuides();
    if (RESULT) archieResult(result, RESULT.s, RESULT.r, RESULT.hits, RESULT.doc);
    root.append(form, result, guides, saved);
    window.TEAM_TEST = { readGuide, saveGuide, searchGuide, guideTerms, refresh: () => { drawGuides(); drawForm(); } };
  }

  // =====================================================================================================
  // WREN, Relationship Manager: who to reach out to, why, and a message ready to send
  // =====================================================================================================
  const W_DEFAULT = {
    thanks: ["Thank-you and review ask", "Hi {first}, it's {me}. Congratulations again on the new home! It was a pleasure working with you. If you were happy with how everything went, a quick review would mean a lot. And if you ever need anything, I'm one text away."],
    checkin30: ["30-day check-in", "Hi {first}, it's {me}. You're about a month into the new place. How is everything going? If any mail about your loan or escrow looks confusing, send it my way and I'll walk you through it."],
    checkin180: ["6-month check-in", "Hi {first}, {me} here. Six months already! Just checking in to see how the home is treating you. If you know anyone thinking about buying or refinancing, I'd be glad to take care of them the way I took care of you."],
    anniv: ["Home anniversary", "Happy home anniversary, {first}! That's {years} in the home. If you ever want to talk through your options or have a question about your mortgage, I'm here."],
    touch: ["Stay in touch", "Hi {first}, it's {me}. It's been a while, so I wanted to check in. How are things with the house? Anything I can help with?"],
    partner: ["Partner check-in", "Hi {first}, it's {me}. Wanted to check in and see what you have coming up. Any buyers I can help get ready this month?"],
    refthanks: ["Thank them for the referral", "Hi {first}, it's {me}. {client}'s loan just funded. Thank you for the referral. I really appreciate you trusting me with your clients."],
  };
  const wTemplate = (k) => ((SETTINGS.wren_templates || {})[k]) || W_DEFAULT[k][1];
  const myName = () => SETTINGS.wren_name || ((CONFIG.brand && CONFIG.brand.name) || "").split(/[|,]/)[0].trim().split(" ")[0] || "your loan officer";
  const addDays = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
  const addYears = (d, n) => { const x = new Date(d + "T12:00:00"); x.setFullYear(x.getFullYear() + n); return x.toLocaleDateString("en-CA"); };
  // Wren's brain: the outreach that is due now, and what's coming in the next 30 days.
  function wrenList() {
    const d = D(), t = today(), due = [], soon = [], seen = new Set();
    const sent = (cid, key) => d.acts.some(a => a.contact_id === cid && (a.body || "").startsWith(`Wren: ${key} ·`));
    const last = (c) => [c.created_at, ...d.acts.filter(a => a.contact_id === c.id).map(a => a.done_at || a.created_at)].filter(Boolean).sort().pop();
    const push = (c, key, tpl, on, why, extra = {}) => { if (!c || sent(c.id, key)) return;
      const item = { c, key, tpl, on, why, text: wTemplate(tpl).replace(/\{first\}/g, c.first_name || "there").replace(/\{me\}/g, myName()).replace(/\{years\}/g, extra.years || "").replace(/\{client\}/g, extra.client || "your client") };
      if (on <= t && on >= addDays(t, -45)) { due.push(item); seen.add(c.id); } else if (on > t && on <= addDays(t, 30)) soon.push(item); };
    for (const l of d.loans) { if (l.stage !== "closed" || !l.closed_on) continue; const c = K.contact(l.contact_id); if (!c) continue;
      push(c, `thanks-${l.id}`, "thanks", addDays(l.closed_on, 7), `Funded ${nice(l.closed_on)}`);
      push(c, `checkin30-${l.id}`, "checkin30", addDays(l.closed_on, 30), "A month since funding");
      push(c, `checkin180-${l.id}`, "checkin180", addDays(l.closed_on, 182), "Six months since funding");
      for (let y = 1; y <= 30; y++) { const on = addYears(l.closed_on, y); if (on > addDays(t, 30)) break; push(c, `anniv${y}-${l.id}`, "anniv", on, `${y}-year home anniversary`, { years: y === 1 ? "1 year" : `${y} years` }); }
      const r = K.contact(c.referred_by); if (r) push(r, `refthanks-${l.id}`, "refthanks", l.closed_on, `${name(c)}'s loan funded`, { client: c.first_name || name(c) });
    }
    for (const c of d.contacts) { if (seen.has(c.id) || name(c) === "Unnamed") continue; const quiet = daysSince(last(c));
      if (c.kind === "past_client" && quiet >= 90) due.push({ c, key: "touch", tpl: "touch", on: t, why: `No contact in ${quiet} days`, text: wTemplate("touch").replace(/\{first\}/g, c.first_name || "there").replace(/\{me\}/g, myName()) });
      if ((c.kind === "realtor" || c.kind === "partner") && quiet >= 30) due.push({ c, key: "partner", tpl: "partner", on: t, why: `No contact in ${quiet} days`, text: wTemplate("partner").replace(/\{first\}/g, c.first_name || "there").replace(/\{me\}/g, myName()) }); }
    return { due: due.sort((a, b) => a.on.localeCompare(b.on)), soon: soon.sort((a, b) => a.on.localeCompare(b.on)) };
  }
  function wrenView(root) {
    const { due, soon } = wrenList();
    const logged = async (i, kind) => { await q(sb.from("activities").insert({ id: uuid(), user_id: UID, contact_id: i.c.id, kind, body: `Wren: ${i.key} · ${W_DEFAULT[i.tpl][0]}` })); await K.load(); settle(); draw(); toast(`Logged on ${name(i.c)}.`); };
    const item = (i) => { const digits = (i.c.phone || "").replace(/\D/g, ""), msg = el("textarea", { value: i.text, style: "min-height:128px;margin-top:8px" });
      return el("div", { className: "tm-out" }, el("div", { style: "display:flex;gap:10px;align-items:baseline;justify-content:space-between" },
          el("a", { href: "#", style: "color:inherit;font-weight:700", textContent: name(i.c), onclick: (e) => { e.preventDefault(); K.show({ name: "contact", id: i.c.id }); } }), el("span", { className: "muted small", textContent: `${W_DEFAULT[i.tpl][0]} · ${i.why}` })), msg,
        el("div", { className: "tm-acts" },
          digits.length === 10 ? el("a", { className: "btn soft", href: "#", textContent: "Text", onclick: (e) => { e.preventDefault(); location.href = `sms:+1${digits}?&body=${encodeURIComponent(msg.value)}`; } }) : null,
          i.c.email ? el("a", { className: "btn soft", href: "#", textContent: "Email", onclick: (e) => { e.preventDefault(); location.href = `mailto:${i.c.email}?subject=${encodeURIComponent("Checking in")}&body=${encodeURIComponent(msg.value)}`; } }) : null,
          el("button", { className: "btn soft", textContent: "Copy", onclick: async () => { try { await navigator.clipboard.writeText(msg.value); toast("Copied."); } catch { msg.select(); toast("Select and copy the message.", true); } } }),
          el("button", { className: "btn primary", textContent: "Mark sent", onclick: calm(() => logged(i, digits.length === 10 ? "text" : i.c.email ? "email" : "note")) })),
        digits.length !== 10 && !i.c.email ? el("p", { className: "muted small", style: "margin:6px 0 0", textContent: "No phone or email saved for this contact yet." }) : null); };
    const tplBox = el("details", { className: "more" }, el("summary", { textContent: "Edit Wren's messages" }),
      sub("Use {first} for their first name and {me} for yours. Keep rates, payments and approval promises out of these."),
      inp("Sign messages as", SETTINGS.wren_name || myName(), F.text, lazy((v) => saveSettings({ wren_name: v }))),
      Object.entries(W_DEFAULT).map(([k, [title]]) => area(title, wTemplate(k), lazy((v) => saveSettings({ wren_templates: { ...(SETTINGS.wren_templates || {}), [k]: v } })))));
    root.append(card(`Reach out now (${due.length})`, sub("Past clients, realtors and partners who are due to hear from you. Edit the message, send it from your own phone or email, then mark it sent so it's logged."),
        due.length ? due.map(item) : el("p", { className: "muted", style: "margin:8px 0 0", textContent: D().contacts.length ? "Nobody is due right now." : "Add contacts in Pipeline and Wren will tell you who to reach out to and when." })),
      soon.length ? card("Coming up in the next 30 days", soon.map(i => rowItem(name(i.c), `${W_DEFAULT[i.tpl][0]} · ${nice(i.on)}`, null, () => K.show({ name: "contact", id: i.c.id })))) : "",
      card("How Wren decides", el("ul", { className: "tm-asks" }, ["Funded loans: a thank-you a week after funding, check-ins at 30 days and 6 months, and every home anniversary.", "The realtor or partner who referred a funded loan gets a thank-you.", "Past clients after 90 days of silence. Realtors and partners after 30.", "Wren drafts; you send. Nothing goes out on its own."].map(x => el("li", { textContent: x }))), tplBox));
  }

  // =====================================================================================================
  // REMY, Receptionist: capture a call in seconds; her script for when she can answer the phone herself
  // =====================================================================================================
  const R_NEEDS = [["purchase", "Wants to buy"], ["refinance", "Wants to refinance"], ["cash_out", "Wants cash out"], ["existing", "Question about a loan in process"], ["partner", "Realtor or partner calling"], ["other", "Something else"]];
  const R_DEFAULT = { greeting: "Thanks for calling {me}'s office. This is Remy, the assistant. How can I help you today?", hours: "Monday to Friday, 9 AM to 6 PM",
    questions: "Are you looking to buy, refinance, or ask about a loan that's already in process?\nWhat's the best number and time to reach you?\nAre you working with a real estate agent?\nRoughly when are you hoping to make a move?" };
  let CALL = null;
  const newCall = () => ({ name: "", phone: "", need: "purchase", notes: "", due: today() });
  // Remy's brain: a call in, the right records out (existing contact matched by phone, else a new lead).
  async function remySave(call) {
    const d = D(), digits = (call.phone || "").replace(/\D/g, ""), parts = call.name.trim().split(/\s+/), first = F.name.parse(parts[0] || ""), lastName = F.name.parse(parts.slice(1).join(" "));
    let c = digits.length === 10 && d.contacts.find(x => (x.phone || "").replace(/\D/g, "") === digits), isNew = !c;
    if (!c) { c = { id: uuid(), user_id: UID, kind: call.need === "partner" ? "realtor" : "borrower", first_name: first, last_name: lastName, phone: F.phone.live(call.phone || ""), source: "Phone call" }; await q(sb.from("contacts").insert(c)); }
    const need = label(R_NEEDS, call.need);
    await q(sb.from("activities").insert({ id: uuid(), user_id: UID, contact_id: c.id, kind: "call", body: `Remy: ${need}${call.notes.trim() ? ". " + call.notes.trim() : ""}` }));
    await q(sb.from("activities").insert({ id: uuid(), user_id: UID, contact_id: c.id, kind: "task", body: `Call back: ${need.toLowerCase()}`, due_on: call.due || today() }));
    let loan = false;
    if (["purchase", "refinance", "cash_out"].includes(call.need) && !d.loans.some(l => l.contact_id === c.id && K.ACTIVE.includes(l.stage))) { await q(sb.from("loans").insert({ id: uuid(), user_id: UID, contact_id: c.id, purpose: call.need })); loan = true; }
    await K.load(); return { id: c.id, isNew, loan, who: isNew ? (first || "The caller") : name(c) };
  }
  function remyView(root) {
    CALL = CALL || newCall(); const set = (k) => (v) => { CALL[k] = v; }, done = el("div");
    const cfg = { ...R_DEFAULT, ...(SETTINGS.remy || {}) }, saveCfg = (k) => lazy((v) => saveSettings({ remy: { ...(SETTINGS.remy || {}), [k]: v } }));
    const due = el("input", { type: "date", value: CALL.due, onchange: () => { CALL.due = due.value; } });
    const calls = D().acts.filter(a => a.kind === "call" && (a.body || "").startsWith("Remy:")).slice(0, 8);
    root.append(el("div", { className: "tm-note" }, el("b", { textContent: "Remy can't answer your phone yet. " }), "That takes a phone number and AI credits. Until then, use this page to log a call while you're still on it: she files the caller, the call and a call-back for you."),
      card("New caller", two(inp("Name", CALL.name, F.text, set("name"), { placeholder: "First and last" }), inp("Phone", CALL.phone, F.phone, set("phone"))),
        two(sel("What they need", R_NEEDS, CALL.need, set("need")), wrap("Call back by", due)),
        area("Notes (optional)", CALL.notes, set("notes"), { placeholder: "Anything they said that you'll want later" }),
        el("div", { className: "row" }, el("button", { className: "btn primary", textContent: "Save call", onclick: calm(async () => {
          const digits = CALL.phone.replace(/\D/g, ""); if (!CALL.name.trim() && digits.length !== 10) return toast("Add a name or a 10-digit phone number.", true);
          if (digits.length && digits.length !== 10) return toast("Enter a 10-digit phone number.", true);
          const r = await remySave(CALL); settle(); CALL = newCall(); draw();
          $("#remyDone").replaceChildren(el("div", { className: "tm-note", style: "margin-top:12px" }, `${r.who} ${r.isNew ? "was added to your contacts" : "was already in your contacts, so the call went on their record"}${r.loan ? ", with a new lead in your pipeline" : ""}. A call-back is on your Today list. `,
            el("a", { href: "#", style: "font-weight:700;color:inherit", textContent: "Open", onclick: (e) => { e.preventDefault(); K.show({ name: "contact", id: r.id }); } })));
        }) })), el("div", { id: "remyDone" })), done,
      calls.length ? card("Recent calls", calls.map(a => rowItem(name(K.contact(a.contact_id)), `${a.body.replace(/^Remy: /, "")} · ${nice(a.created_at)}`, null, () => K.show({ name: "contact", id: a.contact_id })))) : "",
      card("Remy's script", sub("What Remy will say and ask once she answers calls herself. She never quotes rates or payments and never tells anyone they're approved."),
        area("Greeting", cfg.greeting, saveCfg("greeting")), inp("Office hours", cfg.hours, F.text, saveCfg("hours")),
        area("Questions she asks (one per line)", cfg.questions, saveCfg("questions"), { style: "min-height:120px" })));
  }

  // =====================================================================================================
  // TALLY, Call Coach: score a call against a rubric, then see where you keep losing points
  // =====================================================================================================
  const RUBRIC = {
    borrower: ["Borrower call", [["open", "Opened warmly and said who you are"], ["goal", "Asked what they want to do and by when"], ["income", "Asked about work and income"], ["funds", "Asked about down payment and funds to close"],
      ["source", "Asked how they heard about you"], ["steps", "Explained the next steps and the documents you'll need"], ["next", "Set a specific time for the next contact"], ["careful", "Promised nothing you can't stand behind (no rate or approval guarantees)"]]],
    partner: ["Realtor or partner call", [["value", "Led with something useful for their clients"], ["deals", "Asked what they have coming up"], ["update", "Gave an update on files you share"], ["needs", "Asked what they need from a lender"],
      ["ask", "Asked for the next introduction"], ["next", "Set the next touch"]]],
  };
  let REVIEW = null;
  const newReview = () => ({ contact_id: "", call_type: "borrower", call_on: today(), answers: {}, notes: "", transcript: "" });
  const scoreOf = (r) => { const items = RUBRIC[r.call_type][1]; return Math.round(items.reduce((t, [k]) => t + (r.answers[k] ?? 0), 0) / items.length * 100); };
  // Tally's brain: the pattern across your scored calls.
  function tallyCoach(reviews) {
    if (!reviews.length) return null;
    const recent = reviews.slice(0, 10), avg = Math.round(recent.reduce((t, r) => t + r.score, 0) / recent.length), prior = reviews.slice(10, 20);
    const miss = new Map(); for (const r of recent) for (const [k, text] of (RUBRIC[r.call_type] || RUBRIC.borrower)[1]) if ((r.answers[k] ?? 0) < 1) miss.set(text, (miss.get(text) || 0) + 1);
    return { n: recent.length, avg, prior: prior.length ? Math.round(prior.reduce((t, r) => t + r.score, 0) / prior.length) : null, weak: [...miss.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3) };
  }
  function tallyView(root) {
    REVIEW = REVIEW || newReview(); const set = (k) => (v) => { REVIEW[k] = v; }, coach = tallyCoach(T.reviews);
    const scoreEl = el("b", { className: "tm-score", id: "tallyScore" }), showScore = () => { scoreEl.textContent = Object.keys(REVIEW.answers).length ? scoreOf(REVIEW) + " / 100" : "Not scored yet"; };
    const row = ([k, text]) => { const pick = el("div", { className: "tm-pick" }, [[1, "Yes"], [0.5, "Partly"], [0, "No"]].map(([v, t]) => el("button", { className: REVIEW.answers[k] === v ? "on" : "", textContent: t,
      onclick: () => { REVIEW.answers[k] = v; [...pick.children].forEach(b => b.classList.toggle("on", b.textContent === t)); showScore(); } }))); return el("div", { className: "tm-rub" }, el("span", { textContent: text }), pick); };
    const on = el("input", { type: "date", value: REVIEW.call_on, onchange: () => { REVIEW.call_on = on.value || today(); } });
    showScore();
    root.append(el("div", { className: "tm-note" }, el("b", { textContent: "Tally can't listen to your calls yet. " }), "That takes call recording and AI credits. Until then, score the call yourself right after you hang up; it takes under a minute and she tracks the pattern."),
      coach ? card("Your coaching", el("div", { className: "crm-stats" }, el("div", { className: "crm-stat" }, el("b", { textContent: String(coach.avg) }), el("span", { textContent: "Average score" }), el("small", { className: "muted", textContent: `last ${plural(coach.n, "call")}` })),
          el("div", { className: "crm-stat" }, el("b", { textContent: coach.prior == null ? "–" : (coach.avg - coach.prior > 0 ? "+" : "") + (coach.avg - coach.prior) }), el("span", { textContent: "Trend" }), el("small", { className: "muted", textContent: coach.prior == null ? "needs more than 10 calls" : "vs the 10 before" }))),
        coach.weak.length ? el("div", { style: "margin-top:12px" }, el("b", { className: "small", textContent: "Where you lose points most:" }), el("ul", { className: "tm-asks" }, coach.weak.map(([text, n]) => el("li", { textContent: `${text} (${n} of ${coach.n})` }))))
          : el("p", { className: "muted small", style: "margin:10px 0 0", textContent: "Full marks on every item so far." })) : "",
      card("Score a call", two(sel("Kind of call", Object.entries(RUBRIC).map(([k, v]) => [k, v[0]]), REVIEW.call_type, (v) => { REVIEW.call_type = v; REVIEW.answers = {}; draw(); }), wrap("Date", on)),
        sel("Who was it with? (optional)", [["", "Not in my contacts"], ...D().contacts.filter(c => name(c) !== "Unnamed").map(c => [c.id, name(c)])], REVIEW.contact_id, set("contact_id")),
        el("div", { style: "margin-top:12px" }, RUBRIC[REVIEW.call_type][1].map(row)),
        el("div", { style: "display:flex;justify-content:space-between;align-items:center;margin-top:12px" }, el("span", { className: "muted small", textContent: "Score" }), scoreEl),
        area("What would you do differently? (optional)", REVIEW.notes, set("notes")),
        el("details", { className: "more" }, el("summary", { textContent: "Add a transcript or notes from the call" }), sub("Saved with the review for when Tally can read it herself. Leave out Social Security numbers, birth dates and account numbers."), area("Transcript", REVIEW.transcript, set("transcript"), { style: "min-height:120px" })),
        el("div", { className: "row" }, el("button", { className: "btn primary", textContent: "Save review", onclick: calm(async () => {
          const items = RUBRIC[REVIEW.call_type][1]; if (items.some(([k]) => REVIEW.answers[k] == null)) return toast("Answer every line first.", true);
          const row = { id: uuid(), user_id: UID, contact_id: REVIEW.contact_id || null, call_on: REVIEW.call_on, call_type: REVIEW.call_type, answers: REVIEW.answers, score: scoreOf(REVIEW), notes: REVIEW.notes.trim(), transcript: REVIEW.transcript.trim() };
          await q(sb.from("call_reviews").insert(row));
          if (row.contact_id) { await q(sb.from("activities").insert({ id: uuid(), user_id: UID, contact_id: row.contact_id, kind: "note", body: `Tally: ${RUBRIC[row.call_type][0].toLowerCase()} scored ${row.score}/100` })); await K.load(); }
          T.reviews.unshift({ ...row, created_at: new Date().toISOString() }); T.reviews.sort((a, b) => b.call_on.localeCompare(a.call_on)); REVIEW = newReview(); settle(); draw(); toast(`Saved. That call scored ${row.score}.`);
        }) }))),
      T.reviews.length ? card("Scored calls", T.reviews.slice(0, 12).map(r => rowItem(`${r.score} / 100 · ${(RUBRIC[r.call_type] || RUBRIC.borrower)[0]}`, [r.contact_id && name(K.contact(r.contact_id)), nice(r.call_on), r.notes].filter(Boolean).join(" · "),
        smallBtn("Delete", act(async () => { if (!confirm("Delete this review?")) return; await q(sb.from("call_reviews").delete().eq("user_id", UID).eq("id", r.id)); T.reviews = T.reviews.filter(x => x.id !== r.id); draw(); }))))) : "");
  }

  // =====================================================================================================
  // Team hub and plumbing
  // =====================================================================================================
  const AGENTS = [
    ["juno", "J", "Juno", "Marketing Manager", "Writes, designs and schedules your posts.", () => go("create")],
    ["hazel", "H", "Hazel", "Application Assistant", "Document checklists and answers about your pipeline.", () => go("pipeline")],
    ["archie", "A", "Archie", "Scenario Researcher", "Checks a scenario against program guidelines and your lender guides."],
    ["wren", "W", "Wren", "Relationship Manager", "Tells you who to reach out to and drafts the message."],
    ["remy", "R", "Remy", "Receptionist", "Logs callers as leads with a call-back in seconds."],
    ["tally", "T", "Tally", "Call Coach", "Scores your calls and shows where you lose points."],
  ];
  const VIEWS = { archie: archieView, wren: wrenView, remy: remyView, tally: tallyView };
  function status(id) {
    if (id === "archie") return [plural(T.scenarios.length, "saved scenario"), plural(T.docs.length, "lender guide")].join(" · ");
    if (id === "wren") { const n = wrenList().due.length; return n ? `${n} ${n === 1 ? "person" : "people"} to reach out to` : "Nobody due right now"; }
    if (id === "remy") { const n = D().acts.filter(a => a.kind === "call" && (a.body || "").startsWith("Remy:") && daysSince(a.created_at) < 7).length; return `${plural(n, "call")} logged this week`; }
    if (id === "tally") { const c = tallyCoach(T.reviews); return c ? `Average ${c.avg} over ${plural(c.n, "call")}` : "No calls scored yet"; }
    if (id === "hazel") { const n = window.CRM.followUps().length; return n ? `${plural(n, "follow-up")} on your Today list` : "Pipeline is caught up"; }
    return isPro() ? "Working" : "Pro";
  }
  const open = (view, isBack) => { VIEW = view; try { history[isBack || view === "hub" ? "replaceState" : "pushState"]({ team: view }, ""); } catch {} draw(); window.scrollTo(0, 0); };
  function draw() {
    const root = $("#tab-team"), y = window.scrollY; root.replaceChildren();
    if (VIEW === "hub" || !VIEWS[VIEW]) {
      VIEW = "hub";
      root.append(el("div", { className: "page-title" }, "Team ", el("span", { className: "pill pro", textContent: "Preview" })),
        el("p", { className: "page-sub", textContent: "Your AI employees. Today they work from built-in rules and your own data; AI-written answers come with Pro credits." }),
        el("div", { className: "tm-grid" }, AGENTS.map(([id, letter, nm, role, what, fn]) => el("button", { className: "tm-agent", "data-agent": id, onclick: fn || (() => open(id)) },
          el("div", { className: "tm-hd" }, face(letter), el("div", {}, el("b", { textContent: nm }), el("span", { textContent: role }))), el("p", { textContent: what }), el("span", { className: "pill", textContent: status(id) })))));
      return;
    }
    const a = AGENTS.find(x => x[0] === VIEW);
    const box = el("div", { className: "crm-narrow" }, el("button", { className: "btn ghost", textContent: "← Team", style: "padding-left:0", onclick: () => open("hub", true) }),
      el("div", { className: "tm-hd", style: "margin:4px 0 14px" }, face(a[1]), el("div", {}, el("b", { style: "font-size:22px", textContent: a[2] }), el("span", { textContent: a[3] }))));
    if (!agentsOn()) box.append(card(null, el("p", { style: "margin:0 0 12px", textContent: a[4] }), el("button", { className: "btn pro block", textContent: `Upgrade to Pro to use ${a[2]}`, onclick: () => upgrade() })));
    else VIEWS[VIEW](box);
    root.append(box); window.scrollTo(0, y);
  }
  async function load() {
    if (!K.loaded()) await K.load();
    const [scenarios, docs, reviews] = await Promise.all([
      q(sb.from("scenarios").select("*").eq("user_id", UID).order("created_at", { ascending: false })),
      q(sb.from("guideline_docs").select("*").eq("user_id", UID).order("created_at", { ascending: false })),
      q(sb.from("call_reviews").select("*").eq("user_id", UID).order("call_on", { ascending: false }))]);
    T = { scenarios, docs, reviews }; LOADED = true;
  }

  document.head.append(el("style", { textContent: `
    body[data-tab="team"] main{max-width:980px}
    #tab-team .crm-narrow{max-width:680px;margin:0 auto}#tab-team input.bad{border-color:var(--danger)}
    .tm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
    .tm-agent{text-align:left;background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px;box-shadow:var(--shadow);cursor:pointer;display:flex;flex-direction:column;gap:10px;color:var(--text);font:inherit}
    .tm-agent p{margin:0;color:var(--muted);font-size:14px;flex:1}.tm-agent .pill{align-self:flex-start}
    .tm-hd{display:flex;gap:12px;align-items:center}.tm-hd b{display:block;font-size:17px}.tm-hd span{font-size:13px;color:var(--muted);font-weight:600}
    .tm-face{width:40px;height:40px;border-radius:50%;background:var(--brand);color:#fff;display:grid;place-items:center;font-weight:800;flex:none}
    .tm-note{background:var(--accent-soft);border-radius:14px;padding:12px 14px;font-size:14px;margin-bottom:14px}
    .tm-item{display:flex;gap:10px;padding:10px 0;border-top:1px solid var(--line);font-size:14px}.tm-item a{display:inline-block;margin-top:2px}
    .tm-ic{flex:none;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:800;color:#fff;margin-top:1px}
    .tm-ok{background:#1f9d6b}.tm-warn{background:#d98a00}.tm-no{background:#d64545}.tm-info{background:#7a8194;font-style:italic}
    .tm-asks{margin:6px 0 0;padding-left:20px;font-size:14px}.tm-asks li{margin:4px 0}
    .tm-quote{border-left:3px solid var(--accent);padding:6px 0 6px 12px;margin-top:10px}.tm-quote mark{background:var(--accent-soft);color:inherit;font-weight:700;border-radius:3px;padding:0 2px}
    .tm-out{padding:14px 0;border-top:1px solid var(--line)}.tm-acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.tm-acts .btn{padding:9px 14px;text-decoration:none;flex:1}
    .tm-rub{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:10px 0;border-top:1px solid var(--line);font-size:14px}
    .tm-pick{display:flex;flex:none;border:1px solid var(--line);border-radius:10px;overflow:hidden}.tm-pick button{border:0;background:var(--bg);padding:7px 10px;font-size:13px;font-weight:600;cursor:pointer;color:var(--text)}
    .tm-pick button+button{border-left:1px solid var(--line)}.tm-pick button.on{background:var(--brand);color:#fff}
    .tm-score{font-size:20px}
    #tab-team textarea{width:100%}#tab-team input[type=date]{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:12px;background:var(--bg)}
    #tab-team .arch .t b{white-space:normal}
    @media (max-width:440px){nav.tabs{padding-left:2px;padding-right:2px}nav.tabs button{min-width:0;flex:1 1 0;padding:4px 1px;font-size:10px}}
    @media (max-width:520px){.tm-rub{flex-direction:column;align-items:flex-start}}` }));
  document.querySelector("main").append(el("section", { id: "tab-team", className: "tab hidden" }));
  const btn = el("button", { "data-tab": "team", onclick: () => { VIEW = "hub"; go("team"); } }); // the tab always opens the team list
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17.5" cy="9" r="2.4"/><path d="M16.5 14.2c2.6.3 4.5 2.4 4.5 5"/></svg>Team';
  $("#tabs").insertBefore(btn, $('#tabs button[data-tab="settings"]'));
  window.addEventListener("popstate", (e) => { if (CURRENT !== "team" || !LOADED) return; VIEW = (e.state && e.state.team) || "hub"; draw(); });
  window.EXTRA_TABS = { ...(window.EXTRA_TABS || {}), team: async () => {
    const root = $("#tab-team"), at = document.activeElement;
    if (LOADED && root.contains(at) && /INPUT|TEXTAREA/.test(at.tagName)) return; // don't wipe what's being typed when the app comes back into view
    if (VIEW === "hub") try { history.replaceState({ team: "hub" }, ""); } catch {} // a reload can leave an old step behind; start clean
    if (!LOADED) root.replaceChildren(el("div", { className: "empty", textContent: "Loading your team…" }));
    try { await load(); draw(); }
    catch (e) { if (!LOADED) root.replaceChildren(el("div", { className: "empty" }, el("div", { style: "font-weight:700;color:var(--text)", textContent: "Couldn't load your team" }), el("div", { style: "margin:6px 0 14px", textContent: "Check your connection and try again." }),
      el("button", { className: "btn soft", textContent: "Try again", onclick: () => window.EXTRA_TABS.team() }))); else toast("Couldn't refresh: " + e.message, true); } } };
  window.TEAM = { archieRead, wrenList, tallyCoach, searchGuide, guideTerms, textPages, reset: () => { LOADED = false; VIEW = "hub"; T = { scenarios: [], docs: [], reviews: [] }; S = blank(); RESULT = null; CALL = REVIEW = null; GUIDES.clear(); } };
})();
