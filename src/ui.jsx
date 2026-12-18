import { useEffect, useId, useRef, cloneElement, isValidElement } from "react";

export const STATUS_META = {
  missed:              { label: "Missed",       bg: "var(--danger-bg)", text: "var(--danger)", border: "var(--danger-border)" },
  ordered:             { label: "Ordered",      bg: "var(--positive-bg)", text: "var(--positive)", border: "var(--positive-border)" },
  awaiting_arrival:    { label: "Awaiting Arrival", bg: "var(--info-bg)", text: "var(--info)", border: "var(--info-border)" },
  unavailable:         { label: "Unavailable",  bg: "var(--warning-bg)", text: "var(--warning)", border: "var(--warning-border)" },
  open:                { label: "Open",         bg: "var(--info-bg)", text: "var(--info)", border: "var(--info-border)" },
  deletion_confirmed:  { label: "Deletion",  bg: "var(--purple-bg)", text: "var(--purple)", border: "var(--purple-border)" },
  deletion_followup:   { label: "Possible Deletion",   bg: "var(--orange-bg)", text: "var(--orange)", border: "var(--orange-border)" },
};
export const CODE_STATUS_META = {
  active:      { label: "Active",      bg: "var(--info-bg)", text: "var(--info)", border: "var(--info-border)" },
  marked_down: { label: "Marked Down", bg: "var(--warning-bg)", text: "var(--warning)", border: "var(--warning-border)" },
  returned:    { label: "Returned",    bg: "var(--positive-bg)", text: "var(--positive)", border: "var(--positive-border)" },
  removed:     { label: "Removed",     bg: "var(--ib)", text: "var(--t2)", border: "var(--b)" },
};


