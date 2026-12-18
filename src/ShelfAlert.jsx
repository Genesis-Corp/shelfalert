import { useState, useEffect, useRef, useCallback } from "react";
import { Dashboard, GapsView, CloseToCodeView, Shell } from "./StoreViews";
import { Brand, Badge, IC, Icon, ListSearch, Modal, Card, Field, Spin, IS, BS, BP, BD, STATUS_META, CODE_STATUS_META, Confirmation } from "./ui";
import { storeDate, visitDays, codeAlert, isActive, fmtDate, fmtLocation, matchesSearch } from "./storeUtils";
import "./index.css";
import { createClient } from "@supabase/supabase-js";
import { getWeeklyData, getMonthlyWeeklyTotals, getMonthlyDayBreakdown, generateTheftCSV } from "./theftUtils";
import { encodeGapNotes, decodeGapNotes, cropGreenShelfTicket, readTicketFields, nameSuggestion, readBusinessCard, createOcrWorker } from "./ocrUtils";

// ─── SUPABASE CLIENT (official library — handles auth/refresh automatically) ──
const supabase = createClient(
  process.env.REACT_APP_SUPABASE_URL,
  process.env.REACT_APP_SUPABASE_ANON_KEY,
  { auth: { persistSession: true, autoRefreshToken: true, storageKey: "shelfalert_auth" } }
);

// ─── SESSION HELPERS ──────────────────────────────────────────────────────────
const saveSession  = (s) => { try { localStorage.setItem("shelfalert_session", JSON.stringify(s)); } catch {} };
const loadSession  = ()  => { try { const s = localStorage.getItem("shelfalert_session"); return s ? JSON.parse(s) : null; } catch { return null; } };
const clearSession = ()  => { try { localStorage.removeItem("shelfalert_session"); } catch {} };

