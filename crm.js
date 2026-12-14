// LendLoom Pipeline (CRM preview). Loaded only for accounts with profiles.crm_enabled; the database enforces
// the same rule, so nobody else can read or write this data even if they load this file.
// Uses the page's helpers: sb, UID, q, el, $, toast, go, SETTINGS, saveSettings, isPro, upgrade, HAZEL_ON.
(() => {
  const STAGES = [["lead", "Lead"], ["application", "Application"], ["processing", "Processing"], ["underwriting", "Underwriting"],
    ["approved", "Approved"], ["clear_to_close", "Clear to close"], ["closed", "Funded"], ["lost", "Lost"]];
  const ACTIVE = ["lead", "application", "processing", "underwriting", "approved", "clear_to_close"];
  const QUIET_DAYS = { lead: 2, application: 3, processing: 5, underwriting: 5, approved: 5, clear_to_close: 2 }; // Wren's nudge rules
  const NEXT_STEP = { lead: "Have the first call and fill in the application questions.", application: "Collect the documents on the checklist.",
    processing: "Chase any missing documents and order what the file needs.", underwriting: "Watch for conditions and answer them the same day.",
    approved: "Clear the remaining conditions and lock in the closing date.", clear_to_close: "Confirm the closing time with everyone and check in the day before.",
    closed: "Ask for a review and a referral, and set a check-in for 30 days out.", lost: "Note why, and set a reminder to check back in." };
  const KINDS = [["borrower", "Borrower"], ["realtor", "Realtor"], ["partner", "Referral partner"], ["past_client", "Past client"], ["other", "Other"]];
  const PURPOSES = [["purchase", "Purchase"], ["refinance", "Refinance"], ["cash_out", "Cash-out refinance"]];
  const TYPES = [["conventional", "Conventional"], ["fha", "FHA"], ["va", "VA"], ["usda", "USDA"], ["jumbo", "Jumbo"], ["non_qm", "Non-QM"], ["dscr", "DSCR"]];
  const SOURCES = ["Realtor referral", "Past client referral", "Friend or family", "Social media", "Website", "Open house", "Builder", "CPA or financial planner", "Purchased lead", "Phone call"];
  const ACT_KINDS = [["note", "Note"], ["call", "Call"], ["email", "Email"], ["text", "Text"], ["meeting", "Meeting"], ["task", "To-do"]];
  const APP_FIELDS = [
    ["employment", "Employment", [["", "Not asked yet"], ["w2", "W-2 employee"], ["self_employed", "Self-employed"], ["retired", "Retired / fixed income"], ["other", "Other"]]],
    ["occupancy", "Occupancy", [["", "Not asked yet"], ["primary", "Primary residence"], ["second_home", "Second home"], ["investment", "Investment property"]]],
    ["property_type", "Property type", [["", "Not asked yet"], ["single_family", "Single family"], ["condo", "Condo"], ["multi_unit", "2-4 units"], ["manufactured", "Manufactured"]]],
    ["credit_range", "Credit range (self-reported)", [["", "Not asked yet"], ["740+", "740+"], ["700-739", "700-739"], ["660-699", "660-699"], ["620-659", "620-659"], ["under-620", "Below 620"]]],
    ["first_time", "First-time buyer", [["", "Not asked yet"], ["yes", "Yes"], ["no", "No"]]],
    ["gift_funds", "Using gift funds", [["", "Not asked yet"], ["yes", "Yes"], ["no", "No"]]],
  ];

  // ---------- formatting ----------
  const uuid = () => crypto.randomUUID ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
  const label = (list, v) => (list.find(x => x[0] === v) || [v, v])[1];
  const name = (c) => c ? (`${c.first_name} ${c.last_name}`.trim() || c.company || c.email || "Unnamed") : "?";
  const money = (n) => n == null || n === "" ? "" : "$" + Math.round(Number(n)).toLocaleString("en-US");
  const short = (n) => n >= 1e6 ? "$" + (n / 1e6).toFixed(2).replace(/\.?0+$/, "") + "M" : n >= 1e4 ? "$" + Math.round(n / 1e3) + "K" : money(n) || "$0";
  const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local
  const plusDays = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA");
  const daysSince = (iso) => Math.floor((Date.now() - new Date(iso)) / 864e5);
  const day = (d) => new Date(d.length === 10 ? d + "T12:00:00" : d);
  const nice = (d) => day(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const niceTime = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  const sum = (loans) => loans.reduce((t, l) => t + Number(l.amount || 0), 0);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  // Each kind of field knows how to format itself as you type (live), check itself, and what to store (parse).
  const F = {
    money: { live: (v) => { const d = v.replace(/\D/g, "").replace(/^0+(?=\d)/, ""); return d ? "$" + Number(d).toLocaleString("en-US") : ""; },
      parse: (v) => { const d = v.replace(/\D/g, ""); return d ? Number(d) : null; }, props: { inputMode: "numeric", placeholder: "$0" } },
    phone: { live: (v) => { let d = v.replace(/\D/g, ""); if (d.length === 11 && d[0] === "1") d = d.slice(1); d = d.slice(0, 10);
        return d.length > 6 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d.length > 3 ? `(${d.slice(0, 3)}) ${d.slice(3)}` : d; },
      check: (v) => { const n = v.replace(/\D/g, "").length; return n === 0 || n === 10 ? "" : "Enter a 10-digit phone number."; }, props: { inputMode: "tel", placeholder: "(555) 555-5555" } },
    email: { parse: (v) => v.toLowerCase(), check: (v) => !v || /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(v) ? "" : "That doesn't look like an email address.",
      props: { inputMode: "email", autocapitalize: "off", placeholder: "name@example.com" } },
    pct: { live: (v) => v.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 5), parse: (v) => v === "" ? null : Number(v),
      check: (v) => v === "" || (Number(v) >= 0 && Number(v) <= 100) ? "" : "Enter a percent from 0 to 100.", props: { inputMode: "decimal", placeholder: "%" } },
    name: { parse: (v) => v && (v === v.toLowerCase() || v === v.toUpperCase()) ? v.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : v },
    text: {},
  };

  // Hazel's checklist: the documents this kind of loan typically needs. Rule-based.
  function docsFor(loan) {
    const a = loan.application || {}, d = [["id", "Government photo ID"]];
    if (loan.loan_type === "dscr") d.push(["lease", "Lease agreement or market rent estimate"], ["entity", "LLC documents (if vesting in an entity)"]);
    else if (a.employment === "self_employed") d.push(["tax1040", "Personal tax returns, last 2 years (all schedules)"], ["taxbiz", "Business tax returns, last 2 years (if applicable)"], ["pnl", "Year-to-date profit and loss statement"]);
    else if (a.employment === "retired") d.push(["award", "Social Security / pension award letters"], ["1099", "1099s for the last 2 years"]);
    else d.push(["paystubs", "Pay stubs covering the last 30 days"], ["w2", "W-2s for the last 2 years"]);
    if (loan.loan_type === "non_qm") d.push(["bankstmt12", "12-24 months of bank statements (bank-statement programs)"]);
    d.push(["bank", "Bank statements, most recent 2 months (all pages)"]);
    if (loan.purpose === "purchase") d.push(["contract", "Signed purchase agreement"], ["emd", "Earnest money deposit receipt"]);
    else d.push(["mtgstmt", "Current mortgage statement"], ["hoi", "Homeowners insurance declarations page"]);
    if (loan.loan_type === "va") d.push(["coe", "Certificate of Eligibility (COE)"], ["dd214", "DD-214 or statement of service"]);
    if (loan.loan_type === "usda") d.push(["household", "Income documents for all adult household members"]);
    if (a.gift_funds === "yes") d.push(["gift", "Signed gift letter and donor's proof of funds"]);
    if (a.occupancy === "investment" && loan.loan_type !== "dscr") d.push(["leases", "Lease agreements for rental properties owned"]);
    if (a.property_type === "condo") d.push(["hoa", "HOA contact for the condo questionnaire"]);
    return d;
  }
  // Moving a loan to Funded stamps the date once; Wren's check-ins count from it.
  const stagePatch = (l, stage) => stage === "closed" && !l.closed_on ? { stage, closed_on: today() } : { stage };
  const missing = (l) => docsFor(l).filter(([id]) => !(l.checklist || {})[id]).map(x => x[1]);

  // ---------- data ----------
  let D = { contacts: [], loans: [], acts: [] }, LOADED = false, VIEW = { name: "list" }, LAST = "", SEARCH = "", KIND = "", SORT = "name";
  async function load() {
    await flush(); // never reload over something typed but not yet saved
    const [contacts, loans, acts] = await Promise.all([
      q(sb.from("contacts").select("*").eq("user_id", UID).order("last_name")),
      q(sb.from("loans").select("*").eq("user_id", UID).order("created_at")),
      q(sb.from("activities").select("*").eq("user_id", UID).order("created_at", { ascending: false }))]);
    D = { contacts, loans, acts }; LOADED = true;
  }
  const contact = (id) => D.contacts.find(c => c.id === id);
  const SAVING = new Set(); // saves still on their way, so leaving a screen never races a field you just typed in
  const save = (table, id, patch) => { const p = q(sb.from(table).update({ ...patch, ...(table === "activities" ? {} : { updated_at: new Date().toISOString() }) }).eq("user_id", UID).eq("id", id));
    SAVING.add(p); p.then(() => SAVING.delete(p), () => SAVING.delete(p)); return p; };
  // Buttons switch off while their action runs, so a double tap can't do it twice.
  const act = (fn) => async (e) => { const b = e && e.currentTarget && e.currentTarget.tagName === "BUTTON" ? e.currentTarget : null;
    if (b) b.disabled = true;
    try { await flush(); await fn(e); } catch (err) { toast("Couldn't save: " + err.message, true); } finally { if (b) b.disabled = false; } };
  const reload = async () => { await load(); draw(); };
  // Leaving a contact you added but never filled in removes it, so the list doesn't collect blanks.
  async function tidy(next) {
    if (VIEW.name !== "contact" || (next.name === "contact" && next.id === VIEW.id)) return;
    await Promise.allSettled([...SAVING]);
    const c = contact(VIEW.id);
    if (!c || [c.first_name, c.last_name, c.email, c.phone, c.company, c.notes, c.source, c.role, c.referred_by].some(Boolean) || D.loans.some(l => l.contact_id === c.id) || D.acts.some(a => a.contact_id === c.id)) return;
    try { await q(sb.from("contacts").delete().eq("user_id", UID).eq("id", c.id)); D.contacts = D.contacts.filter(x => x.id !== c.id); } catch {}
  }
  // Going deeper adds a step the phone's back button can undo; the on-screen back arrows don't add one.
  const open = async (view, isBack) => { await flush(); await tidy(view); VIEW = view;
    try { history[isBack || view.name === "list" ? "replaceState" : "pushState"]({ crm: view }, ""); } catch {}
    draw(); };
  const compPct = () => SETTINGS.crm_comp_pct != null && Number.isFinite(Number(SETTINGS.crm_comp_pct)) ? Number(SETTINGS.crm_comp_pct) : 2.75;

  function stats() {
    const funded = D.loans.filter(l => l.stage === "closed"), active = D.loans.filter(l => ACTIVE.includes(l.stage)), c = compPct() / 100;
    const soon = active.filter(l => l.target_close && l.target_close >= today() && l.target_close <= plusDays(30));
    return { funded, active, soon, fundedVol: sum(funded), pipeVol: sum(active), earned: sum(funded) * c, projected: sum(active) * c };
  }
  // Wren's list: to-dos that are due, and active loans that have gone quiet.
  function followUps() {
    const out = [];
    for (const a of D.acts) if (a.kind === "task" && !a.done_at && a.due_on && a.due_on <= today())
      out.push({ kind: "task", a, c: contact(a.contact_id), text: a.body || "Follow up", sub: a.due_on < today() ? `Overdue since ${nice(a.due_on)}` : "Due today" });
    for (const l of D.loans) {
      if (!ACTIVE.includes(l.stage)) continue;
      const last = [l.updated_at, ...D.acts.filter(a => a.contact_id === l.contact_id).map(a => a.done_at || a.created_at)].sort().pop();
      const openTask = D.acts.some(a => a.contact_id === l.contact_id && a.kind === "task" && !a.done_at);
      if (!openTask && daysSince(last) >= QUIET_DAYS[l.stage])
        out.push({ kind: "quiet", l, c: contact(l.contact_id), text: `Check in: ${label(STAGES, l.stage)} stage`, sub: `No activity for ${daysSince(last)} days` });
    }
    return out;
  }
  // What's coming up with clients: meetings, to-dos and closings from today on.
  function upcoming(days = 45) {
    const t = today(), end = plusDays(days), out = [];
    for (const a of D.acts) {
      if (!a.due_on || a.done_at || a.due_on < t || a.due_on > end || !["meeting", "task"].includes(a.kind)) continue;
      out.push({ date: a.due_on, time: a.due_time || "", icon: a.kind === "meeting" ? "🤝" : "✅", title: `${a.kind === "meeting" ? "Meeting" : "To-do"}: ${name(contact(a.contact_id))}`, sub: a.body, view: { name: "contact", id: a.contact_id } });
    }
    for (const l of D.loans) if (ACTIVE.includes(l.stage) && l.target_close && l.target_close >= t && l.target_close <= end)
      out.push({ date: l.target_close, time: "", icon: "🏠", title: `Closing: ${name(contact(l.contact_id))}`, sub: [label(TYPES, l.loan_type), money(l.amount)].filter(Boolean).join(" · "), view: { name: "loan", id: l.id } });
    return out.sort((a, b) => (a.date + (a.time || "99")).localeCompare(b.date + (b.time || "99")));
  }

  // ---------- form controls: every field formats itself, checks itself and saves itself ----------
  function wrap(text, control) {
    const note = el("div", { className: "crm-note" });
    control._say = (msg, bad, stay) => { note.textContent = msg || ""; note.classList.toggle("bad", !!bad); control.classList.toggle("bad", !!bad);
      clearTimeout(control._t); if (msg && !bad && !stay) control._t = setTimeout(() => { note.textContent = ""; }, 1600); };
    return el("div", { className: "crm-f" }, el("label", { className: "f", textContent: text }), control, note);
  }
  // A typed field saves itself three ways, because one is not enough on a phone: when you leave it, a moment after you
  // stop typing, and (through flush) before any button acts or the screen changes. Phones often keep the keyboard up
  // and the box "focused" when you tap a button, so "when you leave it" alone silently lost what was typed.
  function selfSaving(i, { check, parse, onsave, after }) {
    let dirty = false, owed = false, timer;
    const commit = async (quiet) => {
      clearTimeout(timer);
      if (!dirty) { if (owed && quiet !== true) { owed = false; DIRTY.delete(commit); if (after && i.isConnected) await after(); } return; }
      let v = i.value.trim(); const bad = check ? check(v) : "";
      if (bad) { if (quiet !== true) i._say(bad, true); return; }           // stays unsaved until it's valid
      dirty = false; DIRTY.delete(commit);
      if (parse) { v = parse(v); if (typeof v === "string" && document.activeElement !== i) i.value = v; }
      try { const r = await onsave(v); i._say(r && r.warn ? r.warn : "Saved", false, !!(r && r.warn)); }
      catch (err) { dirty = true; DIRTY.add(commit); i._say("Couldn't save. Check your connection; it will try again.", true); timer = setTimeout(() => commit(true), 4000); return; }
      // Follow-ups that may redraw the screen wait until you've left the box, so typing is never interrupted.
      if (after) { if (quiet === true && document.activeElement === i) { owed = true; DIRTY.add(commit); } else { owed = false; if (i.isConnected) await after(); } }
    };
    i.addEventListener("input", () => { dirty = true; DIRTY.add(commit); i._say(""); clearTimeout(timer); timer = setTimeout(() => commit(true), 800); });
    i.addEventListener("change", () => commit());
    i.addEventListener("blur", async () => { await commit();
      if (parse && !(check && check(i.value.trim()))) { const v = parse(i.value.trim()); if (typeof v === "string") i.value = v; } }); // tidy what's shown (capitals, lowercase email)
    if (i.tagName === "INPUT") i.addEventListener("keydown", (e) => { if (e.key === "Enter") i.blur(); });
    return i;
  }
  const DIRTY = new Set();
  const flush = async () => { await Promise.allSettled([...DIRTY].map(c => c())); await Promise.allSettled([...SAVING]); };
  function field(text, value, onsave, f = F.text, after) {
    const shown = value == null ? "" : f === F.money ? money(value) : f.live ? f.live(String(value)) : String(value);
    const i = el("input", { type: "text", value: shown, ...(f.props || {}), oninput: () => { if (f.live) i.value = f.live(i.value); } });
    const box = wrap(text, i); selfSaving(i, { check: f.check, parse: f.parse, onsave, after }); return box;
  }
  function choice(text, options, value, onsave, after) {
    const s = el("select", { onchange: act(async () => { await onsave(s.value); s._say("Saved"); if (after) await after(); }) }, options.map(([v, t]) => el("option", { value: v, textContent: t })));
    s.value = value ?? ""; return wrap(text, s);
  }
  function dateField(text, value, onsave) {
    const i = el("input", { type: "date", value: value || "", onchange: act(async () => { await onsave(i.value || null); i._say("Saved"); }) });
    return wrap(text, i);
  }
  const two = (...kids) => el("div", { className: "crm-2" }, kids);
  const rowItem = (title, sub, right, onclick) => el("div", { className: "arch", style: onclick ? "cursor:pointer" : "", onclick },
    el("div", { className: "t" }, el("b", { textContent: title }), el("span", { className: "muted small", textContent: sub })), right);
  const back = (text, to) => el("button", { className: "btn ghost", textContent: "← " + text, style: "padding-left:0", onclick: () => open(to, true) });
  const smallBtn = (text, onclick) => el("button", { className: "btn soft", style: "padding:8px 12px", textContent: text, onclick });

  // ---------- dashboard ----------
  function listView(root) {
    const s = stats(), ups = followUps();
    const tile = (big, text, sub) => el("div", { className: "crm-stat" }, el("b", { textContent: big }), el("span", { textContent: text }), el("small", { className: "muted", textContent: sub }));
    const pct = el("input", { type: "text", id: "crmComp", value: String(compPct()), inputMode: "decimal", style: "width:64px;padding:6px 8px;text-align:right",
      oninput: () => { pct.value = F.pct.live(pct.value); },
      onchange: act(async () => { const n = Number(pct.value); if (pct.value === "" || n < 0 || n > 100) return toast("Enter a percent from 0 to 100.", true); await saveSettings({ crm_comp_pct: n }); draw(); }) });

    const side = el("aside", { className: "crm-side" },
      el("div", { className: "card" }, el("h2", { textContent: "Your numbers" }),
        el("div", { className: "crm-stats" },
          tile(short(s.fundedVol), "Funded volume", s.funded.length ? `${plural(s.funded.length, "loan")} funded` : "counts loans in the Funded stage"),
          tile(short(s.pipeVol), "In the pipeline", plural(s.active.length, "active loan")),
          tile(short(s.earned), "Est. revenue earned", "on funded loans"),
          tile(short(s.projected), "Est. revenue coming", "if the pipeline funds"),
          tile(String(s.soon.length), "Closing in 30 days", short(sum(s.soon))),
          tile(String(D.contacts.length), "Contacts", plural(D.contacts.filter(c => c.kind === "realtor" || c.kind === "partner").length, "referral partner"))),
        el("div", { className: "muted small", style: "display:flex;align-items:center;gap:8px;margin-top:12px" }, "Revenue estimate:", pct, "% of each loan")),
      el("div", { className: "card" }, el("h2", { textContent: "Today" }),
        el("p", { className: "muted small", style: "margin:2px 0 6px", textContent: "Follow-ups that are due and loans that have gone quiet." }),
        ups.length ? ups.map(u => rowItem(`${name(u.c)}: ${u.text}`, u.sub,
          u.kind === "task" ? smallBtn("Done", act(async (e) => { e.stopPropagation(); await save("activities", u.a.id, { done_at: new Date().toISOString() }); await reload(); })) : null,
          () => open(u.kind === "task" ? { name: "contact", id: u.a.contact_id } : { name: "loan", id: u.l.id })))
          : el("p", { className: "muted", style: "margin:8px 0 0", textContent: "You're caught up." })));

    const board = el("div", { className: "crm-board", id: "crmBoard" }, STAGES.map(([stage, title]) => {
      const loans = D.loans.filter(l => l.stage === stage);
      const col = el("div", { className: "crm-col" + (ACTIVE.includes(stage) ? "" : " done"), "data-stage": stage,
        ondragover: (e) => { e.preventDefault(); col.classList.add("over"); }, ondragleave: () => col.classList.remove("over"),
        ondrop: act(async (e) => { e.preventDefault(); col.classList.remove("over"); const id = e.dataTransfer.getData("text/plain"), l = D.loans.find(x => x.id === id);
          if (l && l.stage !== stage) { await save("loans", id, stagePatch(l, stage)); await reload(); toast(`Moved to ${title}.`); } }) },
        el("div", { className: "crm-colhead" }, el("b", { textContent: title }), el("span", { className: "muted small", textContent: `${loans.length} · ${short(sum(loans))}` })),
        loans.map(l => { const docs = docsFor(l), got = docs.length - missing(l).length;
          return el("div", { className: "crm-deal", draggable: true, ondragstart: (e) => e.dataTransfer.setData("text/plain", l.id), onclick: () => open({ name: "loan", id: l.id }) },
            el("b", { textContent: name(contact(l.contact_id)) }),
            el("span", { className: "muted small", textContent: `${label(PURPOSES, l.purpose)} · ${label(TYPES, l.loan_type)}` }),
            el("span", { className: "small", style: "font-weight:700", textContent: money(l.amount) || "No amount yet" }),
            el("span", { className: "muted small", textContent: [`${got}/${docs.length} docs`, l.target_close && "closes " + nice(l.target_close)].filter(Boolean).join(" · ") })); }),
        loans.length ? null : el("div", { className: "muted small", style: "padding:8px 4px", textContent: "None" }));
      return col;
    }));

    // Contacts: filter by type, sort, and (when showing everyone) group by type.
    const list = el("div"), chipRow = el("div", { className: "chips", style: "margin-top:10px" });
    const count = (k) => D.contacts.filter(c => !k || c.kind === k).length;
    const lastTouch = (c) => [c.updated_at || c.created_at || "", ...D.acts.filter(a => a.contact_id === c.id).map(a => a.created_at), ...D.loans.filter(l => l.contact_id === c.id).map(l => l.updated_at)].sort().pop();
    const SORTS = { name: (x, y) => (x.last_name + " " + x.first_name).localeCompare(y.last_name + " " + y.first_name), newest: (x, y) => (y.created_at || "").localeCompare(x.created_at || ""), recent: (x, y) => lastTouch(y).localeCompare(lastTouch(x)) };
    const reach = (c) => (c.phone && F.phone.live(c.phone)) || c.email;
    const row = (c) => { const ui = KIND_UI[c.kind] || KIND_UI.other;
      return rowItem(name(c), (ui.loans ? [loanLine(c), reach(c)] : ui.refers ? [c.company, c.role, refLine(c)] : [c.company, reach(c)]).filter(Boolean).join(" · "), null, () => open({ name: "contact", id: c.id })); };
    const drawList = () => {
      const t = SEARCH.trim().toLowerCase();
      const hits = D.contacts.filter(c => (!KIND || c.kind === KIND) && (!t || [name(c), c.email, c.phone, (c.phone || "").replace(/\D/g, ""), c.company].join(" ").toLowerCase().includes(t))).sort(SORTS[SORT]);
      chipRow.replaceChildren(...[["", "Everyone"], ...KINDS.map(([v]) => [v, PLURAL[v]])].filter(([v]) => v !== "other" || count(v) || KIND === v).map(([v, text]) =>
        el("button", { className: "chip crm-stage" + (KIND === v ? " on" : ""), "data-kind": v, textContent: `${text} ${count(v)}`, onclick: () => { KIND = v; drawList(); } })));
      if (!hits.length) return list.replaceChildren(el("p", { className: "muted", style: "margin:10px 0 0", textContent: !D.contacts.length ? "No contacts yet. Add your first one to get started." : t ? "No matches." : `No ${PLURAL[KIND].toLowerCase()} yet.` }));
      list.replaceChildren(...(KIND || t ? hits.map(row) : KINDS.flatMap(([k]) => { const g = hits.filter(c => c.kind === k);
        return g.length ? [el("div", { className: "crm-group", textContent: `${PLURAL[k]} (${g.length})` }), ...g.map(row)] : []; })));
    };
    const sortSel = el("select", { style: "flex:0 0 150px", title: "Sort", onchange: () => { SORT = sortSel.value; drawList(); } }, [["name", "A to Z"], ["newest", "Newest first"], ["recent", "Recently active"]].map(([v, t]) => el("option", { value: v, textContent: t })));
    sortSel.value = SORT;
    const add = el("button", { className: "btn primary", textContent: "Add contact", onclick: act(async () => {
      const id = uuid(); await q(sb.from("contacts").insert({ id, user_id: UID, kind: KIND || "borrower" })); await load(); open({ name: "contact", id }); }) });
    const tops = D.contacts.map(c => [c, refStats(c)]).filter(x => x[1].people).sort((x, y) => (y[1].funded + y[1].active) - (x[1].funded + x[1].active)).slice(0, 5);
    if (tops.length) side.append(el("div", { className: "card", id: "crmTops" }, el("h2", { textContent: "Top referral sources" }),
      tops.map(([c]) => rowItem(name(c), refLine(c), null, () => open({ name: "contact", id: c.id })))));

    root.append(el("div", { style: "display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap" },
        el("div", { style: "flex:1;min-width:220px" }, el("div", { className: "page-title" }, "Pipeline ", el("span", { className: "pill pro", textContent: "Preview" })),
          el("p", { className: "page-sub", style: "margin-bottom:14px", textContent: "Your loans, contacts and follow-ups. Only you can see this while it's in preview." })),
        el("div", { style: "margin-bottom:14px" }, add)),
      el("div", { className: "crm-grid" }, side, el("div", { style: "min-width:0" },
        el("div", { className: "card" }, el("h2", { textContent: "Loans by stage" }),
          el("p", { className: "muted small", style: "margin:2px 0 10px", textContent: "Tap a loan to open it. On a computer, drag a loan to another stage." }), board),
        el("div", { className: "card" }, el("h2", { textContent: `Contacts (${D.contacts.length})` }),
          el("div", { style: "display:flex;gap:8px;margin-top:8px" }, el("input", { type: "text", placeholder: "Search name, email, phone or company", value: SEARCH, oninput: (e) => { SEARCH = e.target.value; drawList(); } }), sortSel), chipRow, list))));
    drawList();
  }

  // ---------- contact ----------
  // What each type of contact is asked for. Borrowers and past clients get loans and where they came from;
  // realtors and partners get their company and the clients they've sent. Nobody is asked for what doesn't apply.
  const KIND_UI = { borrower: { loans: true, source: true }, past_client: { loans: true, source: true },
    realtor: { company: "Brokerage", refers: true }, partner: { company: "Company", role: true, refers: true }, other: { company: "Company" } };
  const PLURAL = { borrower: "Borrowers", realtor: "Realtors", partner: "Referral partners", past_client: "Past clients", other: "Other" };
  const ROLES = ["CPA or tax professional", "Financial planner", "Builder", "Insurance agent", "Attorney", "Title or escrow", "Other"];
  const REFERRAL_SOURCES = ["Realtor referral", "Past client referral", "Friend or family", "Builder", "CPA or financial planner"];
  const referred = (c) => D.contacts.filter(x => x.referred_by === c.id);
  const refStats = (c) => { const ids = referred(c).map(x => x.id), loans = D.loans.filter(l => ids.includes(l.contact_id));
    return { people: ids.length, funded: sum(loans.filter(l => l.stage === "closed")), active: sum(loans.filter(l => ACTIVE.includes(l.stage))) }; };
  const refLine = (c) => { const r = refStats(c); return r.people ? [plural(r.people, "referral"), r.active ? short(r.active) + " in pipeline" : "", r.funded ? short(r.funded) + " funded" : ""].filter(Boolean).join(" · ") : "No referrals yet"; };
  const loanLine = (c) => { const ls = D.loans.filter(l => l.contact_id === c.id), l = ls.find(x => ACTIVE.includes(x.stage)) || ls[ls.length - 1];
    return l ? [label(STAGES, l.stage), money(l.amount)].filter(Boolean).join(" · ") : "No loan yet"; };

  function contactView(root, c) {
    const ui = KIND_UI[c.kind] || KIND_UI.other;
    const up = (k) => (v) => save("contacts", c.id, { [k]: v }).then(() => { c[k] = v; });
    const loans = D.loans.filter(l => l.contact_id === c.id), acts = D.acts.filter(a => a.contact_id === c.id), sent = referred(c);
    const title = el("div", { className: "page-title", textContent: name(c) === "Unnamed" ? "New contact" : name(c) }), retitle = () => { title.textContent = name(c); };

    // One-tap call, text and email, as soon as there's a number or address.
    const quick = el("div", { className: "crm-quick" });
    const drawQuick = () => { const d = (c.phone || "").replace(/\D/g, ""); quick.replaceChildren(...[
      d.length === 10 && el("a", { className: "btn soft", href: "tel:+1" + d, textContent: "Call" }),
      d.length === 10 && el("a", { className: "btn soft", href: "sms:+1" + d, textContent: "Text" }),
      c.email && el("a", { className: "btn soft", href: "mailto:" + c.email, textContent: "Email" })].filter(Boolean)); };
    drawQuick();
    // Saving a phone or email that another contact already has says so, so you don't keep two of the same person.
    const upCheck = (k) => async (v) => { await up(k)(v); const key = (x) => k === "phone" ? (x || "").replace(/\D/g, "") : (x || "").toLowerCase();
      const twin = v && D.contacts.find(x => x.id !== c.id && key(x[k]) === key(v));
      return twin ? { warn: `Saved. ${name(twin)} has the same ${k === "phone" ? "number" : "email"}.` } : undefined; };

    const types = el("div", { className: "chips crm-types" }, KINDS.map(([v, t]) => el("button", { className: "chip crm-stage" + (c.kind === v ? " on" : ""), textContent: t,
      onclick: act(async () => { if (c.kind === v) return; await Promise.allSettled([...SAVING]); await up("kind")(v); draw(); }) })));

    // Borrowers and past clients: where they came from (pick from the list, or Other to type it), and who sent them.
    let sourceRows = [];
    if (ui.source) {
      const known = SOURCES.includes(c.source);
      const other = el("div", { className: "crm-other", style: known || !c.source ? "display:none" : "" }, field("Describe where they came from", known ? "" : c.source, up("source")));
      const src = el("select", { onchange: act(async () => {
          other.style.display = src.value === "__other" ? "" : "none";
          if (src.value === "__other") { other.querySelector("input").value = ""; other.querySelector("input").focus(); return; }
          await up("source")(src.value); draw(); }) },
        [["", "Choose one"], ...SOURCES.map(x => [x, x]), ["__other", "Other (describe)"]].map(([v, t]) => el("option", { value: v, textContent: t })));
      src.value = known ? c.source : c.source ? "__other" : "";
      sourceRows = [wrap("Where they came from", src), other];
      if (contact(c.referred_by) || REFERRAL_SOURCES.includes(c.source)) {
        const order = ["realtor", "partner", "past_client", "other", "borrower"];
        const people = D.contacts.filter(x => x.id !== c.id && name(x) !== "Unnamed").sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || name(x).localeCompare(name(y)));
        sourceRows.push(choice("Referred by", [["", people.length ? "Choose who sent them" : "No one saved yet"], ...people.map(x => [x.id, `${name(x)} (${label(KINDS, x.kind)})`])],
          contact(c.referred_by) ? c.referred_by : "", (v) => up("referred_by")(v || null), draw));
        if (!people.length) sourceRows.push(el("p", { className: "muted small", style: "margin:0", textContent: "Add your realtors and referral partners as contacts and you can credit them here." }));
      }
    }
    const notes = el("textarea", { value: c.notes, style: "min-height:70px" });

    const box = el("div", { className: "crm-narrow" }, back("Pipeline", { name: "list" }), title, quick,
      el("div", { className: "card" }, el("h2", { textContent: "Details" }),
        el("label", { className: "f", style: "margin-top:10px", textContent: "Type" }), types,
        two(field("First name", c.first_name, up("first_name"), F.name, retitle), field("Last name", c.last_name, up("last_name"), F.name, retitle)),
        two(field("Phone", c.phone, upCheck("phone"), F.phone, drawQuick), field("Email", c.email, upCheck("email"), F.email, drawQuick)),
        ui.role ? two(field(ui.company, c.company, up("company")), choice("What they do", [["", "Choose one"], ...ROLES.map(r => [r, r])], c.role, up("role")))
          : ui.company ? field(ui.company, c.company, up("company")) : null,
        sourceRows, (() => { const box = wrap("Notes", notes); selfSaving(notes, { onsave: up("notes") }); return box; })(),
        el("p", { className: "muted small", style: "margin:12px 0 0", textContent: "Don't store Social Security numbers, dates of birth or account numbers here." })));
    if (ui.loans || loans.length) box.append(el("div", { className: "card", id: "crmLoans" }, el("h2", { textContent: "Loans" }),
      loans.length ? null : el("p", { className: "muted small", style: "margin:2px 0 0", textContent: "No loan yet." }),
      loans.map(l => rowItem(`${label(PURPOSES, l.purpose)} · ${label(TYPES, l.loan_type)}`, [money(l.amount), l.property].filter(Boolean).join(" · ") || "No details yet",
        el("span", { className: "pill" + (l.stage === "closed" ? " ok" : ""), textContent: label(STAGES, l.stage) }), () => open({ name: "loan", id: l.id }))),
      ui.loans ? el("div", { className: "row" }, el("button", { className: "btn soft", textContent: "Start a loan", onclick: act(async () => {
        const id = uuid(); await q(sb.from("loans").insert({ id, user_id: UID, contact_id: c.id })); await load(); open({ name: "loan", id }); }) })) : null));
    if (ui.refers || sent.length) box.append(el("div", { className: "card", id: "crmSent" }, el("h2", { textContent: "Clients they've sent you" }),
      el("p", { className: "muted small", style: "margin:2px 0 6px", textContent: sent.length ? refLine(c) : "None yet. To credit a referral, open the borrower and pick this contact under Referred by." }),
      sent.map(x => rowItem(name(x), loanLine(x), null, () => open({ name: "contact", id: x.id })))));

    const body = el("input", { type: "text", placeholder: "What happened, or what's planned" });
    const kind = el("select", { style: "flex:0 0 120px" }, ACT_KINDS.map(([v, t]) => el("option", { value: v, textContent: t })));
    const due = el("input", { type: "date" }), time = el("input", { type: "time" }), whenLabel = el("span", { className: "muted small", style: "flex:none" });
    const when = el("div", { style: "display:none;gap:8px;margin-top:8px;align-items:center" }, whenLabel, due, time);
    kind.onchange = () => { const k = kind.value, dated = k === "task" || k === "meeting";
      when.style.display = dated ? "flex" : "none"; time.style.display = k === "meeting" ? "" : "none"; whenLabel.textContent = k === "task" ? "Due" : "When"; };
    box.append(el("div", { className: "card" }, el("h2", { textContent: "Activity" }),
      el("p", { className: "muted small", style: "margin:2px 0 0", textContent: "Log a call or note, set a to-do, or schedule a meeting. Dated items show on your Schedule tab." }),
      el("div", { style: "display:flex;gap:8px;margin-top:8px" }, kind, body), when,
      el("div", { className: "row", style: "margin-top:10px" }, el("button", { className: "btn primary", textContent: "Add", onclick: act(async () => {
        const k = kind.value, dated = k === "task" || k === "meeting";
        if (!body.value.trim()) return toast("Write a short note first.", true);
        if (k === "task" && !due.value) return toast("Pick a due date for the to-do.", true);
        await q(sb.from("activities").insert({ id: uuid(), user_id: UID, contact_id: c.id, kind: k, body: body.value.trim(),
          due_on: dated && due.value ? due.value : null, due_time: k === "meeting" && due.value && time.value ? time.value : null }));
        await reload();
      }) })),
      acts.map(a => rowItem(a.body, `${label(ACT_KINDS, a.kind)} · ` + (a.kind === "task" ? (a.done_at ? `done ${nice(a.done_at)}` : `due ${nice(a.due_on)}`)
          : a.kind === "meeting" && a.due_on ? `${a.due_on >= today() ? "scheduled for" : "held"} ${nice(a.due_on)}${a.due_time ? " at " + niceTime(a.due_time) : ""}` : `logged ${nice(a.created_at)}`),
        a.kind === "task" && !a.done_at ? smallBtn("Done", act(async () => { await save("activities", a.id, { done_at: new Date().toISOString() }); await reload(); })) : null))),
      el("div", { style: "text-align:center" }, el("button", { className: "btn danger", textContent: "Delete contact", onclick: act(async () => {
        if (!confirm(`Delete ${name(c)} and their loans and activity? This can't be undone.`)) return;
        await q(sb.from("contacts").delete().eq("user_id", UID).eq("id", c.id)); await load(); open({ name: "list" }); toast("Deleted.");
      }) })));
    root.append(box);
  }

  // ---------- loan ----------
  function loanView(root, l) {
    const c = contact(l.contact_id), a = l.application || {}, docs = docsFor(l), got = l.checklist || {};
    const up = (k) => (v) => save("loans", l.id, { [k]: v }).then(() => { l[k] = v; });
    const upApp = (k) => (v) => { const application = { ...(l.application || {}), [k]: v }; return save("loans", l.id, { application }).then(() => { l.application = application; }); };
    const ltv = () => l.amount && (l.application || {}).est_price ? `Loan-to-value: ${Math.round(l.amount / l.application.est_price * 100)}%` : "";
    const ltvNote = el("p", { className: "muted small", style: "margin:10px 0 0", textContent: ltv() }), reltv = () => { ltvNote.textContent = ltv(); };
    // A price and a down payment fill in the loan amount while it's still empty.
    const autoAmount = async () => { const ap = l.application || {};
      if (l.amount == null && ap.est_price && ap.down_pct != null) { await up("amount")(Math.round(ap.est_price * (1 - ap.down_pct / 100))); draw(); } else reltv(); };
    const count = docs.filter(([id]) => got[id]).length;

    root.append(el("div", { className: "crm-narrow" },
      back(c ? name(c) : "Pipeline", c ? { name: "contact", id: c.id } : { name: "list" }),
      el("div", { className: "page-title", textContent: `${name(c)}: ${label(PURPOSES, l.purpose).toLowerCase()}` }),
      c && contact(c.referred_by) ? el("p", { className: "muted small", style: "margin:-6px 0 12px" }, "Referred by ",
        el("a", { href: "#", style: "color:inherit;font-weight:600", textContent: name(contact(c.referred_by)), onclick: (e) => { e.preventDefault(); open({ name: "contact", id: c.referred_by }); } })) : null,
      el("div", { className: "card" }, el("h2", { textContent: "Stage" }),
        el("div", { className: "chips" }, STAGES.map(([v, t]) => el("button", { className: "chip crm-stage" + (l.stage === v ? " on" : ""), textContent: t,
          onclick: act(async () => { if (l.stage === v) return; const patch = stagePatch(l, v); await save("loans", l.id, patch); Object.assign(l, patch); draw(); toast(`Moved to ${t}.`); }) }))),
        l.stage === "closed" ? dateField("Funded on", l.closed_on, up("closed_on")) : null,
        el("p", { className: "muted small", style: "margin:12px 0 0" }, el("b", { textContent: "Next: " }), NEXT_STEP[l.stage])),
      el("div", { className: "card" }, el("h2", { textContent: "Loan" }),
        two(choice("Purpose", PURPOSES, l.purpose, up("purpose"), draw), choice("Loan type", TYPES, l.loan_type, up("loan_type"), draw)),
        two(field("Price or value", a.est_price, upApp("est_price"), F.money, autoAmount), field("Down payment %", a.down_pct, upApp("down_pct"), F.pct, autoAmount)),
        two(field("Loan amount", l.amount, up("amount"), F.money, reltv), dateField("Target closing date", l.target_close, up("target_close"))),
        field("Property", l.property, up("property")), ltvNote),
      el("div", { className: "card" }, el("h2", { textContent: "Application" }),
        el("p", { className: "muted small", style: "margin:2px 0 0", textContent: "The first-call questions. Your answers shape the document checklist below." }),
        [0, 2, 4].map(i => two(...APP_FIELDS.slice(i, i + 2).map(([k, t, o]) => choice(t, o, a[k], upApp(k), draw)))),
        field("Co-borrower (name only)", a.co_borrower, upApp("co_borrower"), F.name)),
      el("div", { className: "card" }, el("h2", { textContent: "Documents" }),
        el("div", { className: "crm-bar" }, el("i", { style: `width:${docs.length ? count / docs.length * 100 : 0}%` })),
        el("p", { className: "muted small", style: "margin:6px 0 8px", textContent: `${count} of ${docs.length} received. Typical for this kind of loan; the lender's conditions are what count.` }),
        docs.map(([id, text]) => el("label", { className: "check", style: "display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--line)" },
          el("input", { type: "checkbox", checked: !!got[id], onchange: act(async (e) => { const checklist = { ...(l.checklist || {}), [id]: e.target.checked }; await save("loans", l.id, { checklist }); l.checklist = checklist; draw(); }) }),
          el("span", { textContent: text })))),
      el("div", { style: "text-align:center" }, el("button", { className: "btn danger", textContent: "Delete loan", onclick: act(async () => {
        if (!confirm("Delete this loan? This can't be undone.")) return;
        await q(sb.from("loans").delete().eq("user_id", UID).eq("id", l.id)); await load(); open(c ? { name: "contact", id: c.id } : { name: "list" }); toast("Deleted.");
      }) }))));
  }

  // Redraws keep your place: the page only jumps to the top when you open a different screen.
  function draw() {
    const root = $("#tab-pipeline"), y = window.scrollY, bx = ($("#crmBoard") || {}).scrollLeft || 0;
    const c = VIEW.name === "contact" && contact(VIEW.id), l = VIEW.name === "loan" && D.loans.find(x => x.id === VIEW.id);
    if (!c && !l) VIEW = { name: "list" };
    const key = VIEW.name + ":" + (VIEW.id || "");
    root.style.minHeight = root.offsetHeight + "px"; root.replaceChildren();
    if (c) contactView(root, c); else if (l) loanView(root, l); else listView(root);
    if (key === LAST) { window.scrollTo(0, y); if ($("#crmBoard")) $("#crmBoard").scrollLeft = bx; } else window.scrollTo(0, 0);
    root.style.minHeight = ""; LAST = key;
  }

  // ---------- Schedule tab: client meetings, to-dos and closings ----------
  async function schedule(box) {
    if (!box) return;
    try { await load(); } catch { return; }
    const items = upcoming();
    box.replaceChildren(el("div", { className: "sec-head" }, el("h3", { textContent: "Client meetings and dates" })),
      el("div", { className: "card" }, items.length ? items.map(u => el("div", { className: "arch", style: "cursor:pointer", onclick: () => { VIEW = u.view; go("pipeline"); } },
        el("div", { className: "crm-date" }, el("b", { textContent: day(u.date).getDate() }), el("span", { textContent: day(u.date).toLocaleDateString(undefined, { month: "short" }) })),
        el("div", { className: "t" }, el("b", { textContent: `${u.icon} ${u.title}` }),
          el("span", { className: "muted small", textContent: [u.date === today() ? "Today" : day(u.date).toLocaleDateString(undefined, { weekday: "long" }), niceTime(u.time), u.sub].filter(Boolean).join(" · ") }))))
        : el("p", { className: "muted", style: "margin:0", textContent: "No meetings, to-dos or closings in the next 45 days. Schedule one from a contact in Pipeline." })));
  }

  // ---------- Hazel: chat helper for the Pipeline ----------
  const hazelOn = () => isPro() || HAZEL_ON;
  const HELLO = "Hi, I'm Hazel, your Application Assistant.";
  const TOUR = "Hi, I'm Hazel. I keep your loans moving. Here's how this page works:\n\n1. Tap Add contact for a borrower, realtor or referral partner.\n2. Open them and tap Start a loan. Fill in what you know and I'll build the document checklist from your answers.\n3. Move the loan from stage to stage as it progresses: drag it on a computer, or use the stage buttons inside the loan.\n4. Log calls, set to-dos and schedule meetings from the contact. They show up under Today and on your Schedule tab.\n\nYour numbers on the left update as loans move. Ask me anything below, or tap a suggestion.";
  function hazelAnswer(text) {
    const t = text.toLowerCase(), s = stats();
    const who = D.contacts.find(c => name(c) !== "Unnamed" && name(c).toLowerCase().split(/\s+/).some(w => w.replace(/[^a-z]/g, "").length > 2 && new RegExp("\\b" + w.replace(/[^a-z]/g, "") + "\\b").test(t)));
    if (who) {
      const loans = D.loans.filter(l => l.contact_id === who.id), last = D.acts.find(a => a.contact_id === who.id);
      if (referred(who).length || (KIND_UI[who.kind] || {}).refers) return `${name(who)} is a ${label(KINDS, who.kind).toLowerCase()}${who.company ? " at " + who.company : ""}. ${refLine(who)}.` +
        (referred(who).length ? "\n• " + referred(who).map(x => `${name(x)}: ${loanLine(x)}`).join("\n• ") : " To credit them, open a borrower and pick them under Referred by.");
      if (!loans.length) return `${name(who)} is saved as a ${label(KINDS, who.kind).toLowerCase()} with no loan yet. Open them and tap Start a loan when they're ready.`;
      return loans.map(l => { const m = missing(l);
        return `${name(who)}: ${label(PURPOSES, l.purpose)} ${label(TYPES, l.loan_type)} loan${l.amount ? " for " + money(l.amount) : ""}, in ${label(STAGES, l.stage)}.\n` +
          (m.length ? `Still needed (${m.length}):\n• ${m.join("\n• ")}` : "Every document on the checklist is in.") + `\nNext: ${NEXT_STEP[l.stage]}`; }).join("\n\n") +
        (last ? `\n\nLast activity: ${label(ACT_KINDS, last.kind).toLowerCase()} on ${nice(last.created_at)}.` : "\n\nNo activity logged yet.");
    }
    if (/\b(how|help|use|start|tour|walk|guide|begin)/.test(t) && !/number|doing/.test(t)) return TOUR;
    if (/referr|realtor|partner|agent/.test(t)) { const tops = D.contacts.map(c => [c, refStats(c)]).filter(x => x[1].people).sort((x, y) => (y[1].funded + y[1].active) - (x[1].funded + x[1].active));
      return tops.length ? "Your referral sources, by volume:\n• " + tops.map(([c]) => `${name(c)} (${label(KINDS, c.kind)}): ${refLine(c)}`).join("\n• ") : "No referrals are credited yet. Open a borrower, set where they came from, and pick who sent them under Referred by."; }
    if (/attention|follow|today|due|priorit|urgent|who should|next/.test(t)) { const u = followUps();
      return u.length ? `${plural(u.length, "thing")} need${u.length === 1 ? "s" : ""} you:\n• ` + u.map(x => `${name(x.c)}: ${x.text} (${x.sub.toLowerCase()})`).join("\n• ") : "You're caught up. No to-dos are due and no active loan has gone quiet."; }
    if (/doc|missing|checklist|paperwork|need from/.test(t)) { const rows = s.active.map(l => [l, missing(l)]).filter(x => x[1].length);
      return rows.length ? "Documents still needed:\n\n" + rows.map(([l, m]) => `${name(contact(l.contact_id))} (${label(STAGES, l.stage)}): ${m.length} missing\n• ${m.join("\n• ")}`).join("\n\n") : s.active.length ? "Every active loan has all its checklist documents." : "There are no active loans yet."; }
    if (/meeting|schedule|calendar|closing|coming up|upcoming/.test(t)) { const u = upcoming();
      return u.length ? "Coming up:\n• " + u.map(x => `${nice(x.date)}${x.time ? " " + niceTime(x.time) : ""}: ${x.title}${x.sub ? " (" + x.sub + ")" : ""}`).join("\n• ") : "Nothing is scheduled in the next 45 days."; }
    if (/number|volume|revenue|summary|pipeline|funded|earn|income|money|stat|doing/.test(t))
      return `Funded: ${money(s.fundedVol) || "$0"} across ${plural(s.funded.length, "loan")}.\nIn the pipeline: ${money(s.pipeVol) || "$0"} across ${s.active.length} active.\nEstimated revenue: ${money(s.earned) || "$0"} earned, ${money(s.projected) || "$0"} coming if the pipeline funds (at ${compPct()}% per loan).\nClosing in the next 30 days: ${s.soon.length}.`;
    return "I can answer from what's in your pipeline. Try: \"what needs my attention?\", \"what documents are missing?\", \"what's coming up?\", \"how are my numbers?\", or type a client's name.";
  }
  function mountHazel() {
    const log = el("div", { className: "hz-log" }), input = el("input", { type: "text", placeholder: "Ask Hazel about your pipeline" });
    const say = (text, me) => { log.append(el("div", { className: "hz-msg" + (me ? " me" : ""), textContent: text })); log.scrollTop = log.scrollHeight; };
    const ask = async (text) => { text = text.trim(); if (!text) return; input.value = ""; say(text, true);
      try { if (!LOADED) await load(); say(hazelAnswer(text)); } catch { say("I couldn't read your pipeline just now. Try again in a moment."); } };
    const chips = el("div", { className: "hz-chips" }, ["How do I use this?", "What needs my attention?", "What documents are missing?", "How are my numbers?"].map(t => el("button", { textContent: t, onclick: () => ask(t) })));
    const form = el("form", { className: "hz-form", onsubmit: (e) => { e.preventDefault(); ask(input.value); } }, input, el("button", { className: "btn primary", style: "padding:9px 14px", textContent: "Send" }));
    const lock = el("div", { className: "hz-lock" }, el("p", { className: "small", style: "margin:0 0 10px", textContent: "Hazel answers questions about your loans, tracks missing documents and tells you what to do next." }),
      el("button", { className: "btn pro block", textContent: "Upgrade to Pro to use Hazel", onclick: () => upgrade() }));
    const panel = el("div", { className: "hz-panel", style: "display:none" },
      el("div", { className: "hz-head" }, el("div", { className: "hz-face", textContent: "H" }), el("div", { style: "flex:1" }, el("b", { textContent: "Hazel" }), el("div", { className: "small", style: "opacity:.8", textContent: "Application Assistant" })),
        el("button", { className: "hz-x", textContent: "×", title: "Close", onclick: () => show(false) })), log, chips, form, lock);
    const show = (on) => { const ok = hazelOn(); chips.style.display = form.style.display = ok ? "" : "none"; lock.style.display = ok ? "none" : "";
      panel.style.display = on ? "" : "none"; if (on && !log.children.length) say(ok ? TOUR : HELLO); };
    const fab = el("button", { className: "hz-fab", title: "Chat with Hazel", onclick: () => show(panel.style.display === "none") }, el("span", { textContent: "H" }), "Ask Hazel");
    document.body.append(el("div", { id: "hazel" }, panel, fab));
    // The first time you open Pipeline, Hazel opens on her own with the walkthrough.
    return { greet: () => { let seen = true; try { seen = localStorage.getItem("ll_hazel_seen") === UID; localStorage.setItem("ll_hazel_seen", UID); } catch {} if (!seen) show(true); } };
  }

  // ---------- mount ----------
  document.head.append(el("style", { textContent: `
    #tab-pipeline .crm-grid{display:grid;grid-template-columns:300px minmax(0,1fr);gap:16px;align-items:start}
    #tab-pipeline .crm-narrow{max-width:680px;margin:0 auto}
    @media (max-width:900px){#tab-pipeline .crm-grid{grid-template-columns:1fr}}
    #tab-pipeline .arch .t b{white-space:normal}
    .crm-quick{display:flex;gap:8px;margin:0 0 12px}.crm-quick:empty{display:none}.crm-quick a{text-decoration:none;padding:9px 18px}
    .crm-group{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin:16px 0 2px}
    .crm-2{display:grid;grid-template-columns:1fr 1fr;gap:10px}.crm-2>div{min-width:0}
    .crm-f label.f{margin:14px 0 6px}.crm-note{font-size:12px;min-height:16px;color:var(--muted);margin-top:3px}.crm-note.bad{color:var(--danger)}
    #tab-pipeline input.bad,#tab-pipeline select.bad{border-color:var(--danger)}
    #tab-pipeline input[type=date],#tab-pipeline input[type=time]{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:12px;background:var(--bg)}
    #tab-pipeline .check input{width:20px;height:20px;flex:none;margin-top:1px}
    .crm-stats{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px}
    .crm-stat{background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:1px;min-width:0}
    .crm-stat b{font-size:22px;letter-spacing:-.4px}.crm-stat span{font-size:13px;font-weight:600}.crm-stat small{font-size:12px}
    .crm-board{display:flex;gap:10px;overflow-x:auto;padding-bottom:6px}
    .crm-col{flex:0 0 190px;background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:8px;min-height:120px}
    .crm-col.done{opacity:.8}.crm-col.over{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
    .crm-colhead{display:flex;flex-direction:column;padding:2px 4px 8px}.crm-colhead b{font-size:14px}
    .crm-deal{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px;margin-bottom:8px;display:flex;flex-direction:column;gap:2px;cursor:pointer;box-shadow:var(--shadow)}
    .crm-deal b{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .crm-stage{padding:7px 12px;cursor:pointer}.crm-stage.on{background:var(--brand);color:#fff;border-color:transparent}
    .crm-bar{height:8px;border-radius:99px;background:var(--bg);border:1px solid var(--line);overflow:hidden;margin-top:8px}.crm-bar i{display:block;height:100%;background:var(--accent)}
    .crm-date{width:46px;height:50px;border-radius:12px;background:var(--bg);border:1px solid var(--line);display:flex;flex-direction:column;align-items:center;justify-content:center;flex:none;line-height:1.1}
    .crm-date b{font-size:17px}.crm-date span{font-size:11px;color:var(--muted);text-transform:uppercase}
    body:not([data-tab="pipeline"]) #hazel{display:none}
    #hazel{position:fixed;right:16px;bottom:calc(92px + env(safe-area-inset-bottom));z-index:7;display:flex;flex-direction:column;align-items:flex-end;gap:10px}
    .hz-fab{display:flex;align-items:center;gap:8px;border:0;border-radius:99px;background:var(--brand);color:#fff;font-weight:700;padding:8px 16px 8px 8px;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25)}
    .hz-fab span,.hz-face{width:32px;height:32px;border-radius:50%;background:var(--accent);color:var(--accent-ink);display:grid;place-items:center;font-weight:800;flex:none}
    .hz-panel{width:min(360px,calc(100vw - 32px));max-height:min(520px,calc(100vh - 190px));background:var(--card);border:1px solid var(--line);border-radius:18px;box-shadow:0 12px 40px rgba(0,0,0,.28);display:flex;flex-direction:column;overflow:hidden}
    .hz-head{display:flex;align-items:center;gap:10px;padding:12px 14px;background:var(--brand);color:#fff}.hz-x{background:none;border:0;color:#fff;font-size:24px;cursor:pointer;line-height:1}
    .hz-log{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;min-height:120px}
    .hz-msg{background:var(--bg);border:1px solid var(--line);border-radius:14px 14px 14px 4px;padding:9px 12px;font-size:14px;white-space:pre-wrap;max-width:92%;align-self:flex-start}
    .hz-msg.me{background:var(--accent-soft);border-color:transparent;border-radius:14px 14px 4px 14px;align-self:flex-end}
    .hz-chips{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 8px}.hz-chips button{border:1px solid var(--line);background:var(--bg);border-radius:99px;padding:5px 10px;font-size:12px;font-weight:600;cursor:pointer}
    .hz-form{display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--line)}.hz-lock{padding:12px;border-top:1px solid var(--line)}` }));
  document.querySelector("main").append(el("section", { id: "tab-pipeline", className: "tab hidden" }));
  const btn = el("button", { "data-tab": "pipeline", onclick: () => { VIEW = { name: "list" }; go("pipeline"); } }); // the tab always opens the board
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="9.5" y="4" width="5" height="11" rx="1.5"/><rect x="16" y="4" width="5" height="7" rx="1.5"/></svg>Pipeline';
  $("#tabs").insertBefore(btn, $('#tabs button[data-tab="settings"]'));
  const hazel = mountHazel();
  window.addEventListener("popstate", async (e) => { if (CURRENT !== "pipeline" || !LOADED) return; const view = (e.state && e.state.crm) || { name: "list" }; await flush(); await tidy(view); VIEW = view; draw(); });
  for (const ev of ["pagehide", "visibilitychange"]) window.addEventListener(ev, () => { if (document.visibilityState !== "visible" || ev === "pagehide") flush(); });
  window.EXTRA_TABS = { ...(window.EXTRA_TABS || {}), pipeline: async () => {
    const root = $("#tab-pipeline");
    if (VIEW.name === "list") try { history.replaceState({ crm: VIEW }, ""); } catch {} // a reload can leave an old step behind; start clean
    if (!LOADED) root.replaceChildren(el("div", { className: "empty", textContent: "Loading your pipeline…" }));
    // Coming back to the app mid-typing (say, after a call) must not wipe what you were writing.
    const at = document.activeElement, draft = root.querySelector("input[placeholder^='What happened']");
    if (LOADED && VIEW.name + ":" + (VIEW.id || "") === LAST && ((root.contains(at) && /INPUT|TEXTAREA/.test(at.tagName)) || (draft && draft.value))) return;
    try { await load(); draw(); hazel.greet(); }
    catch (e) { if (!root.querySelector(".card")) root.replaceChildren(el("div", { className: "empty" }, el("div", { style: "font-weight:700;color:var(--text)", textContent: "Couldn't load your pipeline" }),
      el("div", { style: "margin:6px 0 14px", textContent: "Check your connection and try again." }), el("button", { className: "btn soft", textContent: "Try again", onclick: () => window.EXTRA_TABS.pipeline() })));
      else toast("Couldn't refresh your pipeline: " + e.message, true); } } };
  // What the Team tab (team.js) builds on: the same data, formats and self-saving fields as Pipeline.
  const kit = { STAGES, ACTIVE, KINDS, PURPOSES, TYPES, F, uuid, label, name, money, short, today, plusDays, daysSince, nice, niceTime, sum, plural,
    wrap, field, choice, dateField, selfSaving, flush, two, rowItem, smallBtn, act, save, contact, referred, refLine, loanLine,
    data: () => D, loaded: () => LOADED, load, show: (view) => { VIEW = view; go("pipeline"); } };
  window.CRM = { kit, docsFor, followUps, upcoming, stats, schedule, hazelAnswer, reset: () => { LOADED = false; D = { contacts: [], loans: [], acts: [] }; VIEW = { name: "list" }; LAST = ""; } };
})();
