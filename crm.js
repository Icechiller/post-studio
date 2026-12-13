// LendLoom CRM (preview). Loaded only for accounts with profiles.crm_enabled; the database enforces the
// same rule, so nobody else can read or write this data even if they load this file.
// Uses the page's helpers: sb, UID, q, el, $, toast, go.
(() => {
  const STAGES = [["lead", "Lead"], ["application", "Application"], ["processing", "Processing"], ["underwriting", "Underwriting"],
    ["approved", "Approved"], ["clear_to_close", "Clear to close"], ["closed", "Closed"], ["lost", "Lost"]];
  const ACTIVE = ["lead", "application", "processing", "underwriting", "approved", "clear_to_close"];
  const QUIET_DAYS = { lead: 2, application: 3, processing: 5, underwriting: 5, approved: 5, clear_to_close: 2 }; // Wren's nudge rules
  const KINDS = [["borrower", "Borrower"], ["realtor", "Realtor"], ["partner", "Referral partner"], ["past_client", "Past client"], ["other", "Other"]];
  const PURPOSES = [["purchase", "Purchase"], ["refinance", "Refinance"], ["cash_out", "Cash-out refinance"]];
  const TYPES = [["conventional", "Conventional"], ["fha", "FHA"], ["va", "VA"], ["usda", "USDA"], ["jumbo", "Jumbo"], ["non_qm", "Non-QM"], ["dscr", "DSCR"]];
  const APP_FIELDS = [
    ["employment", "Employment", [["", "Not asked yet"], ["w2", "W-2 employee"], ["self_employed", "Self-employed"], ["retired", "Retired / fixed income"], ["other", "Other"]]],
    ["occupancy", "Occupancy", [["", "Not asked yet"], ["primary", "Primary residence"], ["second_home", "Second home"], ["investment", "Investment property"]]],
    ["property_type", "Property type", [["", "Not asked yet"], ["single_family", "Single family"], ["condo", "Condo"], ["multi_unit", "2-4 units"], ["manufactured", "Manufactured"]]],
    ["credit_range", "Credit range (self-reported)", [["", "Not asked yet"], ["740+", "740+"], ["700-739", "700-739"], ["660-699", "660-699"], ["620-659", "620-659"], ["under-620", "Below 620"]]],
    ["first_time", "First-time buyer", [["", "Not asked yet"], ["yes", "Yes"], ["no", "No"]]],
    ["gift_funds", "Using gift funds", [["", "Not asked yet"], ["yes", "Yes"], ["no", "No"]]],
  ];
  const uuid = () => crypto.randomUUID ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
  const label = (list, v) => (list.find(x => x[0] === v) || [v, v])[1];
  const name = (c) => `${c.first_name} ${c.last_name}`.trim() || c.company || c.email || "Unnamed";
  const money = (n) => n == null || n === "" ? "" : "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local
  const daysSince = (iso) => Math.floor((Date.now() - new Date(iso)) / 864e5);
  const nice = (d) => new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  // Hazel's checklist: the documents this kind of loan typically needs. Rule-based for now.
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

  // ---------- data ----------
  let D = { contacts: [], loans: [], acts: [] }, VIEW = { name: "list" }, FILTER = "", SEARCH = "";
  async function load() {
    const [contacts, loans, acts] = await Promise.all([
      q(sb.from("contacts").select("*").eq("user_id", UID).order("last_name")),
      q(sb.from("loans").select("*").eq("user_id", UID).order("created_at")),
      q(sb.from("activities").select("*").eq("user_id", UID).order("created_at", { ascending: false }))]);
    D = { contacts, loans, acts };
  }
  const contact = (id) => D.contacts.find(c => c.id === id);
  const save = async (table, id, patch) => {
    await q(sb.from(table).update({ ...patch, ...(table === "activities" ? {} : { updated_at: new Date().toISOString() }) }).eq("user_id", UID).eq("id", id));
  };
  const act = (fn) => async (e) => { try { await fn(e); } catch (err) { toast("Couldn't save: " + err.message, true); } };
  const reload = async () => { await load(); draw(); };

  // Wren's list: tasks that are due, and active loans that have gone quiet.
  function followUps() {
    const out = [];
    for (const a of D.acts) if (a.kind === "task" && !a.done_at && a.due_on && a.due_on <= today())
      out.push({ kind: "task", a, c: contact(a.contact_id), text: a.body || "Follow up", sub: a.due_on < today() ? `Overdue since ${nice(a.due_on)}` : "Due today" });
    for (const l of D.loans) {
      if (!ACTIVE.includes(l.stage)) continue;
      const last = [l.updated_at, ...D.acts.filter(a => a.contact_id === l.contact_id).map(a => a.done_at || a.created_at)].sort().pop();
      const open = D.acts.some(a => a.contact_id === l.contact_id && a.kind === "task" && !a.done_at);
      if (!open && daysSince(last) >= QUIET_DAYS[l.stage])
        out.push({ kind: "quiet", l, c: contact(l.contact_id), text: `Check in: ${label(STAGES, l.stage)} stage`, sub: `No activity for ${daysSince(last)} days` });
    }
    return out;
  }

  // ---------- small UI helpers ----------
  const field = (text, input) => el("div", {}, el("label", { className: "f", textContent: text }), input);
  const input = (value, onsave, props = {}) => el("input", { type: "text", value: value ?? "", onchange: act(async (e) => { await onsave(e.target.value.trim()); toast("Saved."); }), ...props });
  const select = (options, value, onsave) => {
    const s = el("select", { onchange: act(async () => { await onsave(s.value); toast("Saved."); await reload(); }) }, options.map(([v, t]) => el("option", { value: v, textContent: t })));
    s.value = value ?? ""; return s;
  };
  const rowItem = (title, sub, right, onclick) => el("div", { className: "arch", style: onclick ? "cursor:pointer" : "", onclick },
    el("div", { className: "t" }, el("b", { textContent: title }), el("span", { className: "muted small", textContent: sub })), right);
  const back = (text, to) => el("button", { className: "btn ghost", textContent: "← " + text, style: "padding-left:0", onclick: () => { VIEW = to; draw(); } });

  // ---------- views ----------
  function listView(root) {
    const ups = followUps(), active = D.loans.filter(l => ACTIVE.includes(l.stage));
    root.append(el("div", { className: "page-title" }, "Clients ", el("span", { className: "pill pro", textContent: "Preview" })),
      el("p", { className: "page-sub", textContent: "Your contacts, loans and follow-ups. Only you can see this while it's in preview." }));

    root.append(el("div", { className: "card" }, el("h2", { textContent: "Today" }),
      el("p", { className: "muted small", style: "margin:2px 0 6px", textContent: "Wren's list: follow-ups that are due and loans that have gone quiet." }),
      ups.length ? ups.map(u => rowItem(`${u.c ? name(u.c) : "?"}: ${u.text}`, u.sub,
        u.kind === "task" ? el("button", { className: "btn soft", style: "padding:8px 12px", textContent: "Done", onclick: act(async (e) => { e.stopPropagation(); await save("activities", u.a.id, { done_at: new Date().toISOString() }); await reload(); }) }) : null,
        () => { VIEW = u.kind === "task" ? { name: "contact", id: u.a.contact_id } : { name: "loan", id: u.l.id }; draw(); }))
        : el("p", { className: "muted", style: "margin:8px 0 0", textContent: "You're caught up." })));

    const chips = el("div", { className: "chips" }, [["", `All active (${active.length})`], ...STAGES.map(([v, t]) => [v, `${t} (${D.loans.filter(l => l.stage === v).length})`])]
      .map(([v, t]) => el("button", { className: "chip", style: `padding:6px 12px;cursor:pointer;${FILTER === v ? "background:var(--brand);color:#fff;border-color:transparent" : ""}`, textContent: t, onclick: () => { FILTER = v; draw(); } })));
    const shown = D.loans.filter(l => FILTER ? l.stage === FILTER : ACTIVE.includes(l.stage));
    root.append(el("div", { className: "card" }, el("h2", { textContent: "Pipeline" }), chips,
      el("p", { className: "muted small", style: "margin:10px 0 0", textContent: shown.length ? `${shown.length} loan${shown.length === 1 ? "" : "s"} · ${money(shown.reduce((t, l) => t + Number(l.amount || 0), 0)) || "$0"}` : "No loans here yet. Open a contact and tap Start a loan." }),
      shown.map(l => { const c = contact(l.contact_id); return rowItem(c ? name(c) : "?", [label(PURPOSES, l.purpose), label(TYPES, l.loan_type), money(l.amount), l.target_close && "closing " + nice(l.target_close)].filter(Boolean).join(" · "),
        el("span", { className: "pill" + (l.stage === "closed" ? " ok" : ""), textContent: label(STAGES, l.stage) }), () => { VIEW = { name: "loan", id: l.id }; draw(); }); })));

    const search = el("input", { type: "text", placeholder: "Search name, email, phone or company", value: SEARCH, oninput: (e) => { SEARCH = e.target.value; drawList(); } });
    const list = el("div");
    const drawList = () => {
      const s = SEARCH.trim().toLowerCase();
      const hits = D.contacts.filter(c => !s || [name(c), c.email, c.phone, c.company].join(" ").toLowerCase().includes(s));
      list.replaceChildren(...(hits.length ? hits.map(c => rowItem(name(c), [label(KINDS, c.kind), c.company, c.phone || c.email].filter(Boolean).join(" · "),
        el("span", { className: "muted small", textContent: `${D.loans.filter(l => l.contact_id === c.id).length || ""}` }), () => { VIEW = { name: "contact", id: c.id }; draw(); }))
        : [el("p", { className: "muted", style: "margin:10px 0 0", textContent: D.contacts.length ? "No matches." : "No contacts yet." })]));
    };
    root.append(el("div", { className: "card" }, el("h2", { textContent: `Contacts (${D.contacts.length})` }), search, list,
      el("div", { className: "row" }, el("button", { className: "btn primary", textContent: "Add contact", onclick: act(async () => {
        const id = uuid();
        await q(sb.from("contacts").insert({ id, user_id: UID }));
        await load(); VIEW = { name: "contact", id, fresh: true }; draw();
      }) }))));
    drawList();
  }

  function contactView(root, c) {
    const up = (k) => (v) => save("contacts", c.id, { [k]: v }).then(() => { c[k] = v; });
    const loans = D.loans.filter(l => l.contact_id === c.id), acts = D.acts.filter(a => a.contact_id === c.id);
    root.append(back("Clients", { name: "list" }), el("div", { className: "page-title", textContent: VIEW.fresh ? "New contact" : name(c) }));
    root.append(el("div", { className: "card" },
      el("div", { className: "crm-2" }, field("First name", input(c.first_name, up("first_name"))), field("Last name", input(c.last_name, up("last_name")))),
      el("div", { className: "crm-2" }, field("Phone", input(c.phone, up("phone"), { inputMode: "tel" })), field("Email", input(c.email, up("email"), { inputMode: "email", autocapitalize: "off" }))),
      el("div", { className: "crm-2" }, field("Type", select(KINDS, c.kind, up("kind"))), field("Company", input(c.company, up("company")))),
      field("Where they came from", input(c.source, up("source"), { placeholder: "Referral from..., open house, Instagram" })),
      field("Notes", el("textarea", { value: c.notes, style: "min-height:70px", onchange: act(async (e) => { await up("notes")(e.target.value); toast("Saved."); }) })),
      el("p", { className: "muted small", style: "margin:12px 0 0", textContent: "Don't store Social Security numbers, dates of birth or account numbers here." })));

    root.append(el("div", { className: "card" }, el("h2", { textContent: "Loans" }),
      loans.map(l => rowItem(`${label(PURPOSES, l.purpose)} · ${label(TYPES, l.loan_type)}`, [money(l.amount), l.property].filter(Boolean).join(" · ") || "No details yet",
        el("span", { className: "pill", textContent: label(STAGES, l.stage) }), () => { VIEW = { name: "loan", id: l.id }; draw(); })),
      el("div", { className: "row" }, el("button", { className: "btn soft", textContent: "Start a loan", onclick: act(async () => {
        const id = uuid();
        await q(sb.from("loans").insert({ id, user_id: UID, contact_id: c.id }));
        await load(); VIEW = { name: "loan", id }; draw();
      }) }))));

    const body = el("input", { type: "text", placeholder: "What happened, or what to do next" });
    const kind = el("select", { style: "flex:0 0 120px" }, [["note", "Note"], ["call", "Call"], ["email", "Email"], ["text", "Text"], ["meeting", "Meeting"], ["task", "To-do"]].map(([v, t]) => el("option", { value: v, textContent: t })));
    const due = el("input", { type: "date", title: "Due date (for to-dos)" });
    root.append(el("div", { className: "card" }, el("h2", { textContent: "Activity" }),
      el("div", { style: "display:flex;gap:8px;margin-top:8px" }, kind, body),
      el("div", { style: "display:flex;gap:8px;margin-top:8px;align-items:center" }, el("span", { className: "muted small", textContent: "To-do due" }), due,
        el("button", { className: "btn primary", style: "margin-left:auto;padding:9px 16px", textContent: "Add", onclick: act(async () => {
          if (!body.value.trim()) return toast("Write a short note first.", true);
          if (kind.value === "task" && !due.value) return toast("Pick a due date for the to-do.", true);
          await q(sb.from("activities").insert({ id: uuid(), user_id: UID, contact_id: c.id, kind: kind.value, body: body.value.trim(), due_on: kind.value === "task" ? due.value : null }));
          await reload();
        }) })),
      acts.map(a => rowItem(a.body, `${a.kind === "task" ? "To-do" : label([["note", "Note"], ["call", "Call"], ["email", "Email"], ["text", "Text"], ["meeting", "Meeting"]], a.kind)} · ${nice(a.created_at)}` + (a.kind === "task" ? (a.done_at ? " · done" : ` · due ${nice(a.due_on)}`) : ""),
        a.kind === "task" && !a.done_at ? el("button", { className: "btn soft", style: "padding:8px 12px", textContent: "Done", onclick: act(async () => { await save("activities", a.id, { done_at: new Date().toISOString() }); await reload(); }) }) : null))));

    root.append(el("div", { style: "text-align:center" }, el("button", { className: "btn danger", textContent: "Delete contact", onclick: act(async () => {
      if (!confirm(`Delete ${name(c)} and their loans and activity? This can't be undone.`)) return;
      await q(sb.from("contacts").delete().eq("user_id", UID).eq("id", c.id));
      await load(); VIEW = { name: "list" }; draw(); toast("Deleted.");
    }) })));
  }

  function loanView(root, l) {
    const c = contact(l.contact_id), a = l.application || {}, docs = docsFor(l), got = l.checklist || {};
    const up = (k) => (v) => save("loans", l.id, { [k]: v }).then(() => { l[k] = v; });
    const upApp = (k) => (v) => { const application = { ...(l.application || {}), [k]: v }; return save("loans", l.id, { application }).then(() => { l.application = application; }); };
    const num = (v) => { const n = Number(String(v).replace(/[$,\s]/g, "")); if (v !== "" && !Number.isFinite(n)) throw new Error("enter a number"); return v === "" ? null : n; };
    root.append(back(c ? name(c) : "Clients", c ? { name: "contact", id: c.id } : { name: "list" }),
      el("div", { className: "page-title", textContent: `${label(PURPOSES, l.purpose)} loan` }));
    root.append(el("div", { className: "card" },
      field("Stage", select(STAGES, l.stage, up("stage"))),
      el("div", { className: "crm-2" }, field("Purpose", select(PURPOSES, l.purpose, up("purpose"))), field("Loan type", select(TYPES, l.loan_type, up("loan_type")))),
      el("div", { className: "crm-2" }, field("Loan amount", input(l.amount == null ? "" : money(l.amount), (v) => up("amount")(num(v)), { inputMode: "decimal", placeholder: "$" })),
        field("Target closing date", el("input", { type: "date", value: l.target_close || "", onchange: act(async (e) => { await up("target_close")(e.target.value || null); toast("Saved."); }) }))),
      field("Property", input(l.property, up("property"), { placeholder: "City and state, or address" }))));

    root.append(el("div", { className: "card" }, el("h2", { textContent: "Application" }),
      el("p", { className: "muted small", style: "margin:2px 0 0", textContent: "The first-call questions. Answers shape the document checklist below." }),
      el("div", { className: "crm-2" }, APP_FIELDS.slice(0, 2).map(([k, t, o]) => field(t, select(o, a[k], upApp(k))))),
      el("div", { className: "crm-2" }, APP_FIELDS.slice(2, 4).map(([k, t, o]) => field(t, select(o, a[k], upApp(k))))),
      el("div", { className: "crm-2" }, APP_FIELDS.slice(4, 6).map(([k, t, o]) => field(t, select(o, a[k], upApp(k))))),
      el("div", { className: "crm-2" }, field("Estimated price / value", input(a.est_price == null ? "" : money(a.est_price), (v) => upApp("est_price")(num(v)), { inputMode: "decimal", placeholder: "$" })),
        field("Down payment %", input(a.down_pct ?? "", (v) => upApp("down_pct")(num(v)), { inputMode: "decimal" }))),
      field("Co-borrower (name only)", input(a.co_borrower, upApp("co_borrower")))));

    const count = docs.filter(([id]) => got[id]).length;
    root.append(el("div", { className: "card" }, el("h2", { textContent: "Documents" }),
      el("p", { className: "muted small", style: "margin:2px 0 8px", textContent: `Hazel's checklist: ${count} of ${docs.length} received. Typical for this kind of loan; the lender's conditions are what count.` }),
      docs.map(([id, text]) => el("label", { className: "check", style: "display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--line)" },
        el("input", { type: "checkbox", checked: !!got[id], onchange: act(async (e) => { const checklist = { ...(l.checklist || {}), [id]: e.target.checked }; await save("loans", l.id, { checklist }); l.checklist = checklist; draw(); }) }),
        el("span", { textContent: text })))));

    root.append(el("div", { style: "text-align:center" }, el("button", { className: "btn danger", textContent: "Delete loan", onclick: act(async () => {
      if (!confirm("Delete this loan? This can't be undone.")) return;
      await q(sb.from("loans").delete().eq("user_id", UID).eq("id", l.id));
      await load(); VIEW = c ? { name: "contact", id: c.id } : { name: "list" }; draw(); toast("Deleted.");
    }) })));
  }

  function draw() {
    const root = $("#tab-clients"); root.replaceChildren();
    const c = VIEW.name === "contact" && contact(VIEW.id), l = VIEW.name === "loan" && D.loans.find(x => x.id === VIEW.id);
    if (c) contactView(root, c); else if (l) loanView(root, l); else { VIEW = { name: "list" }; listView(root); }
    if (VIEW.name !== "list") window.scrollTo(0, 0);
  }

  // ---------- mount ----------
  document.head.append(el("style", { textContent: `.crm-2{display:grid;grid-template-columns:1fr 1fr;gap:10px}.crm-2>div{min-width:0}
    #tab-clients input[type=date]{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:12px;background:var(--bg)}
    #tab-clients .card>.crm-2,#tab-clients .card>div>label.f{margin-top:0}#tab-clients .crm-2 label.f,#tab-clients .card>div>label.f{margin-top:14px}
    #tab-clients .check input{width:20px;height:20px;flex:none;margin-top:1px}` }));
  document.querySelector("main").append(el("section", { id: "tab-clients", className: "tab hidden" }));
  const btn = el("button", { "data-tab": "clients", onclick: () => go("clients") });
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/></svg>Clients';
  $("#tabs").insertBefore(btn, $('#tabs button[data-tab="settings"]'));
  window.EXTRA_TABS = { ...(window.EXTRA_TABS || {}), clients: async () => { try { await load(); draw(); } catch (e) { toast("Couldn't load clients: " + e.message, true); } } };
  window.CRM = { docsFor, followUps };
})();