// ─── WRAPPER (keeps same API as before so rest of app unchanged) ──────────────
const sb = {
  async signIn(email, pass) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: pass });
    if (error) return { error };
    return { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
  },
  async signUp(email, pass) {
    const { error } = await supabase.auth.signUp({ email, password: pass });
    if (error) return { error };
    return { user: true };
  },
  async signOut() { await supabase.auth.signOut(); },
  async select(table, _t, qs = "") {
    const params = {};
    qs.split("&").forEach(p => {
      const [k, v] = p.split("=");
      if (k === "order") { const [col, dir] = v.split("."); params._order = { col, asc: dir !== "desc" }; }
      if (k === "limit") params._limit = parseInt(v);
      if (k === "select") params._select = v;
    });
    let q = supabase.from(table).select(params._select || "*");
    if (params._order) q = q.order(params._order.col, { ascending: params._order.asc });
    if (params._limit) q = q.limit(params._limit);
    // Handle filter conditions like read=eq.false
    qs.split("&").forEach(p => {
      const eqMatch = p.match(/^([^=]+)=eq\.(.+)$/);
      if (eqMatch && eqMatch[1] !== "select" && eqMatch[1] !== "order" && eqMatch[1] !== "limit") {
        const val = eqMatch[2] === "false" ? false : eqMatch[2] === "true" ? true : eqMatch[2];
        q = q.eq(eqMatch[1], val);
      }
    });
    const { data, error } = await q;
    if (error) { console.error(`SELECT ${table} failed:`, error); return []; }
    return data || [];
  },
  async insert(table, _t, body) {
    const { data, error } = await supabase.from(table).insert(body).select();
    if (error) { console.error(`INSERT ${table} failed:`, error); return null; }
    return data;
  },
  async update(table, _t, match, body) {
    let q = supabase.from(table).update(body).select();
    Object.entries(match).forEach(([k, v]) => { q = q.eq(k, v); });
    const { data, error } = await q;
    if (error) { console.error(`UPDATE ${table} failed:`, error); return null; }
    return data;
  },
  async remove(table, _t, match) {
    let q = supabase.from(table).delete();
    Object.entries(match).forEach(([k, v]) => { q = q.eq(k, v); });
    const { error } = await q;
    return !error;
  },
  async uploadImage(_t, file) {
    try {
      const ext = file.name.split(".").pop() || "jpg";
      const path = `gaps/${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from("gap-images").upload(path, file, { contentType: file.type });
      if (error) { console.error("Image upload:", error); return null; }
      const { data } = supabase.storage.from("gap-images").getPublicUrl(path);
      return data.publicUrl;
    } catch(e) { console.error("Image upload error:", e); return null; }
  },
};

// ─── CONSTANTS ────────────────────────────────────────────────────────────────
const DAYS  = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const FREQS = ["weekly","fortnightly","monthly"];
const TIMEZONES = ["Australia/Perth","Australia/Sydney","Australia/Melbourne","Australia/Brisbane","Australia/Adelaide","Australia/Darwin","Pacific/Auckland","Asia/Singapore","Europe/London","America/New_York","America/Los_Angeles"];

// Build aisle options: numbered aisles + department codes
const buildAisleOptions = (numAisles, depts = []) => {
  const numbered = Array.from({ length: numAisles }, (_, i) => ({ value: String(i + 1), label: `Aisle ${i + 1}` }));
  const deptOpts = depts.map(d => ({ value: d.code, label: `${d.code} — ${d.label}` }));
  return [...numbered, ...deptOpts];
};

const buildBayOptions = (numBays) =>
  Array.from({ length: numBays }, (_, i) => ({ value: String(i + 1), label: `Bay ${i + 1}` }));

const CREDIT_TYPES = ["damaged", "out_of_code", "non_scan"];
const CREDIT_TYPE_META = {
  damaged:     { label: "Damaged",     color: "var(--danger)", bg: "var(--danger-bg)", border: "var(--danger-border)", icon: "D" },
  out_of_code: { label: "Out of Code", color: "var(--warning)", bg: "var(--warning-bg)", border: "var(--warning-border)", icon: "C" },
  non_scan:    { label: "Non-Scan",    color: "var(--purple)", bg: "var(--purple-bg)", border: "var(--purple-border)", icon: "N" },
};
const CREDIT_STATUS_META = {
  pending:   { label: "Pending",   bg: "var(--info-bg)", text: "var(--info)", border: "var(--info-border)" },
  confirmed: { label: "Confirmed", bg: "var(--warning-bg)", text: "var(--warning)", border: "var(--warning-border)" },
  received:  { label: "Received",  bg: "var(--positive-bg)", text: "var(--positive)", border: "var(--positive-border)" },
  disputed:  { label: "Disputed",  bg: "var(--danger-bg)", text: "var(--danger)", border: "var(--danger-border)" },
  resolved:  { label: "Resolved",  bg: "var(--ib)", text: "var(--t2)", border: "var(--b)" },
};
const fmt$ = (v) => v ? `$${parseFloat(v).toFixed(2)}` : "—";

// ─── MAPPERS ──────────────────────────────────────────────────────────────────
const mapGap = (g) => ({
  id: g.id, supplierId: g.supplier_id, description: g.description, stockCode: decodeGapNotes(g.notes || "").stockCode,
  aisle: g.aisle, bay: g.bay, priority: g.priority, status: g.status,
  notes: decodeGapNotes(g.notes || "").notes, imageUrl: g.image_url, unavailableUntil: g.unavailable_until,
  loggedBy: g.logged_by, loggedAt: g.logged_at,
});
const mapSupplier = (s) => ({
  id: s.id, name: s.name, contact: s.contact || "", phone: s.phone || "",
  visitDay: s.visit_day || "Monday", deliveryDay: s.delivery_day || "", frequency: s.frequency || "weekly",
});
const mapCode = (c) => ({
  id: c.id, description: c.description, useByDate: c.use_by_date,
  quantity: c.quantity, aisle: c.aisle, bay: c.bay,
  supplierId: c.supplier_id, notes: c.notes, status: c.status,
  loggedBy: c.logged_by, loggedAt: c.logged_at,
});
const mapCredit = (c) => ({
  id: c.id, supplierId: c.supplier_id, type: c.type, description: c.description,
  quantity: c.quantity, value: c.value, dateRaised: c.date_raised,
  refNumber: c.ref_number, status: c.status, notes: c.notes,
  resolvedAt: c.resolved_at, loggedBy: c.logged_by,
});
const mapSettings = (s) => ({
  id: s.id, storeName: s.store_name || "", storeEmail: s.store_email || "",
  timezone: s.timezone || "Australia/Perth", notifTime: s.notif_time || "06:00",
  numAisles: s.num_aisles || 12, numBays: s.num_bays || 20,
});
const mapDept = (d) => ({ id: d.id, code: d.code, label: d.label });
const mapTheftItem = (t) => ({ id: t.id, name: t.name, resolved: t.resolved, resolvedAt: t.resolved_at, createdAt: t.created_at });
const mapTheftIncident = (i) => ({ id: i.id, itemId: i.item_id, quantity: i.quantity, shelfAisle: i.shelf_aisle, shelfBay: i.shelf_bay, foundAtId: i.found_at_id, incidentDate: i.incident_date, notes: i.notes, loggedBy: i.logged_by, loggedAt: i.logged_at });
const mapTheftLocation = (l) => ({ id: l.id, name: l.name });
const downloadTheftCSV = (content, filename) => {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
};

// ─── ICONS ────────────────────────────────────────────────────────────────────
function Dot({ priority }) {
  return <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: priority === "high" ? "var(--danger)" : "var(--t2)", marginRight: 6, flexShrink: 0, boxShadow: priority === "high" ? "0 0 6px var(--danger)" : "none" }} />;
}
function Toast({ msg, type = "success", onDone }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(onDone, 3500); return () => clearTimeout(t); }, []);
  return <div className={"toast " + type} role={type === "error" ? "alert" : "status"}>{msg}</div>;
}

// ─── LOCATION PICKER ──────────────────────────────────────────────────────────
function LocationPicker({ aisle, bay, onAisleChange, onBayChange, numAisles, numBays, depts = [] }) {
  const aisleOpts = buildAisleOptions(numAisles, depts);
  const bayOpts   = buildBayOptions(Math.max(numBays, Number(bay) || 0));
  return (
    <div className="location-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
      <Field label="Aisle">
        <select style={IS} value={aisle} onChange={e => onAisleChange(e.target.value)}>
          <option value="">— Select —</option>
          <optgroup label="Numbered Aisles">
            {aisleOpts.filter(o => !isNaN(o.value)).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </optgroup>
          <optgroup label="Departments">
            {aisleOpts.filter(o => isNaN(o.value)).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </optgroup>
        </select>
      </Field>
      <Field label="Bay">
        <select style={IS} value={bay} onChange={e => onBayChange(e.target.value)}>
          <option value="">— Select —</option>
          {bayOpts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </Field>
    </div>
  );
}

// ─── LOGIN ────────────────────────────────────────────────────────────────────
function LoginScreen({ onLogin }) {
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState(""); const [pass, setPass] = useState(""); const [name, setName] = useState("");
  const [showPass, setShowPass] = useState(false); const [loading, setLoading] = useState(false); const [err, setErr] = useState("");

  const submit = async () => {
    if (!email || !pass) { setErr("Please enter email and password."); return; }
    setLoading(true); setErr("");
    try {
      if (mode === "signup") {
        const res = await sb.signUp(email, pass);
        if (res.error) setErr(res.error.message); else { setMode("signin"); setErr("Account created — please sign in."); }
      } else {
        const res = await sb.signIn(email, pass);
        if (res.error) setErr(res.error.message);
        else { const s = { token: res.access_token, refreshToken: res.refresh_token, email, displayName: name || email.split("@")[0] }; saveSession(s); onLogin(s); }
      }
    } catch (e) { setErr("Connection error — check your internet connection."); console.error(e); }
    setLoading(false);
  };

  const registering = mode === "signup";
  return <main className="welcome">
    <section className="welcome-art">
      <Brand />
      <div className="art-copy"><h1>Every shelf<br />in sight.</h1></div>
      <ShelfIllustration />
    </section>
    <section className="login">
      <form onSubmit={e => { e.preventDefault(); if (!loading) submit(); }}>
        <Brand />
        <h2>{registering ? "Create an account" : "Welcome back"}</h2>
        <p>{registering ? "Set up your ShelfAlert sign-in." : "Sign in to your store."}</p>
        {registering && <Field label="Your name"><input autoComplete="name" style={IS} placeholder="Sarah K." value={name} onChange={e => setName(e.target.value)} /></Field>}
        <Field label="Email"><input style={IS} type="email" autoComplete="username" placeholder="you@store.com.au" value={email} onChange={e => setEmail(e.target.value)} /></Field>
        <label className="field-name" htmlFor="login-pass">Password</label>
        <div className="password">
          <input id="login-pass" style={IS} autoComplete={registering ? "new-password" : "current-password"} type={showPass ? "text" : "password"} placeholder="Enter your password" value={pass} onChange={e => setPass(e.target.value)} />
          <button type="button" className="icon-btn" aria-label={showPass ? "Hide password" : "Show password"} onClick={() => setShowPass(v => !v)}><Icon d={showPass ? IC.eyeOff : IC.eye} /></button>
        </div>
        {err && <div role="alert" className={"notice " + (err.includes("created") ? "positive" : "danger")}>{err}</div>}
        <button type="submit" disabled={loading} className="btn primary">
          {loading ? <Spin /> : <>{registering ? "Create account" : "Sign in"}<Icon d={IC.arrow} /></>}
        </button>
        <div className="signup">
          {registering ? "Have an account?" : "New to ShelfAlert?"}
          <button type="button" className="link" onClick={() => { setErr(""); setMode(registering ? "signin" : "signup"); }}>
            {registering ? "Sign in" : "Sign up"}
          </button>
        </div>
      </form>
    </section>
  </main>;
}

// A shelf ticket and missing product echo the mark in the navigation.
function ShelfIllustration() {
  return <svg aria-hidden="true" className="shelf-art" viewBox="0 0 560 288" fill="none">
    <defs>
      <g id="carton">
        <path fill="currentColor" d="M0 40 18 10V0h53v10l15 30v130H0z"/>
        <path fill="#103e34" opacity=".2" d="M0 40h31v130H0zM18 10h53l15 30H31z"/>
        <path stroke="#103e34" strokeWidth="2" d="M18 10h53M0 40l18-30 13 30" opacity=".4"/>
        <circle cx="59" cy="102" r="21" fill="#fff8d9"/>
        <path fill="#103e34" d="M59 86q-24 28 0 29 24-1 0-29"/>
        <path stroke="#103e34" strokeWidth="4" d="M42 140h33m-29 8h25"/>
      </g>
      <g id="jar">
        <rect y="10" width="82" height="113" rx="16" fill="currentColor"/>
        <rect x="4" width="74" height="17" rx="4" fill="#ffe9a4"/>
        <path d="M0 42h82v58H0z" fill="#fff6d7"/>
        <circle cx="41" cy="73" r="17" fill="currentColor"/>
        <path d="M41 59q-17-1-15-12 13-3 15 12" fill="#103e34"/>
        <path d="M13 23v85" stroke="#fff" strokeWidth="5" opacity=".24"/>
      </g>
    </defs>
    <use href="#carton" x="6" y="64" color="#89c4ad"/>
    <use href="#carton" x="102" y="64" color="#d4f57b"/>
    <rect x="207" y="72" width="100" height="157" rx="12" stroke="#d4f57b" strokeWidth="3" strokeDasharray="7 7"/>
    <circle cx="257" cy="148" r="23" fill="#d4f57b"/>
    <path d="M257 136v15m0 9v.1" stroke="#103e34" strokeWidth="5" strokeLinecap="round"/>
    <use href="#jar" x="326" y="111" color="#f89d59"/>
    <use href="#jar" x="418" y="111" color="#f68d73"/>
    <use href="#jar" x="372" y="-16" color="#f6aa44"/>
    <path d="M0 235h560v15H0z" fill="#aedbc5"/>
    <path d="M0 250h560v9H0z" fill="#092e29"/>
    {[42,228,386].map(x => <g transform={"translate(" + x + " 238)"} key={x}>
      <rect width="59" height="29" rx="3" fill="#fff6d7"/>
      <path d="M9 8h41M9 14h15M9 20h32" stroke="#22574d" strokeWidth="3"/>
    </g>)}
  </svg>;
}

// ─── CREDIT SECTION ───────────────────────────────────────────────────────────
function CreditSection({ date, type, credits, supplierId, onAdd, onUpdateStatus, onDelete }) {
  const meta = CREDIT_TYPE_META[type];
  const items = credits.filter(c => c.supplierId === supplierId && c.type === type);
  const active = items.filter(c => c.status !== "resolved");
  const resolved = items.filter(c => c.status === "resolved");
  const [remove, setRemove] = useState(null);
  const [showResolved, setShowResolved] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const pendingTotal = active.filter(c => ["pending","confirmed"].includes(c.status)).reduce((sum, c) => sum + (parseFloat(c.value) || 0), 0);

  return (
    <div className="credit-section" style={{ marginBottom: 24 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Icon d={IC.dollar} size={16} color={meta.color} />
          <span style={{ fontWeight: 700, color: meta.color, fontSize: 14, fontFamily: "var(--fd)" }}>{meta.label}</span>
          {pendingTotal > 0 && <span style={{ background: meta.bg, color: meta.color, border: `1px solid ${meta.border}`, borderRadius: 20, fontSize: 11, fontWeight: 700, padding: "2px 10px", fontFamily: "var(--fm)" }}>{fmt$(pendingTotal)} pending</span>}
        </div>
        <button onClick={() => setShowForm(true)} style={{ ...BP, padding: "5px 12px", fontSize: 12, display: "flex", alignItems: "center", gap: 4 }}><Icon d={IC.plus} size={13} /> Add</button>
      </div>
      {active.length === 0 && <div style={{ fontSize: 13, color: "var(--tm)", padding: "8px 0" }}>No active {meta.label.toLowerCase()} credits.</div>}
      {active.map(c => (
        <div className="credit-item" key={c.id} style={{ background: "var(--ib)", border: "1px solid var(--b)", borderRadius: 10, padding: "12px 14px", marginBottom: 8 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, color: "var(--t1)", fontSize: 14, marginBottom: 4 }}>{c.description}</div>
              <div style={{ fontSize: 12, color: "var(--tm)", display: "flex", flexWrap: "wrap", gap: "4px 12px" }}>
                {c.quantity && <span>{c.quantity}</span>}
                {c.value && <span style={{ color: "var(--positive)", fontWeight: 700 }}>{fmt$(c.value)}</span>}
                <span>{fmtDate(c.dateRaised)}</span>
                {c.refNumber && <span>Ref: {c.refNumber}</span>}
              </div>
              {c.notes && <div style={{ fontSize: 12, color: "var(--t2)", marginTop: 6, background: "var(--c)", borderRadius: 6, padding: "4px 8px" }}>"{c.notes}"</div>}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 5, flexShrink: 0, alignItems: "flex-end" }}>
              <Badge status={c.status} meta={CREDIT_STATUS_META} />
              <div style={{ display: "flex", gap: 5, marginTop: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                {c.status === "pending" && <button onClick={() => onUpdateStatus(c.id, "confirmed")} style={{ ...BS, padding: "3px 8px", fontSize: 11 }}>Confirmed</button>}
                {["pending","confirmed"].includes(c.status) && <button onClick={() => onUpdateStatus(c.id, "received")} style={{ ...BP, padding: "3px 8px", fontSize: 11 }}>Received</button>}
                {["pending","confirmed"].includes(c.status) && <button onClick={() => onUpdateStatus(c.id, "disputed")} style={{ ...BD, padding: "3px 8px", fontSize: 11 }}>Disputed</button>}
                {["received","disputed"].includes(c.status) && <button onClick={() => onUpdateStatus(c.id, "resolved")} style={{ ...BS, padding: "3px 8px", fontSize: 11 }}>Archive</button>}
                <button aria-label={"Delete credit for " + c.description} onClick={() => setRemove(c)} style={{ ...BD, padding: "3px 8px", fontSize: 11 }}><Icon d={IC.x} size={14} /></button>
              </div>
            </div>
          </div>
        </div>
      ))}
      {resolved.length > 0 && (
        <button onClick={() => setShowResolved(v => !v)} style={{ ...BS, padding: "5px 14px", fontSize: 12, marginTop: 4, display: "flex", alignItems: "center", gap: 6 }}>
          <Icon d={IC.chev} size={13} /> {showResolved ? "Hide" : "Show"} archive ({resolved.length})
        </button>
      )}
      {showResolved && resolved.map(c => (
        <div key={c.id} style={{ background: "var(--ib)", border: "1px solid var(--b)", borderRadius: 10, padding: "10px 14px", marginTop: 6, opacity: 0.5 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div><div style={{ fontSize: 13, color: "var(--t2)" }}>{c.description}</div><div style={{ fontSize: 11, color: "var(--tm)" }}>{fmtDate(c.dateRaised)} {c.value && `· ${fmt$(c.value)}`}</div></div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}><Badge status="resolved" meta={CREDIT_STATUS_META} /><button aria-label={"Delete credit for " + c.description} onClick={() => setRemove(c)} style={{ ...BD, padding: "3px 8px", fontSize: 11 }}><Icon d={IC.x} size={14} /></button></div>
          </div>
        </div>
      ))}
      {remove && <Confirmation title="Delete credit?" action="Delete credit" onClose={() => setRemove(null)}
        onConfirm={() => onDelete(remove.id)}>Permanently remove the credit for {remove.description}?</Confirmation>}
      {showForm && <CreditForm date={date} type={type} onSave={async (data) => { if (await onAdd(data)) setShowForm(false); }} onClose={() => setShowForm(false)} />}
    </div>
  );
}

// ─── SUPPLIERS VIEW ───────────────────────────────────────────────────────────
function SuppliersView({ date, initialFilter, suppliers, gaps, credits, focusId, onFocusHandled, onAdd, onEdit, onDelete, onAddCredit, onUpdateCreditStatus, onDeleteCredit }) {
  const [expanded, setExpanded] = useState(null);
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState({});
  useEffect(() => {
    if (!focusId) return;
    setSearch(""); setExpanded(focusId);
    onFocusHandled();
    requestAnimationFrame(() => document.getElementById(`supplier-${focusId}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id) => setExpanded(e => e === id ? null : id);
  const getTab = (id) => activeTab[id] || (dueOnly ? "credits" : "details");
  const setTab = (id, tab) => setActiveTab(t => ({ ...t, [id]: tab }));
  const [today, tmrw] = visitDays(date);
  const [dueOnly, setDueOnly] = useState(initialFilter === "credits");
  const hasCredit = id => credits.some(c => c.supplierId === id && ["pending","confirmed"].includes(c.status));
  const visibleSuppliers = suppliers.filter(s => (!dueOnly || hasCredit(s.id)) &&
    matchesSearch(search, s.name, s.contact, s.phone, s.visitDay, s.deliveryDay));

  return (
    <div>
      <div className="list-toolbar">
        <ListSearch label="Search suppliers" placeholder="Supplier or rep" value={search} onChange={setSearch} />
        <button onClick={onAdd} style={{ ...BP, display: "flex", alignItems: "center", gap: 6 }}><Icon d={IC.plus} size={15} /> Add supplier</button>
      </div>
      <div className="filters">
        <button aria-pressed={!dueOnly} onClick={() => setDueOnly(false)}>All suppliers</button>
        <button aria-pressed={dueOnly} onClick={() => setDueOnly(true)}>Credits due</button>
      </div>
      <div className="list-count">{visibleSuppliers.length} {visibleSuppliers.length === 1 ? "supplier" : "suppliers"}</div>
      {visibleSuppliers.length === 0 && <div style={{ color: "var(--tm)", fontSize: 14, padding: 20 }}>{suppliers.length ? "No suppliers match these filters." : "No suppliers yet. Add your first rep above."}</div>}
      {visibleSuppliers.map(s => {
        const isOpen = expanded === s.id;
        const tab = getTab(s.id);
        const og = gaps.filter(g => g.supplierId === s.id && isActive(g)).length;
        const supCredits = credits.filter(c => c.supplierId === s.id);
        const pendingTotal = supCredits.filter(c => ["pending","confirmed"].includes(c.status)).reduce((sum, c) => sum + (parseFloat(c.value) || 0), 0);
        const repWhen = s.visitDay === today ? "TODAY" : s.visitDay === tmrw ? "TOMORROW" : null;

        return (
          <div key={s.id} className="supplier" id={`supplier-${s.id}`} style={{ marginBottom: 10, scrollMarginTop: 12 }}>
            <div role="button" tabIndex={0} aria-expanded={isOpen} aria-label={`${s.name} supplier details`} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(s.id); } }} onClick={() => toggle(s.id)} style={{ background: "var(--c)", border: `1px solid ${isOpen ? "var(--a)" : "var(--b)"}`, borderRadius: isOpen ? "12px 12px 0 0" : 12, padding: "16px 20px", cursor: "pointer", display: "flex", alignItems: "center", gap: 14, transition: "border-color .2s" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 700, fontSize: 16, color: "var(--t1)" }}>{s.name}</span>
                  {repWhen && <span style={{ fontSize: 10, fontWeight: 800, color: repWhen === "TODAY" ? "var(--orange)" : "var(--warning)", fontFamily: "var(--fm)", letterSpacing: 1, background: repWhen === "TODAY" ? "var(--orange-bg)" : "var(--warning-bg)", padding: "2px 8px", borderRadius: 10 }}>REP {repWhen}</span>}
                </div>
                <div style={{ fontSize: 12, color: "var(--tm)", marginTop: 2 }}>{s.visitDay}{s.deliveryDay && ` · Delivers ${s.deliveryDay}`} · <span style={{ textTransform: "capitalize" }}>{s.frequency}</span></div>
              </div>
              <div style={{ display: "flex", gap: 16, alignItems: "center", flexShrink: 0 }}>
                {pendingTotal > 0 && <div style={{ textAlign: "center" }}><div style={{ fontSize: 14, fontWeight: 800, color: "var(--positive)", fontFamily: "var(--fd)" }}>{fmt$(pendingTotal)}</div><div style={{ fontSize: 10, color: "var(--tm)", fontFamily: "var(--fm)" }}>CREDITS</div></div>}
                <div style={{ textAlign: "center" }}><div style={{ fontSize: 20, fontWeight: 800, color: og > 0 ? "var(--danger)" : "var(--positive)", fontFamily: "var(--fd)" }}>{og}</div><div style={{ fontSize: 10, color: "var(--tm)", fontFamily: "var(--fm)" }}>GAPS</div></div>
                <Icon d={IC.chev} size={16} color="var(--tm)" />
              </div>
            </div>

            {isOpen && (
              <div style={{ background: "var(--s)", border: "1px solid var(--a)", borderTop: "none", borderRadius: "0 0 12px 12px" }}>
                <div className="supplier-tabs" style={{ display: "flex", borderBottom: "1px solid var(--b)", padding: "0 20px" }}>
                  {[["details","Rep Details"],["credits","Credits & Returns"]].map(([id, label]) => (
                    <button key={id} onClick={() => setTab(s.id, id)} style={{ background: "none", border: "none", borderBottom: `2px solid ${tab === id ? "var(--a)" : "transparent"}`, color: tab === id ? "var(--a)" : "var(--tm)", cursor: "pointer", padding: "12px 16px", fontSize: 13, fontWeight: tab === id ? 700 : 400, fontFamily: "var(--fb)", transition: "color .15s", marginBottom: -1 }}>
                      {label}
                      {id === "credits" && pendingTotal > 0 && <span style={{ marginLeft: 6, background: "var(--positive-bg)", color: "var(--positive)", border: "1px solid var(--positive-border)", borderRadius: 10, fontSize: 10, fontWeight: 800, padding: "1px 6px" }}>{fmt$(pendingTotal)}</span>}
                    </button>
                  ))}
                  <div style={{ flex: 1 }} />
                  <div style={{ display: "flex", gap: 6, alignItems: "center", padding: "8px 0" }}>
                    <button onClick={(e) => { e.stopPropagation(); onEdit(s); }} aria-label={`Edit ${s.name}`} style={{ ...BS, padding: "5px 10px" }}><Icon d={IC.edit} size={13} /> Edit</button>
                    <button onClick={(e) => { e.stopPropagation(); onDelete(s.id); }} aria-label={`Delete ${s.name}`} style={{ ...BD, padding: "5px 10px" }}><Icon d={IC.trash} size={13} /> Delete</button>
                  </div>
                </div>

                {tab === "details" && (
                  <div style={{ padding: "20px" }}>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 14 }}>
                      {[["Rep Name", s.contact], ["Phone", s.phone], ["Visit Day", s.visitDay], ["Delivery Day", s.deliveryDay], ["Frequency", s.frequency]].map(([l, v]) => v ? (
                        <div key={l}><div style={{ fontSize: 11, color: "var(--tm)", fontFamily: "var(--fm)", letterSpacing: 1, textTransform: "uppercase", marginBottom: 4 }}>{l}</div><div style={{ fontSize: 14, color: "var(--t1)", fontWeight: 600 }}>{l === "Phone" ? <a className="link" href={"tel:" + v.replace(/[^+0-9]/g,"")}>{v}</a> : v}</div></div>
                      ) : null)}
                    </div>
                    {og > 0 && (
                      <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--b)" }}>
                        <div style={{ fontSize: 12, color: "var(--tm)", marginBottom: 8 }}>Open gaps for this supplier:</div>
                        {gaps.filter(g => g.supplierId === s.id && isActive(g)).map(g => (
                          <div key={g.id} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><Dot priority={g.priority} /><span style={{ fontSize: 13, color: "var(--t2)", flex: 1 }}>{g.description}</span><span style={{ fontSize: 11, color: "var(--tm)" }}>{fmtLocation(g.aisle, g.bay)}</span><Badge status={g.status} /></div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {tab === "credits" && (
                  <div style={{ padding: "20px" }}>
                    {pendingTotal > 0 && (
                      <div style={{ background: "var(--positive-bg)", border: "1px solid var(--positive-border)", borderRadius: 10, padding: "12px 16px", marginBottom: 20, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <span style={{ fontSize: 13, color: "var(--positive)" }}>Total outstanding credits</span>
                        <span style={{ fontSize: 20, fontWeight: 800, color: "var(--positive)", fontFamily: "var(--fd)" }}>{fmt$(pendingTotal)}</span>
                      </div>
                    )}
                    {CREDIT_TYPES.map(type => (
                      <CreditSection date={date} key={type} type={type} credits={credits} supplierId={s.id}
                        onAdd={(data) => onAddCredit({ ...data, supplierId: s.id, type })}
                        onUpdateStatus={onUpdateCreditStatus}
                        onDelete={onDeleteCredit}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── REPORTS VIEW ─────────────────────────────────────────────────────────────
function ReportsView({ gaps, suppliers, credits }) {
  const rows = suppliers.map(s => ({
    ...s,
    total: gaps.filter(g => g.supplierId === s.id).length,
    ordered: gaps.filter(g => g.supplierId === s.id && g.status === "ordered").length,
    missed: gaps.filter(g => g.supplierId === s.id && g.status === "missed").length,
    deletions: gaps.filter(g => g.supplierId === s.id && g.status === "deletion_confirmed").length,
    creditTotal: credits.filter(c => c.supplierId === s.id && ["pending","confirmed"].includes(c.status)).reduce((sum, c) => sum + (parseFloat(c.value)||0), 0),
  }));
  const exportCSV = () => {
    const lines = [["Description","Supplier","Location","Priority","Status","Logged By","Date"].join(",")];
    gaps.forEach(g => { const sup = suppliers.find(s => s.id === g.supplierId); lines.push([g.description, sup?.name||"", fmtLocation(g.aisle, g.bay), g.priority, g.status, g.loggedBy, fmtDate(g.loggedAt)].map(v => `"${v}"`).join(",")); });
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" })); a.download = "shelfalert.csv"; a.click();
  };
  return (
    <div>
      <div className="report-heading"><h2>Supplier performance</h2>
        <button onClick={exportCSV} style={{ ...BS, display: "flex", alignItems: "center", gap: 6 }}><Icon d={IC.dl} size={14} /> Export CSV</button>
      </div>
      {!rows.length && <div className="panel empty">Add a supplier to see its gap and credit totals here.</div>}
      {rows.map(s => (
        <Card key={s.id} style={{ marginBottom: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <div style={{ fontWeight: 700, color: "var(--t1)", fontSize: 15 }}>{s.name}</div>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              {[["Total",s.total,"var(--purple)"],["Ordered",s.ordered,"var(--positive)"],["Missed",s.missed,"var(--danger)"],["Deletions",s.deletions,"var(--purple)"],["Credits",fmt$(s.creditTotal),"var(--positive)"]].map(([l,v,c]) => (
                <div key={l} style={{ textAlign: "center" }}><div style={{ fontSize: 18, fontWeight: 800, color: c, fontFamily: "var(--fd)" }}>{v}</div><div style={{ fontSize: 10, color: "var(--tm)", fontFamily: "var(--fm)", letterSpacing: 1 }}>{l}</div></div>
              ))}
            </div>
          </div>
          <div className="report-rate">{s.total ? Math.round(s.ordered * 100 / s.total) + "% ordered" : "No gaps logged"}</div>
          <div style={{ marginTop: 6, height: 5, background: "var(--ib)", borderRadius: 3, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${s.total ? (s.ordered/s.total)*100 : 0}%`, background: "var(--positive)", borderRadius: 3 }} />
          </div>
        </Card>
      ))}
    </div>
  );
}

// ─── SETTINGS VIEW ────────────────────────────────────────────────────────────
function SettingsView({ settings, depts, onSave, saving, onAddDept, onUpdateDept, onDeleteDept, theme, onThemeChange }) {
  const [f, setF] = useState(settings);
  const [removeDept, setRemoveDept] = useState(null);
  const [editDept, setEditDept] = useState(null); // null | { id, code, label } | "new"
  const [deptForm, setDeptForm] = useState({ code: "", label: "" });
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setF(settings); }, [settings, dirty]);
  const s = (k, v) => { setDirty(true); setF(p => ({ ...p, [k]: v })); };

  const openNewDept = () => { setDeptForm({ code: "", label: "" }); setEditDept("new"); };
  const openEditDept = (d) => { setDeptForm({ code: d.code, label: d.label }); setEditDept(d); };
  const saveDept = async () => {
    if (!deptForm.code || !deptForm.label) return;
    if (editDept === "new") { await onAddDept(deptForm); }
    else { await onUpdateDept(editDept.id, deptForm); }
    setEditDept(null);
  };

  return (
    <div className="settings panel">
      <h3 style={{ fontFamily: "var(--fd)", fontSize: 13, color: "var(--tm)", textTransform: "uppercase", letterSpacing: 2, marginBottom: 14 }}>Appearance</h3>
      <div role="group" aria-label="Colour theme" style={{ display: "flex", gap: 8, marginBottom: 28 }}>
        {[["light", "Stone & Forest"], ["dark", "Navy & Citrus"]].map(([value, label]) => (
          <button key={value} type="button" aria-pressed={theme === value} onClick={() => onThemeChange(value)} style={{ ...BS, flex: 1, background: theme === value ? "var(--ad)" : "var(--c)", color: theme === value ? "var(--a)" : "var(--t2)", borderColor: theme === value ? "var(--a)" : "var(--b)", padding: "12px 10px" }}>{label}</button>
        ))}
      </div>
      <h3 style={{ fontFamily: "var(--fd)", fontSize: 13, color: "var(--tm)", textTransform: "uppercase", letterSpacing: 2, marginBottom: 14 }}>Store Details</h3>
      <Field label="Store Name"><input style={IS} value={f.storeName||""} onChange={e => s("storeName", e.target.value)} /></Field>
      <Field label="Store Email"><input style={IS} type="email" value={f.storeEmail||""} onChange={e => s("storeEmail", e.target.value)} /></Field>
      <Field label="Timezone"><select style={IS} value={f.timezone||"Australia/Perth"} onChange={e => s("timezone", e.target.value)}>{TIMEZONES.map(tz => <option key={tz} value={tz}>{tz}</option>)}</select></Field>
      <Field label="Notification Time" hint="Email sent at this time on rep visit days and the day before"><input style={IS} type="time" value={f.notifTime||"06:00"} onChange={e => s("notifTime", e.target.value)} /></Field>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <Field label="Number of Aisles" hint="Numbered aisles in store"><input style={IS} type="number" min="1" max="50" value={f.numAisles||12} onChange={e => s("numAisles", parseInt(e.target.value)||12)} /></Field>
        <Field label="Number of Bays" hint="Max bays per aisle / department"><input style={IS} type="number" min="1" max="100" value={f.numBays||20} onChange={e => s("numBays", parseInt(e.target.value)||20)} /></Field>
      </div>
      <button onClick={async () => { if (await onSave(f)) setDirty(false); }} disabled={saving} style={{ ...BP, display: "flex", alignItems: "center", gap: 8, marginBottom: 32 }}>{saving ? <Spin /> : "Save Settings"}</button>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
        <h3 style={{ fontFamily: "var(--fd)", fontSize: 13, color: "var(--tm)", textTransform: "uppercase", letterSpacing: 2 }}>Department Codes</h3>
        <button onClick={openNewDept} style={{ ...BP, padding: "5px 12px", fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}><Icon d={IC.plus} size={13} /> Add</button>
      </div>
      <div style={{ fontSize: 12, color: "var(--tm)", marginBottom: 12 }}>These appear alongside numbered aisles in the location picker.</div>

      {removeDept && <Confirmation title="Delete department?" action="Delete" onClose={() => setRemoveDept(null)}
        onConfirm={() => onDeleteDept(removeDept.id)}>Remove {removeDept.label} from location choices?</Confirmation>}
      {depts.length === 0 && <div style={{ color: "var(--tm)", fontSize: 13, padding: "12px 0" }}>No departments yet — add your first one above.</div>}
      {depts.map(d => (
        <div key={d.id} style={{ background: "var(--ib)", border: "1px solid var(--b)", borderRadius: 10, padding: "10px 14px", marginBottom: 8, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          {editDept?.id === d.id ? (
            <div style={{ display: "flex", gap: 8, flex: 1, flexWrap: "wrap" }}>
              <input style={{ ...IS, width: 70 }} placeholder="Code" value={deptForm.code} onChange={e => setDeptForm(p => ({ ...p, code: e.target.value.toUpperCase().slice(0,3) }))} maxLength={3} />
              <input style={{ ...IS, flex: 1, minWidth: 120 }} placeholder="Label e.g. Meat" value={deptForm.label} onChange={e => setDeptForm(p => ({ ...p, label: e.target.value }))} />
              <button onClick={saveDept} style={{ ...BP, padding: "5px 12px", fontSize: 12 }}>Save</button>
              <button onClick={() => setEditDept(null)} style={{ ...BS, padding: "5px 10px", fontSize: 12 }}><Icon d={IC.x} size={14} /></button>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ fontFamily: "var(--fm)", fontWeight: 700, color: "var(--a)", fontSize: 14, minWidth: 36 }}>{d.code}</span>
                <span style={{ color: "var(--t2)", fontSize: 14 }}>{d.label}</span>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button aria-label={"Edit " + d.label} onClick={() => openEditDept(d)} style={{ ...BS, padding: "3px 10px", fontSize: 12 }}><Icon d={IC.edit} size={13} /></button>
                <button aria-label={"Delete " + d.label} onClick={() => setRemoveDept(d)} style={{ ...BD, padding: "3px 10px", fontSize: 12 }}><Icon d={IC.trash} size={13} /></button>
              </div>
            </>
          )}
        </div>
      ))}

      {editDept === "new" && (
        <div style={{ background: "var(--ib)", border: "1px solid var(--a)", borderRadius: 10, padding: "12px 14px", marginTop: 8 }}>
          <div style={{ fontSize: 11, color: "var(--tm)", fontFamily: "var(--fm)", letterSpacing: 1, textTransform: "uppercase", marginBottom: 10 }}>New Department</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input style={{ ...IS, width: 80 }} placeholder="Code e.g. MT" value={deptForm.code} onChange={e => setDeptForm(p => ({ ...p, code: e.target.value.toUpperCase().slice(0,3) }))} maxLength={3} />
            <input style={{ ...IS, flex: 1, minWidth: 150 }} placeholder="Label e.g. Meat" value={deptForm.label} onChange={e => setDeptForm(p => ({ ...p, label: e.target.value }))} />
            <button onClick={saveDept} disabled={!deptForm.code || !deptForm.label} style={{ ...BP, padding: "5px 14px", fontSize: 12 }}>Add</button>
            <button onClick={() => setEditDept(null)} style={{ ...BS, padding: "5px 10px", fontSize: 12 }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── FORMS ────────────────────────────────────────────────────────────────────
const emptyGap = { description: "", stockCode: "", supplierId: "", aisle: "", bay: "", priority: "normal", notes: "", imageFile: null, imagePreview: null };

function GapForm({ onAddSupplier, suppliers, gaps = [], token, numAisles, numBays, depts, onSave, onClose }) {
  const [f, setF] = useState(emptyGap);
  const start = useRef(null);
  const uploaded = useRef(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrMessage, setOcrMessage] = useState("");
  const [ocrText, setOcrText] = useState("");
  const [ocrCrop, setOcrCrop] = useState("");
  const [locationCrop, setLocationCrop] = useState("");
  const [saving, setSaving] = useState(false);
  const [photoError, setPhotoError] = useState(false);
  const cameraRef = useRef(); const uploadRef = useRef(); const scanId = useRef(0);
  const workerRef = useRef(null); const previewUrl = useRef(""); const lookedUp = useRef("");
  const s = (k, v) => setF(p => ({ ...p, [k]: v }));
  // One reader is created on first use and kept for later photos; setting it up for every
  // photo (and tearing it down) is what made the screen stutter while scanning.
  const getWorker = () => {
    if (!workerRef.current) {
      workerRef.current = createOcrWorker();
      workerRef.current.catch(() => { workerRef.current = null; });
    }
    return workerRef.current;
  };
  useEffect(() => () => {
    scanId.current++;
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    workerRef.current?.then(w => w.terminate()).catch(() => {});
  }, []);
  // Same stock code as a gap logged before: reuse its product, supplier and location.
  useEffect(() => {
    const code = f.stockCode;
    if (code.length < 5 || lookedUp.current === code) return;
    const previous = gaps.filter(g => g.stockCode === code).sort((x, y) => new Date(y.loggedAt) - new Date(x.loggedAt))[0];
    if (!previous) return;
    lookedUp.current = code;
    setF(prev => ({ ...prev,
      description: prev.description.trim() ? prev.description : previous.description,
      supplierId: prev.supplierId || (suppliers.some(sup => sup.id === previous.supplierId) ? previous.supplierId : ""),
      aisle: prev.aisle || previous.aisle || "",
      bay: prev.bay || previous.bay || "",
    }));
  }, [f.stockCode, gaps, suppliers]);
  const handlePhoto = async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    setPhotoError(false);
    uploaded.current = null;
    const currentScan = ++scanId.current;
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = URL.createObjectURL(file);
    setF(prev => ({ ...prev, imageFile: file, imagePreview: previewUrl.current }));
    setOcrText(""); setOcrCrop(""); setLocationCrop(""); setOcrMessage("Reading the shelf ticket on this device…"); setOcrLoading(true);
    try {
      // Let the preview paint before the heavy image work starts.
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const ticket = await cropGreenShelfTicket(file).catch(error => { console.error("Ticket detection failed:", error); return null; });
      if (scanId.current !== currentScan) return;
      if (!ticket) { setOcrMessage("Could not find the green shelf ticket. Take a closer photo of the ticket or enter the details manually."); return; }
      const worker = await getWorker();
      const read = await readTicketFields(worker, ticket, { shouldStop: () => scanId.current !== currentScan });
      if (scanId.current !== currentScan) return;
      const suggestion = nameSuggestion(read.name);
      const { location, stockCode } = read;
      const validAisle = location && +location.aisle <= numAisles;
      const validBay = location && +location.bay <= 100;
      setOcrText(read.name.text.slice(0, 600));
      setOcrCrop(read.name.canvas ? read.name.canvas.toDataURL("image/jpeg", .7) : "");
      setLocationCrop(read.locationCanvas ? read.locationCanvas.toDataURL("image/png") : "");
      setF(prev => ({ ...prev,
        description: prev.description.trim() ? prev.description : suggestion,
        stockCode: prev.stockCode || stockCode,
        aisle: prev.aisle || (validAisle ? location.aisle : ""),
        bay: prev.bay || (validAisle && validBay ? location.bay : ""),
      }));
      const found = [suggestion && "product", stockCode && "stock code", location && "aisle and bay"].filter(Boolean);
      setOcrMessage(found.length === 3 ? "Ticket read. Check the details before saving."
        : found.length ? `Found the ${found.join(", ")}. Check them and fill in the rest.`
        : "The ticket could not be read clearly. Move closer to it or enter the details manually.");
    } catch (error) {
      console.error("On-device text recognition failed:", error);
      if (scanId.current === currentScan) setOcrMessage("Text reading was unavailable. You can still enter the details manually.");
    } finally {
      if (scanId.current === currentScan) setOcrLoading(false);
    }
  };
  const save = async (another = false) => {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      let imageUrl = null;
      if (f.imageFile) {
        imageUrl = uploaded.current || await sb.uploadImage(token, f.imageFile);
        if (!imageUrl) { setPhotoError(true); return; }
        uploaded.current = imageUrl;
        setPhotoError(false);
      }
      if (!await onSave({ ...f, imageUrl })) return;
      if (!another) { onClose(); return; }
      removeImage();
      lookedUp.current = "";
      setF({ ...emptyGap, aisle: f.aisle });
      start.current?.closest(".modal-dialog")?.scrollTo(0,0);
      start.current?.focus({ preventScroll:true });
    } finally { setSaving(false); }
  };
  const removeImage = () => {
    scanId.current++;
    URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = "";
    uploaded.current = null;
    setF(prev => ({ ...prev, imageFile: null, imagePreview: null }));
    setOcrLoading(false); setOcrMessage(""); setOcrCrop(""); setLocationCrop(""); setOcrText(""); setPhotoError(false);
  };
  const canSave = f.description.trim().length > 0 && f.supplierId;
  return (
    <Modal title="Log a gap" onClose={() => { if (!saving) onClose(); }} width={560}>
      <fieldset disabled={saving} className="gap-inputs">
      <div className="scan" ref={start} tabIndex={-1}>
        <div className="capture">
          <button type="button" className="btn soft" onClick={() => { getWorker().catch(() => {}); cameraRef.current.click(); }}><Icon d={IC.cam} /> Take photo</button>
          <button type="button" className="btn" onClick={() => { getWorker().catch(() => {}); uploadRef.current.click(); }}><Icon d={IC.image} /> Upload</button>
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={handlePhoto} />
          <input ref={uploadRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handlePhoto} />
        </div>
        {!f.imagePreview && <small>Scan the green ticket or enter the details below.</small>}
        {f.imagePreview && <div className="capture">
          <img src={f.imagePreview} alt="Selected shelf label" />
          <button className="link" onClick={removeImage}>Remove photo</button>
        </div>}
        {ocrMessage && <small role="status">{ocrLoading && <Spin />}{ocrMessage}</small>}
        {(ocrCrop || locationCrop || ocrText) && <details>
          <summary>Check scanned areas</summary>
          {ocrCrop && <img src={ocrCrop} alt="Product name" />}
          {locationCrop && <img src={locationCrop} alt="Aisle and bay" />}
          {ocrText && <p>{ocrText}</p>}
        </details>}
      </div>
      <div className="product-fields">
        <Field label="Stock code"><input style={IS} placeholder="S346039" maxLength={12} value={f.stockCode} onChange={e => s("stockCode", e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""))} /></Field>
        <Field label="Product description *"><input required style={IS} placeholder="e.g. Chicken nuggets 400g" value={f.description} onChange={e => s("description", e.target.value)} /></Field>
      </div>
      {!suppliers.length && <button className="link" onClick={onAddSupplier}>Add your first supplier</button>}
      <Field label="Supplier *">
        <select required style={IS} value={f.supplierId} onChange={e => s("supplierId", e.target.value)}>
          <option value="">— Select supplier —</option>
          {suppliers.map(sup => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
        </select>
      </Field>
      <LocationPicker aisle={f.aisle} bay={f.bay} onAisleChange={v => s("aisle", v)} onBayChange={v => s("bay", v)} numAisles={numAisles} numBays={numBays} depts={depts} />
      <div className="priority-switch">
        <span className="field-name">Priority</span>
        {["normal", "high"].map(level => <button key={level} aria-pressed={f.priority === level}
          onClick={() => s("priority", level)}>{level === "high" ? "High" : "Normal"}</button>)}
      </div>
      <Field label="Notes (optional)"><textarea style={{ ...IS, resize: "vertical", minHeight: 54 }} rows={2} value={f.notes} onChange={e => s("notes", e.target.value)} /></Field>
      </fieldset>
      <div className="form-actions gap-save">
        {photoError && <p role="alert">Photo upload failed. Retry or remove the photo to save without it.</p>}
        <button onClick={onClose} disabled={saving} className="link">Cancel</button>
        <button onClick={() => save(true)} disabled={!canSave || saving} className="btn soft">Save &amp; next</button>
        <button onClick={() => save()} disabled={!canSave || saving} className="btn primary">{saving ? "Saving…" : "Save gap"}</button>
      </div>
    </Modal>
  );
}

function CodeForm({ suppliers, numAisles, numBays, depts, onSave, onClose }) {
  const [f, setF] = useState({ description: "", useByDate: "", quantity: "", aisle: "", bay: "", supplierId: "", notes: "" });
  const [saving, setSaving] = useState(false); const s = (k, v) => setF(p => ({ ...p, [k]: v }));
  const canSave = f.description.trim().length > 0 && f.useByDate;
  return (
    <Modal title="Add near-code item" onClose={onClose} width={520}>
      <Field label="Product Description"><input style={IS} placeholder="e.g. Pauls Full Cream Milk 2L" value={f.description} onChange={e => s("description", e.target.value)} /></Field>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <Field label="Use-By Date" hint="Alerts at 2wk, 1wk, 2 days, day of"><input style={IS} type="date" value={f.useByDate} onChange={e => s("useByDate", e.target.value)} /></Field>
        <Field label="Quantity (optional)"><input style={IS} placeholder="e.g. 12 units" value={f.quantity} onChange={e => s("quantity", e.target.value)} /></Field>
      </div>
      <LocationPicker aisle={f.aisle} bay={f.bay} onAisleChange={v => s("aisle", v)} onBayChange={v => s("bay", v)} numAisles={numAisles} numBays={numBays} depts={depts} />
      <Field label="Supplier (optional)"><select style={IS} value={f.supplierId} onChange={e => s("supplierId", e.target.value)}><option value="">— None —</option>{suppliers.map(sup => <option key={sup.id} value={sup.id}>{sup.name}</option>)}</select></Field>
      <Field label="Notes (optional)"><textarea style={{ ...IS, resize: "vertical", minHeight: 60 }} value={f.notes} onChange={e => s("notes", e.target.value)} /></Field>
      <div style={{ display: "flex", gap: 10 }}>
        <button onClick={onClose} style={BS}>Cancel</button>
        <button onClick={async () => { if (!canSave) return; setSaving(true); await onSave(f); setSaving(false); }} disabled={!canSave || saving} style={{ ...BP, display: "flex", alignItems: "center", gap: 8, opacity: canSave ? 1 : 0.5 }}>{saving ? <Spin /> : "Add Item"}</button>
      </div>
    </Modal>
  );
}

function CreditForm({ date, type, onSave, onClose }) {
  const meta = CREDIT_TYPE_META[type];
  const [f, setF] = useState({ description: "", quantity: "", value: "", dateRaised: date, refNumber: "", notes: "" });
  const [saving, setSaving] = useState(false); const s = (k, v) => setF(p => ({ ...p, [k]: v }));
  return (
    <Modal title={`Add ${meta.label} Credit`} onClose={onClose} width={480}>
      <Field label="Product Description"><input style={IS} placeholder="e.g. Pauls Milk 2L x6" value={f.description} onChange={e => s("description", e.target.value)} /></Field>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <Field label="Quantity"><input style={IS} placeholder="e.g. 4 units" value={f.quantity} onChange={e => s("quantity", e.target.value)} /></Field>
        <Field label="Dollar Value ($)"><input style={IS} type="number" step="0.01" placeholder="0.00" value={f.value} onChange={e => s("value", e.target.value)} /></Field>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <Field label="Date Raised"><input style={IS} type="date" value={f.dateRaised} onChange={e => s("dateRaised", e.target.value)} /></Field>
        <Field label="Ref / Claim Number (optional)"><input style={IS} placeholder="e.g. CR-1234" value={f.refNumber} onChange={e => s("refNumber", e.target.value)} /></Field>
      </div>
      <Field label="Notes (optional)"><textarea style={{ ...IS, resize: "vertical", minHeight: 60 }} value={f.notes} onChange={e => s("notes", e.target.value)} /></Field>
      <div style={{ display: "flex", gap: 10 }}>
        <button onClick={onClose} style={BS}>Cancel</button>
        <button onClick={async () => { if (!f.description) return; setSaving(true); await onSave(f); setSaving(false); }} disabled={!f.description || saving} style={{ ...BP, display: "flex", alignItems: "center", gap: 8 }}>{saving ? <Spin /> : `Add ${meta.label} Credit`}</button>
      </div>
    </Modal>
  );
}

function SupplierForm({ supplier, onSave, onClose }) {
  const [f, setF] = useState(supplier || { name: "", contact: "", phone: "", visitDay: "Monday", deliveryDay: "", frequency: "weekly" });
  const [saving, setSaving] = useState(false);
  const s = (k, v) => setF(p => ({ ...p, [k]: v }));
  const canSave = f.name.trim().length > 0;
  const hasContacts = "contacts" in navigator && "ContactsManager" in window;
  const [cardLoading, setCardLoading] = useState(false);
  const [cardMessage, setCardMessage] = useState("");
  const [cardText, setCardText] = useState("");
  const [cardPreview, setCardPreview] = useState("");
  const cameraRef = useRef(); const uploadRef = useRef(); const scanId = useRef(0);
  const workerRef = useRef(null); const previewUrl = useRef("");
  // The reader is created once, on first use, and reused for later cards.
  const getWorker = () => {
    if (!workerRef.current) {
      workerRef.current = createOcrWorker();
      workerRef.current.catch(() => { workerRef.current = null; });
    }
    return workerRef.current;
  };
  useEffect(() => () => {
    scanId.current++;
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    workerRef.current?.then(w => w.terminate()).catch(() => {});
  }, []);
  const handleCard = async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = "";
    const currentScan = ++scanId.current;
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = URL.createObjectURL(file);
    setCardPreview(previewUrl.current); setCardText(""); setCardMessage("Reading the business card on this device…"); setCardLoading(true);
    try {
      // Let the preview paint before the heavy image work starts.
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const worker = await getWorker();
      const { text, fields } = await readBusinessCard(worker, file, { shouldStop: () => scanId.current !== currentScan });
      if (scanId.current !== currentScan) return;
      setCardText(text.slice(0, 800));
      // Fields the card gave an answer for replace what was there; the rest are left alone.
      setF(prev => ({ ...prev, name: fields.company || prev.name, contact: fields.rep || prev.contact, phone: fields.phone || prev.phone }));
      const found = [fields.company && "company name", fields.rep && "rep name", fields.phone && "phone number"].filter(Boolean);
      setCardMessage(found.length === 3 ? "Card read. Check the details before saving."
        : found.length ? `Found the ${found.join(", ")}. Check them and fill in the rest.`
        : "The card could not be read clearly. Retake the photo in good light, or enter the details manually.");
    } catch (error) {
      console.error("Business card reading failed:", error);
      if (scanId.current === currentScan) setCardMessage("Card reading was unavailable. You can still enter the details manually.");
    } finally {
      if (scanId.current === currentScan) setCardLoading(false);
    }
  };

  const importContact = async () => {
    try {
      const results = await navigator.contacts.select(["name", "tel"], { multiple: false });
      if (!results.length) return;
      const c = results[0];
      if (c.name?.[0])  s("contact", c.name[0]);
      if (c.tel?.[0])   s("phone",   c.tel[0].replace(/\s+/g, " ").trim());
    } catch {}
  };

  return (
    <Modal title={supplier ? "Edit Supplier" : "Add Supplier"} onClose={onClose}>
      {hasContacts && !supplier && (
        <button onClick={importContact} style={{ ...BS, width: "100%", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Icon d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 11l-4-4m0 4 4-4" size={15} />
          Import from Contacts
        </button>
      )}
      <Field label="Business card photo" hint="Fills in the company, rep and phone number. The card is read on your device; check the details before saving.">
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" disabled={cardLoading} onClick={() => { getWorker().catch(() => {}); cameraRef.current.click(); }} style={{ ...BS, display: "flex", alignItems: "center", gap: 6 }}><Icon d={IC.cam} size={14} /> Take photo</button>
          <button type="button" disabled={cardLoading} onClick={() => { getWorker().catch(() => {}); uploadRef.current.click(); }} style={BS}>Upload image</button>
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={handleCard} />
          <input ref={uploadRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleCard} />
        </div>
        {cardPreview && <img src={cardPreview} alt="Selected business card" style={{ display: "block", marginTop: 10, width: "100%", height: 140, objectFit: "contain", background: "var(--ib)", borderRadius: 8 }} />}
        {cardMessage && <div role="status" style={{ fontSize: 12, color: cardLoading ? "var(--t2)" : "var(--positive)", marginTop: 8 }}>{cardMessage}</div>}
        {cardText && <details style={{ marginTop: 8, color: "var(--t2)", fontSize: 12 }}><summary>Show recognised text</summary><div style={{ whiteSpace: "pre-wrap", overflow: "auto", maxHeight: 140, marginTop: 6, padding: 8, background: "var(--ib)", borderRadius: 6 }}>{cardText}</div></details>}
      </Field>
      <Field label="Company / Supplier Name"><input style={IS} placeholder="e.g. Patties Foods" value={f.name} onChange={e => s("name", e.target.value)} /></Field>
      <Field label="Rep Name (optional)"><input style={IS} placeholder="e.g. Mark Reynolds" value={f.contact} onChange={e => s("contact", e.target.value)} /></Field>
      <Field label="Phone (optional)"><input style={IS} placeholder="e.g. 0412 000 111" value={f.phone} onChange={e => s("phone", e.target.value)} /></Field>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 14 }}>
        <Field label="Visit Day"><select style={IS} value={f.visitDay} onChange={e => s("visitDay", e.target.value)}>{DAYS.map(d => <option key={d}>{d}</option>)}</select></Field>
        <Field label="Delivery Day (optional)"><select style={IS} value={f.deliveryDay || ""} onChange={e => s("deliveryDay", e.target.value)}><option value="">— None —</option>{DAYS.map(d => <option key={d}>{d}</option>)}</select></Field>
        <Field label="Frequency"><select style={IS} value={f.frequency} onChange={e => s("frequency", e.target.value)}>{FREQS.map(fr => <option key={fr} value={fr}>{fr.charAt(0).toUpperCase()+fr.slice(1)}</option>)}</select></Field>
      </div>
      <div style={{ display: "flex", gap: 10 }}>
        <button onClick={onClose} style={BS}>Cancel</button>
        <button onClick={async () => { if (!canSave) return; setSaving(true); await onSave(f); setSaving(false); }} disabled={!canSave || saving} style={{ ...BP, display: "flex", alignItems: "center", gap: 8, opacity: canSave ? 1 : 0.5 }}>{saving ? <Spin /> : "Save Supplier"}</button>
      </div>
    </Modal>
  );
}

function ResolveModal({ gapId, status, onConfirm, onClose }) {
  const [date, setDate] = useState("");
  if (status !== "unavailable") { onConfirm(gapId, status, null); return null; }
  return (
    <Modal title="Mark as Unavailable" onClose={onClose} width={400}>
      <p style={{ color: "var(--t2)", fontSize: 14, marginBottom: 20 }}>When does the rep expect this back in stock? (optional)</p>
      <Field label="Expected Back-In-Stock Date"><input style={IS} type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      <div style={{ display: "flex", gap: 10 }}><button onClick={onClose} style={BS}>Cancel</button><button onClick={() => onConfirm(gapId, "unavailable", date||null)} style={BP}>Confirm</button></div>
    </Modal>
  );
}

// ─── THEFT CHARTS ─────────────────────────────────────────────────────────────
function WeeklyBarChart({ data }) {
  const DAY_LABELS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const maxVal = Math.max(...data, 1);
  const maxIdx = data.indexOf(Math.max(...data));
  const todayDow = new Date().getDay();
  const W = 420, H = 110, padL = 26, padB = 20, padT = 10;
  const chartH = H - padB - padT;
  const slotW = (W - padL - 8) / 7;
  const bw = slotW * 0.65;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", display: "block" }}>
      {[0.5, 1].map((f, i) => (
        <line key={i} x1={padL} y1={padT + chartH * (1 - f)} x2={W - 4} y2={padT + chartH * (1 - f)} stroke="var(--b)" strokeWidth="0.5" />
      ))}
      {data.map((v, i) => {
        const cx = padL + i * slotW + slotW / 2;
        const bh = v === 0 ? 0 : Math.max(3, (v / maxVal) * chartH);
        const y = padT + chartH - bh;
        const isMax = i === maxIdx && v > 0;
        const isToday = i === todayDow;
        return (
          <g key={i}>
            <rect x={cx - bw / 2} y={y} width={bw} height={bh} rx="3" fill={isMax ? "var(--orange)" : "var(--a)"} opacity={isToday ? 1 : 0.7} />
            {v > 0 && <text x={cx} y={y - 3} fill={isMax ? "var(--orange)" : "var(--tm)"} fontSize="7" textAnchor="middle">{v}</text>}
            <text x={cx} y={H - 3} fill={isToday ? "var(--t2)" : "var(--tm)"} fontSize="8" textAnchor="middle" fontWeight={isToday ? "700" : "400"}>{DAY_LABELS[i]}</text>
          </g>
        );
      })}
    </svg>
  );
}

function MonthlyTotalsChart({ weeks }) {
  const maxVal = Math.max(...weeks.map(w => w.total), 1);
  const W = 400, H = 110, padL = 26, padB = 20, padT = 10;
  const chartH = H - padB - padT;
  const slotW = (W - padL - 8) / Math.max(weeks.length, 1);
  const bw = slotW * 0.55;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", display: "block" }}>
      {[0.5, 1].map((f, i) => (
        <line key={i} x1={padL} y1={padT + chartH * (1 - f)} x2={W - 4} y2={padT + chartH * (1 - f)} stroke="var(--b)" strokeWidth="0.5" />
      ))}
      {weeks.map(({ total, isPartial }, i) => {
        const cx = padL + i * slotW + slotW / 2;
        const bh = total === 0 ? 0 : Math.max(3, (total / maxVal) * chartH);
        const y = padT + chartH - bh;
        return (
          <g key={i}>
            <rect x={cx - bw / 2} y={y} width={bw} height={bh} rx="4" fill="var(--a)" opacity={isPartial ? 0.4 : 0.75} />
            {total > 0 && <text x={cx} y={y - 3} fill="var(--tm)" fontSize="7" textAnchor="middle">{total}</text>}
            <text x={cx} y={H - 3} fill="var(--tm)" fontSize="8" textAnchor="middle">Wk {i + 1}{isPartial ? " ▸" : ""}</text>
          </g>
        );
      })}
    </svg>
  );
}

function MonthlyBreakdownChart({ data }) {
  const DAY_LABELS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const OPACITIES = [0.4, 0.55, 0.7, 0.85, 1.0];
  const activeWeeks = data.filter(wk => wk.some(v => v > 0)).length;
  const maxVal = Math.max(...data.flat(), 1);
  const W = 420, H = 110, padL = 26, padB = 20, padT = 10;
  const chartH = H - padB - padT;
  const daySlotW = (W - padL - 8) / 7;
  const barW = Math.max(4, (daySlotW * 0.75) / Math.max(activeWeeks, 1));
  const barGap = 1.5;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", display: "block" }}>
      {[0.5, 1].map((f, i) => (
        <line key={i} x1={padL} y1={padT + chartH * (1 - f)} x2={W - 4} y2={padT + chartH * (1 - f)} stroke="var(--b)" strokeWidth="0.5" />
      ))}
      {DAY_LABELS.map((day, dow) => {
        const dayStart = padL + dow * daySlotW + daySlotW * 0.1;
        return (
          <g key={dow}>
            {data.map((wkData, wkIdx) => {
              const v = wkData[dow];
              if (v === 0) return null;
              const bh = Math.max(3, (v / maxVal) * chartH);
              const y = padT + chartH - bh;
              const x = dayStart + wkIdx * (barW + barGap);
              return <rect key={wkIdx} x={x} y={y} width={barW} height={bh} rx="2" fill="var(--a)" opacity={OPACITIES[wkIdx] ?? 1} />;
            })}
            <text x={padL + dow * daySlotW + daySlotW / 2} y={H - 3} fill="var(--tm)" fontSize="8" textAnchor="middle">{day}</text>
          </g>
        );
      })}
    </svg>
  );
}

function TheftPrintReport({ incidents, items, locations }) {
  const itemMap = Object.fromEntries(items.map(i => [i.id, i.name]));
  const locMap  = Object.fromEntries(locations.map(l => [l.id, l.name]));
  const totalQty = incidents.reduce((s, i) => s + (i.quantity || 0), 0);
  const itemCounts = {};
  incidents.forEach(inc => { itemCounts[inc.itemId] = (itemCounts[inc.itemId] || 0) + 1; });
  const topItemId  = Object.entries(itemCounts).sort((a, b) => b[1] - a[1])[0]?.[0];
  const locCounts  = {};
  incidents.forEach(inc => { if (inc.foundAtId) locCounts[inc.foundAtId] = (locCounts[inc.foundAtId] || 0) + 1; });
  const topLocId   = Object.entries(locCounts).sort((a, b) => b[1] - a[1])[0]?.[0];

  const itemStats = items.map(item => {
    const incs = incidents.filter(i => i.itemId === item.id);
    return { ...item, count: incs.length, lastDate: incs[0]?.incidentDate };
  }).filter(i => i.count > 0).sort((a, b) => b.count - a.count);

  return (
    <div id="theft-print-report" style={{ display: "none", padding: 20, color: "#000", fontFamily: "sans-serif" }}>
      <h1 style={{ fontSize: 18, marginBottom: 4 }}>ShelfAlert — Theft Report</h1>
      <div style={{ fontSize: 12, color: "#555", marginBottom: 16 }}>Generated {new Date().toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" })}</div>

      <div style={{ marginBottom: 20 }}>
        <span className="print-stat"><strong>{incidents.length}</strong><br /><small>Total Incidents</small></span>
        <span className="print-stat"><strong>{totalQty}</strong><br /><small>Total Quantity</small></span>
        {topItemId && <span className="print-stat"><strong>{itemMap[topItemId]}</strong><br /><small>Top Item ({itemCounts[topItemId]} incidents)</small></span>}
        {topLocId  && <span className="print-stat"><strong>{locMap[topLocId]}</strong><br /><small>Top Location ({locCounts[topLocId]} reports)</small></span>}
      </div>

      {itemStats.length > 0 && (
        <>
          <h2 style={{ fontSize: 14, marginBottom: 8, borderBottom: "1px solid #ccc", paddingBottom: 4 }}>Items Summary</h2>
          <table style={{ marginBottom: 20 }}>
            <thead><tr><th>Item</th><th>Incidents</th><th>Last Seen</th><th>Status</th></tr></thead>
            <tbody>
              {itemStats.map(i => (
                <tr key={i.id}><td>{i.name}</td><td>{i.count}</td><td>{i.lastDate ? fmtDate(i.lastDate) : "—"}</td><td>{i.resolved ? "Resolved" : "Active"}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {incidents.length > 0 && (
        <>
          <h2 style={{ fontSize: 14, marginBottom: 8, borderBottom: "1px solid #ccc", paddingBottom: 4 }}>Incident Log</h2>
          <table>
            <thead><tr><th>Date</th><th>Item</th><th>Qty</th><th>Shelf</th><th>Found At</th><th>Notes</th><th>Logged By</th></tr></thead>
            <tbody>
              {incidents.map(inc => (
                <tr key={inc.id}>
                  <td>{inc.incidentDate}</td>
                  <td>{itemMap[inc.itemId] ?? ""}</td>
                  <td>{inc.quantity}</td>
                  <td>{inc.shelfAisle ? (inc.shelfBay ? `${inc.shelfAisle}·${inc.shelfBay}` : inc.shelfAisle) : ""}</td>
                  <td>{inc.foundAtId ? (locMap[inc.foundAtId] ?? "") : ""}</td>
                  <td>{inc.notes ?? ""}</td>
                  <td>{inc.loggedBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

function TheftItemsTab({ itemStats, locations, locReportCounts, onToggleResolved, onAddItem, onAddLocation, onDeleteLocation }) {
  const [newItemName, setNewItemName] = useState("");
  const [addingItem, setAddingItem]   = useState(false);
  const [newLocName, setNewLocName]   = useState("");
  const [addingLoc, setAddingLoc]     = useState(false);

  const handleAddItem = async () => {
    if (!newItemName.trim()) return;
    await onAddItem(newItemName.trim());
    setNewItemName(""); setAddingItem(false);
  };

  const handleAddLoc = async () => {
    if (!newLocName.trim()) return;
    await onAddLocation(newLocName.trim());
    setNewLocName(""); setAddingLoc(false);
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <h3 style={{ fontFamily: "var(--fd)", fontSize: 13, color: "var(--tm)", textTransform: "uppercase", letterSpacing: 2 }}>Tracked Items</h3>
        <button onClick={() => setAddingItem(true)} style={{ ...BP, padding: "5px 12px", fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}><Icon d={IC.plus} size={13} /> Add Item</button>
      </div>

      {addingItem && (
        <div style={{ background: "var(--ib)", border: "1px solid var(--a)", borderRadius: 10, padding: "12px 14px", marginBottom: 10, display: "flex", gap: 8 }}>
          <input style={{ ...IS, flex: 1 }} placeholder="Item name e.g. Gillette Fusion Blades" autoFocus value={newItemName} onChange={e => setNewItemName(e.target.value)} onKeyDown={e => e.key === "Enter" && handleAddItem()} />
          <button onClick={handleAddItem} disabled={!newItemName.trim()} style={{ ...BP, padding: "5px 14px", fontSize: 12 }}>Add</button>
          <button onClick={() => { setAddingItem(false); setNewItemName(""); }} style={{ ...BS, padding: "5px 10px", fontSize: 12 }}><Icon d={IC.x} size={14} /></button>
        </div>
      )}

      {itemStats.length === 0 && !addingItem && (
        <div style={{ color: "var(--tm)", fontSize: 13, padding: "16px 0" }}>No items tracked yet — add your first one above.</div>
      )}

      {itemStats.map(item => (
        <div key={item.id} style={{ background: "var(--c)", border: `1px solid ${item.resolved ? "var(--positive-border)" : "var(--b)"}`, borderRadius: 10, padding: "12px 14px", marginBottom: 8, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, opacity: item.resolved ? 0.8 : 1 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, color: item.resolved ? "var(--positive)" : "var(--t1)", marginBottom: 2 }}>{item.name}</div>
            <div style={{ fontSize: 11, color: "var(--tm)" }}>
              {item.count} incident{item.count !== 1 ? "s" : ""} total
              {item.lastDate && ` · Last: ${fmtDate(item.lastDate)}`}
              {item.topAisle && ` · Aisle ${item.topAisle}`}
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
            <span style={{ background: item.resolved ? "var(--positive-bg)" : "var(--info-bg)", color: item.resolved ? "var(--positive)" : "var(--info)", border: `1px solid ${item.resolved ? "var(--positive-border)" : "var(--info-border)"}`, padding: "2px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700, textTransform: "uppercase", fontFamily: "var(--fm)", whiteSpace: "nowrap" }}>
              {item.resolved ? "Resolved" : "Active"}
            </span>
            <button onClick={() => onToggleResolved(item.id, !item.resolved)} style={{ ...BS, padding: "4px 10px", fontSize: 11 }}>
              {item.resolved ? "Reopen" : "Mark Resolved"}
            </button>
          </div>
        </div>
      ))}

      <div style={{ borderTop: "1px solid var(--b)", margin: "24px 0 18px" }} />

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <h3 style={{ fontFamily: "var(--fd)", fontSize: 13, color: "var(--tm)", textTransform: "uppercase", letterSpacing: 2 }}>Found At Locations</h3>
        <button onClick={() => setAddingLoc(true)} style={{ ...BP, padding: "5px 12px", fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}><Icon d={IC.plus} size={13} /> Add Location</button>
      </div>

      {addingLoc && (
        <div style={{ background: "var(--ib)", border: "1px solid var(--a)", borderRadius: 10, padding: "12px 14px", marginBottom: 12, display: "flex", gap: 8 }}>
          <input style={{ ...IS, flex: 1 }} placeholder="Location name e.g. Near Register" autoFocus value={newLocName} onChange={e => setNewLocName(e.target.value)} onKeyDown={e => e.key === "Enter" && handleAddLoc()} />
          <button onClick={handleAddLoc} disabled={!newLocName.trim()} style={{ ...BP, padding: "5px 14px", fontSize: 12 }}>Add</button>
          <button onClick={() => { setAddingLoc(false); setNewLocName(""); }} style={{ ...BS, padding: "5px 10px", fontSize: 12 }}><Icon d={IC.x} size={14} /></button>
        </div>
      )}

      {locations.length === 0 && !addingLoc && (
        <div style={{ color: "var(--tm)", fontSize: 13, padding: "8px 0" }}>No locations yet — add your first one above.</div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {locations.map(loc => (
          <div key={loc.id} style={{ background: "var(--c)", border: "1px solid var(--b)", borderRadius: 8, padding: "6px 12px", display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "var(--t2)" }}>
            {loc.name}
            <span style={{ fontSize: 10, color: "var(--tm)" }}>{locReportCounts[loc.id] || 0} reports</span>
            <button onClick={() => {
              if (locReportCounts[loc.id]) { alert(`Cannot delete "${loc.name}" — it has ${locReportCounts[loc.id]} report(s) linked to it.`); return; }
              onDeleteLocation(loc.id);
            }} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--tm)", padding: "0 2px", fontSize: 14, lineHeight: 1 }}><Icon d={IC.x} size={14} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

function TheftChartsTab({ incidents, metric, setMetric, monthTab, setMonthTab }) {
  const weeklyData    = getWeeklyData(incidents, metric);
  const monthlyTotals = getMonthlyWeeklyTotals(incidents, metric);
  const monthlyBreakdown = getMonthlyDayBreakdown(incidents, metric);

  const now = new Date();
  const DAY_NAMES = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  const weekStart = (() => { const d = new Date(now); d.setHours(0,0,0,0); d.setDate(d.getDate()-d.getDay()); return d; })();
  const weekEnd   = new Date(weekStart); weekEnd.setDate(weekStart.getDate()+6);
  const fmtShort  = d => d.toLocaleDateString("en-AU", { day: "numeric", month: "short" });

  const todayTotal = weeklyData[now.getDay()];
  const maxDay     = weeklyData.indexOf(Math.max(...weeklyData));

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", marginBottom: 16, gap: 8 }}>
        <span style={{ fontSize: 11, color: "var(--tm)", textTransform: "uppercase", letterSpacing: 1 }}>Show:</span>
        <div style={{ display: "flex", border: "1px solid var(--b)", borderRadius: 7, overflow: "hidden", fontSize: 12, fontWeight: 700 }}>
          {[["incidents","Incidents"],["quantity","Quantity"]].map(([val, label]) => (
            <button key={val} onClick={() => setMetric(val)} style={{ padding: "5px 14px", background: metric === val ? "var(--a)" : "transparent", color: metric === val ? "var(--on-a)" : "var(--tm)", border: "none", cursor: "pointer", fontFamily: "var(--fb)", fontWeight: 700, fontSize: 12, transition: "background .15s" }}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <Card style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
          <div style={{ fontWeight: 700, color: "var(--t1)" }}>This Week</div>
          <div style={{ fontSize: 11, color: "var(--tm)" }}>{fmtShort(weekStart)} – {fmtShort(weekEnd)}</div>
        </div>
        <WeeklyBarChart data={weeklyData} />
        {todayTotal > 0 && (
          <div style={{ fontSize: 11, color: "var(--tm)", marginTop: 6, textAlign: "center" }}>
            Today is {DAY_NAMES[now.getDay()]} — {todayTotal} {metric === "quantity" ? "units" : "incident"}{todayTotal !== 1 ? "s" : ""} so far
            {weeklyData[maxDay] === todayTotal && todayTotal > 0 ? " — highest day this week" : ""}
          </div>
        )}
        {weeklyData.every(v => v === 0) && <div style={{ fontSize: 12, color: "var(--tm)", textAlign: "center", marginTop: 6 }}>No incidents this week yet.</div>}
      </Card>

      <Card>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
          <div style={{ fontWeight: 700, color: "var(--t1)" }}>{now.toLocaleDateString("en-AU", { month: "long", year: "numeric" })}</div>
          <div style={{ display: "flex", gap: 6 }}>
            {[["totals","Weekly Totals"],["breakdown","Day Breakdown"]].map(([val, label]) => (
              <button key={val} onClick={() => setMonthTab(val)} style={{ padding: "4px 10px", background: monthTab === val ? "var(--a)" : "transparent", color: monthTab === val ? "var(--on-a)" : "var(--tm)", border: `1px solid ${monthTab === val ? "var(--a)" : "var(--b)"}`, borderRadius: 6, fontSize: 11, fontWeight: 700, cursor: "pointer", fontFamily: "var(--fb)" }}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {monthTab === "totals" && <MonthlyTotalsChart weeks={monthlyTotals} />}
        {monthTab === "breakdown" && <MonthlyBreakdownChart data={monthlyBreakdown} />}
        {monthlyTotals.every(w => w.total === 0) && <div style={{ fontSize: 12, color: "var(--tm)", textAlign: "center", marginTop: 6 }}>No incidents this month yet.</div>}
        {monthTab === "breakdown" && (
          <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 8 }}>Each bar cluster is a day of the week — bars represent Week 1 (lightest) through Week {monthlyTotals.length} (darkest).</div>
        )}
      </Card>
    </div>
  );
}

function TheftIncidentForm({ today, items, locations, numAisles, numBays, depts, session, onSave, onClose }) {
  const [search, setSearch]         = useState("");
  const [selectedItem, setSelected] = useState(null);
  const [showDrop, setShowDrop]     = useState(false);
  const [qty, setQty]               = useState("1");
  const [date, setDate]             = useState(today);
  const [aisle, setAisle]           = useState("");
  const [bay, setBay]               = useState("");
  const [locSearch, setLocSearch]   = useState("");
  const [selectedLoc, setSelectedLoc] = useState(null);
  const [showLocDrop, setShowLocDrop] = useState(false);
  const [notes, setNotes]           = useState("");
  const [saving, setSaving]         = useState(false);
  const inputRef = useRef();

  const aisleOpts = buildAisleOptions(numAisles, depts);
  const bayOpts   = buildBayOptions(numBays);

  const filteredItems = items.filter(i => i.name.toLowerCase().includes(search.toLowerCase()));
  const showAddNew    = search.trim() && !items.find(i => i.name.toLowerCase() === search.trim().toLowerCase());
  const filteredLocs  = locations.filter(l => l.name.toLowerCase().includes(locSearch.toLowerCase()));
  const showAddNewLoc = locSearch.trim() && !locations.find(l => l.name.toLowerCase() === locSearch.trim().toLowerCase());

  const selectItem = (item) => { setSelected(item); setSearch(item.name); setShowDrop(false); };
  const selectLoc  = (loc)  => { setSelectedLoc(loc); setLocSearch(loc.name); setShowLocDrop(false); };

  const handleSave = async () => {
    if (!selectedItem || !qty) return;
    setSaving(true);
    const saved = await onSave({
      selectedItem, qty: parseInt(qty) || 1, date, aisle, bay, selectedLoc: selectedLoc || null, notes, loggedBy: session.displayName,
    });
    setSaving(false);
    if (saved) onClose();
  };

  return (
    <Modal title="Log Theft Incident" onClose={onClose}>
      <Field label="Item">
        <div style={{ position: "relative" }}>
          <input ref={inputRef} style={IS} aria-label="Item" placeholder="Search or add item..." value={search}
            onChange={e => { setSearch(e.target.value.toUpperCase()); setSelected(null); setShowDrop(true); }}
            onFocus={() => setShowDrop(true)} />
          {showDrop && (search || filteredItems.length > 0) && (
            <div style={{ position: "absolute", top: "100%", left: 0, right: 0, background: "var(--s)", border: "1px solid var(--b)", borderTop: "none", borderRadius: "0 0 8px 8px", zIndex: 10, maxHeight: 200, overflowY: "auto" }}>
              {filteredItems.map(i => (
                <div key={i.id} onClick={() => selectItem(i)} style={{ padding: "8px 12px", cursor: "pointer", color: "var(--t2)", fontSize: 13 }}
                  onMouseEnter={e => e.currentTarget.style.background = "var(--c)"}
                  onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                  {i.name}
                </div>
              ))}
              {showAddNew && (
                <div onClick={() => selectItem({ id: "new", name: search.trim() })} style={{ padding: "8px 12px", cursor: "pointer", color: "var(--a)", fontSize: 13, borderTop: filteredItems.length ? "1px solid var(--b)" : "none" }}>
                  + Add "{search.trim()}" as new item
                </div>
              )}
              {!filteredItems.length && !showAddNew && (
                <div style={{ padding: "8px 12px", color: "var(--tm)", fontSize: 12 }}>No items found</div>
              )}
            </div>
          )}
        </div>
      </Field>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <Field label="Quantity"><input style={IS} type="number" min="1" value={qty} onChange={e => setQty(e.target.value)} /></Field>
        <Field label="Date Found"><input style={IS} type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      </div>

      <Field label="Shelf Location (where item came from)" hint="Optional">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <select style={IS} value={aisle} onChange={e => { setAisle(e.target.value); setBay(""); }}>
            <option value="">Aisle / Dept</option>
            {aisleOpts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <select style={IS} value={bay} onChange={e => setBay(e.target.value)} disabled={!aisle}>
            <option value="">Bay</option>
            {bayOpts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </Field>

      <Field label="Found At" hint="Optional — where theft was detected">
        <div style={{ position: "relative" }}>
          <input style={IS} aria-label="Found at" placeholder="Search or add location..." value={locSearch}
            onChange={e => { setLocSearch(e.target.value); setSelectedLoc(null); setShowLocDrop(true); }}
            onFocus={() => setShowLocDrop(true)} />
          {showLocDrop && (locSearch || filteredLocs.length > 0) && (
            <div style={{ position: "absolute", top: "100%", left: 0, right: 0, background: "var(--s)", border: "1px solid var(--b)", borderTop: "none", borderRadius: "0 0 8px 8px", zIndex: 10, maxHeight: 200, overflowY: "auto" }}>
              {filteredLocs.map(l => (
                <div key={l.id} onClick={() => selectLoc(l)} style={{ padding: "8px 12px", cursor: "pointer", color: "var(--t2)", fontSize: 13 }}
                  onMouseEnter={e => e.currentTarget.style.background = "var(--c)"}
                  onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                  {l.name}
                </div>
              ))}
              {showAddNewLoc && (
                <div onClick={() => selectLoc({ id: "new", name: locSearch.trim() })} style={{ padding: "8px 12px", cursor: "pointer", color: "var(--a)", fontSize: 13, borderTop: filteredLocs.length ? "1px solid var(--b)" : "none" }}>
                  + Add "{locSearch.trim()}" as new location
                </div>
              )}
              {!filteredLocs.length && !showAddNewLoc && (
                <div style={{ padding: "8px 12px", color: "var(--tm)", fontSize: 12 }}>No locations found</div>
              )}
            </div>
          )}
        </div>
      </Field>

      <Field label="Notes"><textarea style={{ ...IS, height: 72, resize: "vertical" }} placeholder="Optional notes..." value={notes} onChange={e => setNotes(e.target.value)} /></Field>

      <div style={{ display: "flex", gap: 10 }}>
        <button onClick={handleSave} disabled={!selectedItem || saving} style={{ ...BP, flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          {saving ? <Spin /> : "Log Incident"}
        </button>
        <button onClick={onClose} style={BS}>Cancel</button>
      </div>
    </Modal>
  );
}

function TheftIncidentsList({ incidents, itemMap, locMap, itemResolvedMap, items, locations,
  statusFilter, setStatusFilter, itemFilter, setItemFilter,
  locationFilter, setLocationFilter, search, setSearch, onDelete }) {
  const [toRemove, setToRemove] = useState(null);
  const fmtShelf = (aisle, bay) => aisle ? (bay ? `${aisle} · Bay ${bay}` : aisle) : "";
  return (
    <div>
      <div className="list-toolbar"><ListSearch label="Search incidents" placeholder="Search items, locations or notes" value={search} onChange={setSearch} /></div>
      <div className="incident-filters">
        {["all","active","resolved"].map(f => (
          <button key={f} onClick={() => setStatusFilter(f)} style={{ ...BS, padding: "5px 14px", fontSize: 12, borderColor: statusFilter === f ? "var(--a)" : "var(--b)", color: statusFilter === f ? "var(--a)" : "var(--tm)" }}>
            {f === "all" ? "All" : f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
        <select aria-label="Filter by item" value={itemFilter} onChange={e => setItemFilter(e.target.value)} style={{ ...IS, width: "auto", padding: "5px 10px", fontSize: 12, marginLeft: 8 }}>
          <option value="">All items</option>
          {items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
        <select aria-label="Filter by location" value={locationFilter} onChange={e => setLocationFilter(e.target.value)} style={{ ...IS, width: "auto", padding: "5px 10px", fontSize: 12 }}>
          <option value="">All locations</option>
          {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10, gap: 8 }}>
        <button onClick={() => {
          const itemMap2 = Object.fromEntries(items.map(i => [i.id, i.name]));
          const locMap2  = Object.fromEntries(locations.map(l => [l.id, l.name]));
          const csv = generateTheftCSV(incidents, itemMap2, locMap2);
          downloadTheftCSV(csv, `shelfalert-theft-${new Date().toISOString().slice(0, 10)}.csv`);
        }} style={{ ...BS, padding: "5px 14px", fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
          <Icon d={IC.dl} size={13} /> Export CSV
        </button>
        <button onClick={() => {
          const prev = document.title;
          document.title = `ShelfAlert Theft Report — ${new Date().toLocaleDateString("en-AU")}`;
          window.print();
          document.title = prev;
        }} style={{ ...BS, padding: "5px 14px", fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
          <Icon d={IC.report} size={13} /> Export PDF
        </button>
      </div>

      <div className="list-count">{incidents.length} {incidents.length === 1 ? "incident" : "incidents"}</div>
      {incidents.length === 0 && (
        <div style={{ color: "var(--tm)", fontSize: 13, padding: "32px 0", textAlign: "center" }}>No incidents match the current filters.</div>
      )}

      {toRemove && <Confirmation title="Delete incident?" action="Delete incident" onClose={() => setToRemove(null)}
        onConfirm={() => onDelete(toRemove.id)}>Remove the incident for {itemMap[toRemove.itemId] || "this item"} from the log and reports?</Confirmation>}
      {incidents.map(inc => {
        const resolved = itemResolvedMap[inc.itemId];
        return (
          <Card key={inc.id} style={{ marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, color: "var(--t1)", marginBottom: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {itemMap[inc.itemId] || "Unknown item"}
                </div>
                <div style={{ fontSize: 12, color: "var(--tm)" }}>
                  Qty: {inc.quantity}
                  {fmtShelf(inc.shelfAisle, inc.shelfBay) && ` · ${fmtShelf(inc.shelfAisle, inc.shelfBay)}`}
                  {inc.foundAtId && locMap[inc.foundAtId] && ` → ${locMap[inc.foundAtId]}`}
                  {inc.incidentDate && ` · ${fmtDate(inc.incidentDate)}`}
                </div>
                {inc.notes && <div style={{ fontSize: 11, color: "var(--t2)", background: "var(--ib)", borderRadius: 6, padding: "4px 8px", marginTop: 4 }}>"{inc.notes}"</div>}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                <span style={{ background: resolved ? "var(--positive-bg)" : "var(--info-bg)", color: resolved ? "var(--positive)" : "var(--info)", border: `1px solid ${resolved ? "var(--positive-border)" : "var(--info-border)"}`, padding: "2px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", fontFamily: "var(--fm)", whiteSpace: "nowrap" }}>
                  {resolved ? "Resolved" : "Active"}
                </span>
                <button aria-label="Delete incident" onClick={() => setToRemove(inc)} style={{ ...BD, padding: "4px 10px", fontSize: 11 }}>
                  <Icon d={IC.trash} size={13} />
                </button>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function HighTheftView({ incidents, items, locations, numAisles, numBays, depts, session,
  onShowForm, onAddIncident, onAddItem, onToggleResolved, onDeleteIncident, onAddLocation, onDeleteLocation }) {
  const [tab, setTab] = useState("incidents");
  const [metric, setMetric] = useState("incidents");
  const [monthTab, setMonthTab] = useState("totals");
  const [statusFilter, setStatusFilter] = useState("all");
  const [itemFilter, setItemFilter] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [search, setSearch] = useState("");

  const now = new Date();
  const weekStart = (() => { const d = new Date(now); d.setHours(0,0,0,0); d.setDate(d.getDate() - d.getDay()); return d; })();
  const weekEnd = new Date(weekStart); weekEnd.setDate(weekStart.getDate() + 7);
  const thisWeekCount = incidents.filter(inc => { const d = new Date(inc.incidentDate); return d >= weekStart && d < weekEnd; }).length;

  const activeItemIds = new Set(items.filter(i => !i.resolved).map(i => i.id));
  const itemCounts = {};
  incidents.forEach(inc => { if (activeItemIds.has(inc.itemId)) itemCounts[inc.itemId] = (itemCounts[inc.itemId] || 0) + 1; });
  const topItemId = Object.entries(itemCounts).sort((a, b) => b[1] - a[1])[0]?.[0];
  const topItem = items.find(i => i.id === topItemId);
  const resolvedCount = items.filter(i => i.resolved).length;

  const itemMap = Object.fromEntries(items.map(i => [i.id, i.name]));
  const locMap  = Object.fromEntries(locations.map(l => [l.id, l.name]));
  const itemResolvedMap = Object.fromEntries(items.map(i => [i.id, i.resolved]));
  const locReportCounts = {};
  incidents.forEach(inc => { if (inc.foundAtId) locReportCounts[inc.foundAtId] = (locReportCounts[inc.foundAtId] || 0) + 1; });

  const filtered = incidents.filter(inc => {
    if (statusFilter === "active"   && itemResolvedMap[inc.itemId])  return false;
    if (statusFilter === "resolved" && !itemResolvedMap[inc.itemId]) return false;
    if (itemFilter     && inc.itemId    !== itemFilter)     return false;
    if (locationFilter && inc.foundAtId !== locationFilter) return false;
    if (!matchesSearch(search, itemMap[inc.itemId], locMap[inc.foundAtId], inc.notes, inc.shelfAisle)) return false;
    return true;
  });

  const itemStats = items.map(item => {
    const incs = incidents.filter(inc => inc.itemId === item.id);
    const aisles = {};
    incs.forEach(inc => { if (inc.shelfAisle) aisles[inc.shelfAisle] = (aisles[inc.shelfAisle] || 0) + 1; });
    const topAisle = Object.entries(aisles).sort((a, b) => b[1] - a[1])[0]?.[0];
    return { ...item, count: incs.length, lastDate: incs[0]?.incidentDate, topAisle };
  }).sort((a, b) => b.count - a.count);

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
        <h2>Incident log</h2>
        <button onClick={onShowForm} style={{ ...BP, display: "flex", alignItems: "center", gap: 6 }}>
          <Icon d={IC.plus} size={14} /> Log Incident
        </button>
      </div>

      <div className="theft-stats" style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 12, marginBottom: 20 }}>
        <Card><div style={{ fontSize: 10, color: "var(--tm)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>This Week</div><div style={{ fontSize: 28, fontWeight: 700, color: "var(--t1)", lineHeight: 1 }}>{thisWeekCount}</div><div style={{ fontSize: 11, color: "var(--tm)", marginTop: 2 }}>incidents</div></Card>
        <Card><div style={{ fontSize: 10, color: "var(--tm)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Top Item</div><div style={{ fontSize: 14, fontWeight: 700, color: "var(--orange)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{topItem?.name || "—"}</div><div style={{ fontSize: 11, color: "var(--tm)", marginTop: 2 }}>{topItemId ? `${itemCounts[topItemId]} incidents` : "no data"}</div></Card>
        <Card><div style={{ fontSize: 10, color: "var(--tm)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Resolved</div><div style={{ fontSize: 28, fontWeight: 700, color: "var(--positive)", lineHeight: 1 }}>{resolvedCount}</div><div style={{ fontSize: 11, color: "var(--tm)", marginTop: 2 }}>items solved</div></Card>
      </div>

      <div style={{ display: "flex", gap: 2, marginBottom: 20, borderBottom: "1px solid var(--b)" }}>
        {[["incidents","Incidents"],["charts","Charts"],["items","Items & Locations"]].map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} style={{ background: "none", border: "none", borderBottom: tab === id ? "2px solid var(--a)" : "2px solid transparent", color: tab === id ? "var(--a)" : "var(--tm)", padding: "8px 16px", cursor: "pointer", fontSize: 13, fontFamily: "var(--fb)", fontWeight: tab === id ? 700 : 400, marginBottom: -1, transition: "color .15s" }}>
            {label}
          </button>
        ))}
      </div>

      {tab === "incidents" && <TheftIncidentsList incidents={filtered} itemMap={itemMap} locMap={locMap} itemResolvedMap={itemResolvedMap} items={items} locations={locations} statusFilter={statusFilter} setStatusFilter={setStatusFilter} itemFilter={itemFilter} setItemFilter={setItemFilter} locationFilter={locationFilter} setLocationFilter={setLocationFilter} search={search} setSearch={setSearch} onDelete={onDeleteIncident} />}
      {tab === "charts"    && <TheftChartsTab incidents={incidents} metric={metric} setMetric={setMetric} monthTab={monthTab} setMonthTab={setMonthTab} />}
      {tab === "items"     && <TheftItemsTab itemStats={itemStats} locations={locations} locReportCounts={locReportCounts} onToggleResolved={onToggleResolved} onAddItem={onAddItem} onAddLocation={onAddLocation} onDeleteLocation={onDeleteLocation} />}
      <TheftPrintReport incidents={filtered} items={items} locations={locations} />
    </div>
  );
}

// ─── NAV ──────────────────────────────────────────────────────────────────────
// ─── ROOT APP ─────────────────────────────────────────────────────────────────
export default function ShelfAlert() {
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem("shelfalert_theme") === "dark" ? "dark" : "light"; }
    catch { return "light"; }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("shelfalert_theme", theme); } catch {}
  }, [theme]);
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [view, setView] = useState("dashboard");
  const [filter, setFilter] = useState(null);
  const [focusCode, setFocusCode] = useState(null);
  const [removeSupplier, setRemoveSupplier] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [readyFor, setReadyFor] = useState(null);
  const request = useRef(0);
  const loadedEmail = useRef(null);
  const [suppliers, setSuppliers] = useState([]);
  const [focusSupId, setFocusSupId] = useState(null);
  const [gaps, setGaps] = useState([]);
  const [codeItems, setCodeItems] = useState([]);
  const [credits, setCredits] = useState([]);
  const [notifs, setNotifs] = useState([]);
  const [settings, setSettings] = useState({ id: null, storeName: "", storeEmail: "", timezone: "Australia/Perth", notifTime: "06:00", numAisles: 12, numBays: 20 });
  const [depts, setDepts] = useState([]);
  const [theftItems, setTheftItems] = useState([]);
  const [theftIncidents, setTheftIncidents] = useState([]);
  const [theftLocations, setTheftLocations] = useState([]);
  const [showTheftForm, setShowTheftForm] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showGapForm, setShowGapForm] = useState(false);
  const [showCodeForm, setShowCodeForm] = useState(false);
  const [showSupForm, setShowSupForm] = useState(false);
  const [editSup, setEditSup] = useState(null);
  const [resolveTarget, setResolveTarget] = useState(null);
  const [toast, setToast] = useState(null);
  const toast$ = (msg, type = "success") => setToast({ msg, type });

  const navigate = (page, initialFilter = null, focus = null) => {
    setView(page);
    setFilter(initialFilter);
    setFocusSupId(page === "suppliers" ? focus : null);
    setFocusCode(page === "code" ? focus : null);
    window.scrollTo(0,0);
  };
  const email = session?.email;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const clock = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(clock);
  }, []);

  const loadAll = useCallback(async () => {
    if (!email) return;
    const id = ++request.current;
    setDataLoading(true);
    setNow(new Date());
    let failed = false;
    const q = async (table, builder) => {
      try {
        const { data, error } = await builder;
        if (error) throw error;
        return data || [];
      } catch (e) { console.error(`${table} fetch error:`, e); failed = true; return null; }
    };
    try {
      const [rawGaps, rawSups, rawNotifs, rawSettings, rawCode, rawCredits, rawDepts, rawTheftItems, rawTheftIncidents, rawTheftLocations] = await Promise.all([
        q("gaps",             supabase.from("gaps").select("*").order("logged_at", { ascending: false })),
        q("suppliers",        supabase.from("suppliers").select("*").order("name")),
        q("notifications",    supabase.from("notifications").select("*").eq("read", false).order("created_at", { ascending: false }).limit(15)),
        q("store_settings",   supabase.from("store_settings").select("*").limit(1)),
        q("close_to_code",    supabase.from("close_to_code").select("*").order("use_by_date")),
        q("supplier_credits", supabase.from("supplier_credits").select("*").order("date_raised", { ascending: false })),
        q("departments",      supabase.from("departments").select("*").order("code")),
        q("theft_items",      supabase.from("theft_items").select("*").order("created_at")),
        q("theft_incidents",  supabase.from("theft_incidents").select("*").order("incident_date", { ascending: false })),
        q("theft_locations",  supabase.from("theft_locations").select("*").order("created_at")),
      ]);
      if (id !== request.current) return;
      setLoadError(failed);
      // Preserve the last known rows on a partial refresh, scoped to this account.
      const first = loadedEmail.current !== email;
      const apply = (rows, update, map) => {
        if (rows || first) update(map ? (rows || []).map(map) : rows || []);
      };
      apply(rawGaps, setGaps, mapGap);
      apply(rawSups, setSuppliers, mapSupplier);
      apply(rawNotifs, setNotifs);
      apply(rawCode, setCodeItems, mapCode);
      apply(rawCredits, setCredits, mapCredit);
      apply(rawDepts, setDepts, mapDept);
      apply(rawTheftItems, setTheftItems, mapTheftItem);
      apply(rawTheftIncidents, setTheftIncidents, mapTheftIncident);
      apply(rawTheftLocations, setTheftLocations, mapTheftLocation);
      if (rawSettings || first) setSettings(mapSettings(rawSettings?.[0] || {}));
      loadedEmail.current = email;
      setReadyFor(email);
    } catch (e) {
      console.error("loadAll error:", e);
      if (id === request.current) setLoadError(true);
    } finally {
      if (id === request.current) setDataLoading(false);
    }
  }, [email]);

  // Official Supabase auth listener — handles token refresh automatically
  useEffect(() => {
    // Get current session on mount and auto-load data
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      if (s) {
        const saved = loadSession();
        const sess = { token: s.access_token, email: s.user.email, displayName: saved?.displayName || s.user.email.split("@")[0] };
        setSession(sess);

      }
      setAuthReady(true);
    });

    // Listen for auth changes (login, logout, token refresh)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => {
      if (s) {
        const saved = loadSession();
        setSession(prev => ({ token: s.access_token, email: s.user.email, displayName: prev?.displayName || saved?.displayName || s.user.email.split("@")[0] }));
      } else {
        request.current++;
        loadedEmail.current = null;
        setReadyFor(null);
        setShowGapForm(false); setShowCodeForm(false); setShowSupForm(false); setShowTheftForm(false);
        setRemoveSupplier(null); setEditSup(null); setResolveTarget(null);
        setView("dashboard"); setLoadError(false);
        setSession(null);
        clearSession();
      }
    });
    return () => subscription.unsubscribe();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-refresh when app comes back into focus or tab becomes visible
  useEffect(() => {
    if (!email) return;
    loadAll();
    const onVisible = () => { if (!document.hidden) loadAll(); };
    const onFocus = () => loadAll();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
    };
  }, [loadAll, email]);

  const handleLogin = (s) => { saveSession(s); };  // auth listener sets session automatically
  const handleSignOut = async () => { await sb.signOut(); clearSession(); };

  const handleAddGap = async (form) => {
    const body = { supplier_id: form.supplierId, description: form.description.trim(), aisle: form.aisle || null, bay: form.bay || null, priority: form.priority, status: "open", notes: encodeGapNotes(form.stockCode, form.notes), image_url: form.imageUrl || null, logged_by: session.displayName, logged_at: new Date().toISOString() };
    const res = await sb.insert("gaps", session.token, body);
    if (res && Array.isArray(res) && res[0]) { setGaps(g => [mapGap(res[0]), ...g]); toast$("Gap logged"); }
    else if (res && res.id) { setGaps(g => [mapGap(res), ...g]); toast$("Gap logged"); }
    else { toast$("Couldn’t save the gap. Check your connection and retry.", "error"); return; }
    return true;
  };

  const handleResolve = (gapId, status) => {
    if (status === "unavailable") { setResolveTarget({ gapId, status }); return; }
    if (status === "arrived") { handleDeleteGap(gapId, "Arrived — removed from list"); return; }
    if (status === "not_arrived") { handleResolveConfirm(gapId, "open", null); return; }
    handleResolveConfirm(gapId, status, null);
  };
  const handleResolveConfirm = async (gapId, status, date) => {
    const res = await sb.update("gaps", session.token, { id: gapId }, { status, unavailable_until: date || null });
    const row = Array.isArray(res) ? res[0] : res;
    if (row?.id) { setGaps(g => g.map(gap => gap.id === gapId ? mapGap(row) : gap)); toast$(`${STATUS_META[status].label}`); }
    else { toast$("Couldn’t update the gap. Please retry.", "error"); return; }
    setResolveTarget(null);
  };
  const handleDeleteGap = async (id, msg = "Gap removed") => {
    const { error } = await supabase.from("gaps").delete().eq("id", id);
    if (error) { console.error("DELETE gaps failed:", error); toast$("Failed to remove gap — check console", "error"); return; }
    setGaps(g => g.filter(gap => gap.id !== id)); toast$(msg);
  };

  const handleAddCode = async (form) => {
    const body = { description: form.description.trim(), use_by_date: form.useByDate, quantity: form.quantity || null, aisle: form.aisle || null, bay: form.bay || null, supplier_id: form.supplierId || null, notes: form.notes || "", status: "active", logged_by: session.displayName, logged_at: new Date().toISOString() };
    const res = await sb.insert("close_to_code", session.token, body);
    const row = Array.isArray(res) ? res[0] : res;
    if (row?.id) { setCodeItems(c => [...c, mapCode(row)].sort((a,b) => new Date(a.useByDate) - new Date(b.useByDate))); toast$("Item added"); }
    else { toast$("Couldn’t save the item. Please retry.", "error"); return; }
    setShowCodeForm(false);
  };
  const handleUpdateCodeStatus = async (id, status) => {
    const res = await sb.update("close_to_code", session.token, { id }, { status });
    const row = Array.isArray(res) ? res[0] : res;
    if (row?.id) { setCodeItems(c => c.map(i => i.id === id ? mapCode(row) : i)); toast$(CODE_STATUS_META[status].label); return true; }
    toast$("Couldn’t update the item. Please retry.", "error"); return false;
  };
  const handleDeleteCode = async id => {
    if (!await sb.remove("close_to_code", session.token, { id })) {
      toast$("Couldn’t delete the item. Please retry.", "error"); return false;
    }
    setCodeItems(c => c.filter(i => i.id !== id)); toast$("Item removed"); return true;
  };

  const handleAddCredit = async (form) => {
    const body = { supplier_id: form.supplierId, type: form.type, description: form.description.trim(), quantity: form.quantity || null, value: form.value ? parseFloat(form.value) : null, date_raised: form.dateRaised, ref_number: form.refNumber || null, notes: form.notes || "", status: "pending", logged_by: session.displayName };
    const res = await sb.insert("supplier_credits", session.token, body);
    const row = Array.isArray(res) ? res[0] : res;
    if (row?.id) { setCredits(c => [mapCredit(row), ...c]); toast$("Credit logged"); return true; }
    else toast$("Failed to save", "error");
  };
  const handleUpdateCreditStatus = async (id, status) => {
    const res = await sb.update("supplier_credits", session.token, { id }, { status, resolved_at: status === "resolved" ? new Date().toISOString() : null });
    const row = Array.isArray(res) ? res[0] : res;
    if (row?.id) { setCredits(c => c.map(cr => cr.id === id ? mapCredit(row) : cr)); toast$(`${CREDIT_STATUS_META[status].label}`); }
  };
  const handleDeleteCredit = async (id) => { if (!await sb.remove("supplier_credits", session.token, {id})) { toast$("Couldn’t delete the credit.", "error"); return; } setCredits(c => c.filter(cr => cr.id !== id)); toast$("Credit removed"); };

  const handleSaveSup = async (form) => {
    const body = { name: form.name.trim(), contact: form.contact || "", phone: form.phone || "", visit_day: form.visitDay, delivery_day: form.deliveryDay || null, frequency: form.frequency };
    if (editSup) {
      const res = await sb.update("suppliers", session.token, { id: editSup.id }, body);
      const row = Array.isArray(res) ? res[0] : res;
      if (row?.id) { setSuppliers(s => s.map(sup => sup.id === editSup.id ? mapSupplier(row) : sup)); toast$("Supplier updated"); }
      else { toast$("Couldn’t update the supplier. Please retry.", "error"); return; }
    } else {
      const res = await sb.insert("suppliers", session.token, body);
      const row = Array.isArray(res) ? res[0] : res;
      if (row?.id) { setSuppliers(s => [...s, mapSupplier(row)].sort((a,b) => a.name.localeCompare(b.name))); toast$("Supplier added"); }
      else { toast$("Couldn’t save the supplier. Please retry.", "error"); return; }
    }
    setEditSup(null); setShowSupForm(false);
  };
  const handleDeleteSup = async (id) => { if (!await sb.remove("suppliers", session.token, {id})) { toast$("Couldn’t delete supplier.", "error"); return; } setSuppliers(s => s.filter(sup => sup.id !== id)); toast$("Supplier removed"); };

  const handleSaveSettings = async (form) => {
    setSaving(true);
    const body = { store_name: form.storeName, store_email: form.storeEmail, timezone: form.timezone, notif_time: form.notifTime, num_aisles: form.numAisles, num_bays: form.numBays };
    try {
      const result = form.id
        ? await supabase.from("store_settings").update(body).eq("id", form.id)
        : await supabase.from("store_settings").insert(body).select().single();
      if (result.error || (!form.id && !result.data?.id)) throw new Error("Save failed");
      setSettings({ ...form, id: form.id || result.data.id });
      toast$("Settings saved");
      return true;
    } catch {
      toast$("Couldn’t save settings. Please retry.", "error");
      return false;
    } finally { setSaving(false); }
  };

  const handleAddDept = async (dept) => {
    const { data, error } = await supabase.from("departments")
      .insert({ code: dept.code.toUpperCase().trim(), label: dept.label.trim() })
      .select().single();
    if (error) { console.error("Dept insert error:", error); toast$("Failed to add department", "error"); return; }
    if (data) { setDepts(d => [...d, mapDept(data)].sort((a,b) => a.code.localeCompare(b.code))); toast$("Department added"); }
  };
  const handleUpdateDept = async (id, dept) => {
    const { data, error } = await supabase.from("departments")
      .update({ code: dept.code.toUpperCase().trim(), label: dept.label.trim() })
      .eq("id", id).select().single();
    if (error) { console.error("Dept update error:", error); toast$("Failed to update", "error"); return; }
    if (data) { setDepts(d => d.map(dp => dp.id === id ? mapDept(data) : dp)); toast$("Department updated"); }
  };
  const handleDeleteDept = async (id) => {
    if (!await sb.remove("departments", session.token, {id})) { toast$("Couldn’t delete department.", "error"); return; }
    setDepts(d => d.filter(dp => dp.id !== id));
    toast$("Department removed");
  };

  const handleAddTheftIncident = async ({ selectedItem, qty, date, aisle, bay, selectedLoc, notes, loggedBy }) => {
    let itemId = selectedItem.id;
    if (itemId === "new") {
      const res = await supabase.from("theft_items").insert({ name: selectedItem.name }).select().single();
      if (res.error || !res.data) { toast$("Failed to create item", "error"); return; }
      setTheftItems(prev => [...prev, mapTheftItem(res.data)]);
      itemId = res.data.id;
    }
    let foundAtId = selectedLoc?.id || null;
    if (foundAtId === "new") {
      const res = await supabase.from("theft_locations").insert({ name: selectedLoc.name }).select().single();
      if (res.error || !res.data) { toast$("Failed to create location", "error"); return; }
      setTheftLocations(prev => [...prev, mapTheftLocation(res.data)]);
      foundAtId = res.data.id;
    }
    const body = { item_id: itemId, quantity: qty, shelf_aisle: aisle || null, shelf_bay: bay || null, found_at_id: foundAtId, incident_date: date, notes: notes || null, logged_by: loggedBy };
    const res = await supabase.from("theft_incidents").insert(body).select().single();
    if (res.error || !res.data) { toast$("Failed to log incident", "error"); return; }
    setTheftIncidents(prev => [mapTheftIncident(res.data), ...prev]);
    toast$("Incident logged"); return true;
  };

  const handleToggleTheftItemResolved = async (id, resolved) => {
    const body = { resolved, resolved_at: resolved ? new Date().toISOString() : null };
    const res = await supabase.from("theft_items").update(body).eq("id", id).select().single();
    if (res.error || !res.data) { toast$("Failed to update", "error"); return; }
    setTheftItems(prev => prev.map(i => i.id === id ? mapTheftItem(res.data) : i));
    toast$(resolved ? "Marked resolved" : "Reopened");
  };

  const handleAddTheftItem = async (name) => {
    const res = await supabase.from("theft_items").insert({ name }).select().single();
    if (res.error || !res.data) { toast$("Failed to add item", "error"); return; }
    setTheftItems(prev => [...prev, mapTheftItem(res.data)]);
    toast$("Item added");
  };

  const handleDeleteTheftIncident = async (id) => {
    const { error } = await supabase.from("theft_incidents").delete().eq("id", id);
    if (error) { toast$("Failed to delete", "error"); return; }
    setTheftIncidents(prev => prev.filter(i => i.id !== id));
    toast$("Incident removed");
  };

  const handleAddTheftLocation = async (name) => {
    const res = await supabase.from("theft_locations").insert({ name }).select().single();
    if (res.error || !res.data) { toast$("Failed to add location", "error"); return; }
    setTheftLocations(prev => [...prev, mapTheftLocation(res.data)]);
    toast$("Location added");
  };

  const handleDeleteTheftLocation = async (id) => {
    const { error } = await supabase.from("theft_locations").delete().eq("id", id);
    if (error) { toast$("Failed to delete", "error"); return; }
    setTheftLocations(prev => prev.filter(l => l.id !== id));
    toast$("Location removed");
  };

  const handleDismissNotif = async (id) => {
    if (!await sb.update("notifications", session.token, { id }, { read: true })) {
      toast$("Couldn’t dismiss alert. Please retry.", "error"); return;
    }
    setNotifs(n => n.filter(notif => notif.id !== id));
  };

  if (!authReady) return <div className="loading"><Spin /></div>;
  if (!session) return <LoginScreen onLogin={handleLogin} />;
  if (readyFor !== email) return <div className="loading">
    {loadError ? <button className="btn" onClick={loadAll}>Couldn’t load your store. Retry</button> : <Spin />}
  </div>;

  const date = storeDate(settings.timezone, now);
  const alerts = codeItems.filter(c => c.status === "active" && codeAlert(c.useByDate,date))
    .sort((a,b) => a.useByDate.localeCompare(b.useByDate));
  const actions = {
    gap: () => setShowGapForm(true), code: () => setShowCodeForm(true), theft: () => setShowTheftForm(true)
  };
  return (
    <>
      <Shell view={view} navigate={navigate} store={settings.storeName} date={date}
        user={session.displayName} onSignOut={handleSignOut} refresh={loadAll} loading={dataLoading}
        theme={theme} toggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")}
        openCount={gaps.filter(isActive).length} alerts={alerts} actions={actions}>
        {loadError && <div className="notice danger" role="alert">
          <span>Some store data couldn’t load. Counts may be incomplete or out of date.</span>
          <button className="btn" onClick={loadAll} disabled={dataLoading}>Retry</button>
        </div>}
        {view === "dashboard" && <Dashboard gaps={gaps} suppliers={suppliers} alerts={alerts}
          date={date} depts={depts} credits={credits} notifs={notifs} onResolve={handleResolve}
          onDismissNotif={handleDismissNotif} navigate={navigate} />}
        {view === "gaps" && <GapsView gaps={gaps} suppliers={suppliers} depts={depts} initialFilter={filter}
          onAdd={actions.gap} onResolve={handleResolve} onDelete={handleDeleteGap} />}
        {view === "code" && <CloseToCodeView items={codeItems} suppliers={suppliers} depts={depts}
          onAdd={actions.code} onUpdateStatus={handleUpdateCodeStatus} onDelete={handleDeleteCode}
          date={date} initialFilter={filter} focusId={focusCode} />}
            {view === "suppliers" && <SuppliersView date={date} initialFilter={filter} suppliers={suppliers} gaps={gaps} credits={credits} focusId={focusSupId} onFocusHandled={() => setFocusSupId(null)} onAdd={() => { setEditSup(null); setShowSupForm(true); }} onEdit={s => { setEditSup(s); setShowSupForm(true); }} onDelete={id => setRemoveSupplier(suppliers.find(s => s.id === id))} onAddCredit={handleAddCredit} onUpdateCreditStatus={handleUpdateCreditStatus} onDeleteCredit={handleDeleteCredit} />}
            {view === "reports"   && <ReportsView gaps={gaps} suppliers={suppliers} credits={credits} />}
            {view === "settings"  && <SettingsView settings={settings} depts={depts} onSave={handleSaveSettings} saving={saving} onAddDept={handleAddDept} onUpdateDept={handleUpdateDept} onDeleteDept={handleDeleteDept} theme={theme} onThemeChange={setTheme} />}
            {view === "theft"     && <HighTheftView incidents={theftIncidents} items={theftItems} locations={theftLocations} numAisles={settings.numAisles} numBays={settings.numBays} depts={depts} session={session} onShowForm={() => setShowTheftForm(true)} onAddIncident={handleAddTheftIncident} onAddItem={handleAddTheftItem} onToggleResolved={handleToggleTheftItemResolved} onDeleteIncident={handleDeleteTheftIncident} onAddLocation={handleAddTheftLocation} onDeleteLocation={handleDeleteTheftLocation} />}
      </Shell>
      {removeSupplier && <Confirmation title="Delete supplier?" action="Delete supplier"
        onClose={() => setRemoveSupplier(null)} onConfirm={() => handleDeleteSup(removeSupplier.id)}>
        Delete {removeSupplier.name} from your store? This cannot be undone.
      </Confirmation>}
      {showGapForm  && <GapForm onAddSupplier={() => { setEditSup(null); setShowSupForm(true); }} suppliers={suppliers} gaps={gaps} token={session.token} numAisles={settings.numAisles} numBays={settings.numBays} depts={depts} onSave={handleAddGap} onClose={() => setShowGapForm(false)} />}
      {showCodeForm && <CodeForm suppliers={suppliers} numAisles={settings.numAisles} numBays={settings.numBays} depts={depts} onSave={handleAddCode} onClose={() => setShowCodeForm(false)} />}
      {showSupForm  && <SupplierForm supplier={editSup} onSave={handleSaveSup} onClose={() => { setShowSupForm(false); setEditSup(null); }} />}
      {resolveTarget && <ResolveModal gapId={resolveTarget.gapId} status={resolveTarget.status} onConfirm={handleResolveConfirm} onClose={() => setResolveTarget(null)} />}
      {showTheftForm && <TheftIncidentForm today={date} items={theftItems} locations={theftLocations} numAisles={settings.numAisles} numBays={settings.numBays} depts={depts} session={session} onSave={handleAddTheftIncident} onClose={() => setShowTheftForm(false)} />}
      {toast && <Toast key={toast.msg} msg={toast.msg} type={toast.type} onDone={() => setToast(null)} />}
    </>
  );
}