export const Icon = ({ d, size = 18, color = "currentColor", sw = 1.8 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
    {Array.isArray(d) ? d.map((p, i) => <path key={i} d={p} />) : <path d={d} />}
  </svg>
);
export const IC = {
  search: "M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM16 16l6 6",
  right: "m9 6 6 6-6 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  calendar: "M4 5h16v16H4zM4 10h16M8 3v4m8-4v4",
  store: "M3 10l2-7h14l2 7M5 13v8h14v-8M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M10 21v-5h4v5",
  box: "M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5V13",
  check: "m5 12 4 4L19 6",
  moon: "M20.8 13.5A9 9 0 0 1 10.5 3.2 9 9 0 1 0 20.8 13.5Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1m0-14-1 1M6 18l-1 1",
  flag: "M5 22V4c6-5 8 5 15 0v11c-7 5-9-5-15 0",
  more: "M5 12h.1m6.9 0h.1m6.9 0h.1",
  image: "M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 8h.1",
  home:   "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  gap:    ["M3 3h18v4H3z","M3 10h18v4H3z","M3 17h18v4H3z"],
  sup:    "M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75",
  bell:   "M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0",
  cam:    ["M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z","M12 17a4 4 0 100-8 4 4 0 000 8"],
  plus:   "M12 5v14M5 12h14",
  edit:   ["M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7","M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"],
  trash:  ["M3 6h18","M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a1 1 0 011-1h4a1 1 0 011 1v2"],
  x:      "M18 6L6 18M6 6l12 12",
  report: ["M4 3v17h17","M9 15v-4M14 15V5M19 15V8"],
  cog:    ["M12 15a3 3 0 100-6 3 3 0 000 6z","M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"],
  dl:     "M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3",
  out:    ["M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4","M16 17l5-5-5-5","M21 12H9"],
  ref:    "M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15",
  eye:    ["M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z","M12 12m-3 0a3 3 0 106 0 3 3 0 00-6 0"],
  eyeOff: ["M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94","M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19","M1 1l22 22"],
  code:   ["M12 2a10 10 0 100 20A10 10 0 0012 2z","M12 6v6l4 2"],
  chev:   "M6 9l6 6 6-6",
  dollar: ["M12 1v22","M17 5H9.5a3.5 3.5 0 100 7h5a3.5 3.5 0 110 7H6"],
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
};

// ─── SHARED UI ────────────────────────────────────────────────────────────────
export const IS = { width: "100%", background: "var(--ib)", border: "1px solid var(--b)", borderRadius: 8, padding: "10px 12px", color: "var(--t1)", fontSize: 15, minHeight: 44, fontFamily: "var(--fb)", outline: "none", boxSizing: "border-box" };
export const BP = { background: "var(--a)", color: "var(--on-a)", border: "none", borderRadius: 8, padding: "10px 20px", fontWeight: 700, fontSize: 14, minHeight: 40, cursor: "pointer", fontFamily: "var(--fb)" };
export const BS = { background: "transparent", color: "var(--t2)", border: "1px solid var(--b)", borderRadius: 8, padding: "10px 20px", fontWeight: 600, fontSize: 14, minHeight: 40, cursor: "pointer", fontFamily: "var(--fb)" };
export const BD = { background: "var(--danger-bg)", color: "var(--danger)", border: "1px solid var(--danger-border)", borderRadius: 8, padding: "10px 20px", fontWeight: 600, fontSize: 14, minHeight: 40, cursor: "pointer", fontFamily: "var(--fb)" };

export function Brand() {
  return <span className="brand"><img src={process.env.PUBLIC_URL + "/shelf-icon.svg"} alt="" />ShelfAlert</span>;
}

export function ListSearch({ value, onChange, label, placeholder }) {
  return <div className="search-box">
    <Icon d={IC.search} />
    <input className="list-search" type="search" aria-label={label} placeholder={placeholder}
      value={value} onChange={e => onChange(e.target.value)} style={IS} />
  </div>;
}

export function Badge({ status, meta = STATUS_META }) {
  const m = meta[status] || STATUS_META.open;
  return <span className="status" style={{ background: m.bg, color: m.text }}>{m.label}</span>;
}

export function Card({ children, style = {}, onClick }) {
  return <div className="panel card" onClick={onClick} style={style}>{children}</div>;
}

// Move focus into the topmost dialog and restore it to the opener on close.
export function Modal({ title, onClose, children, width = 540 }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const previous = document.activeElement;
    const body = document.body;
    const overflow = body.style.overflow;
    body.style.overflow = "hidden";
    const node = ref.current;
    node.focus();
    return () => {
      body.style.overflow = overflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, []);
  const keys = e => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    }
    if (e.key !== "Tab") return;
    const controls = Array.from(ref.current.querySelectorAll("button, input, select, textarea, a[href], summary, [tabindex='0']"))
      .filter(el => !el.disabled && el.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    if (e.shiftKey && [first, ref.current].includes(document.activeElement)) {
      e.preventDefault(); last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first?.focus();
    }
  };
  return <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
    <div className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby={id}
      tabIndex={-1} ref={ref} onKeyDown={keys} style={{ maxWidth: width }}>
      <div className="modal-heading">
        <h2 id={id}>{title}</h2>
        <button className="icon-btn" type="button" onClick={onClose} aria-label="Close dialog"><Icon d={IC.x} size={21} /></button>
      </div>
      <div className="modal-body">{children}</div>
    </div>
  </div>;
}

export function Field({ label, hint, children }) {
  const id = useId();
  const control = isValidElement(children) && ["input","textarea","select"].includes(children.type);
  const Tag = control ? "label" : "div";
  return <div className="field">
    <Tag className="field-name" htmlFor={control ? id : undefined}>{label}</Tag>
    {control ? cloneElement(children, { id, "aria-describedby": hint ? id + "-hint" : undefined }) : children}
    {hint && <small id={id + "-hint"}>{hint}</small>}
  </div>;
}

export function Spin() { return <div style={{ width: 18, height: 18, border: "2px solid var(--b)", borderTopColor: "var(--a)", borderRadius: "50%", animation: "spin .7s linear infinite" }} />; }

export function Confirmation({ title, children, action, onClose, onConfirm }) {
  return <Modal title={title} onClose={onClose} width={420}>
    <p>{children}</p>
    <div className="form-actions"><button style={BS} onClick={onClose}>Cancel</button>
      <button style={BD} onClick={() => { onConfirm(); onClose(); }}>{action}</button>
    </div>
  </Modal>;
}
