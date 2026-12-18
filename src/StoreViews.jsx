import { useState } from "react";
import { Badge, Brand, Confirmation, Icon, IC, ListSearch, Modal, Spin, STATUS_META, CODE_STATUS_META } from "./ui";
import { byLocation, codeAlert, fmtDate, fmtLocation, gapMatches, isActive, isPriority, matchesSearch, visitDays } from "./storeUtils";

const sections = [
  ["dashboard", "Today", IC.home], ["gaps", "Gaps", IC.gap], ["code", "Near Code", IC.code],
  ["theft", "High Theft Items", IC.shield], ["suppliers", "Suppliers", IC.sup],
  ["reports", "Reports", IC.report], ["settings", "Settings", IC.cog]
];
const groups = [["Store", ["dashboard","gaps","code","theft"]], ["Management", ["suppliers","reports","settings"]]];
const mobile = ["dashboard","gaps","code","suppliers","more"];
const initials = name => name.trim().split(/\s+/).slice(0,2).map(w => w[0]).join("").toUpperCase();
const count = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");
const pending = c => ["pending","confirmed"].includes(c.status);
const total = credits => credits.filter(pending).reduce((sum, c) => sum + (parseFloat(c.value) || 0), 0);
const money = value => value.toLocaleString("en-AU", { style: "currency", currency: "AUD" });

export function Shell({ children, view, navigate, store, date, user, onSignOut, refresh, loading,
  theme, toggleTheme, openCount, alerts, actions }) {
  const [menu, setMenu] = useState(false);
  const [signOut, setSignOut] = useState(false);
  const counts = { gaps: openCount, code: alerts.length };
  const go = id => { setMenu(false); navigate(id); };
  const navButton = id => {
    const [, label, icon] = sections.find(s => s[0] === id);
    return <button key={id} onClick={() => go(id)} aria-current={view === id ? "page" : undefined}>
      <Icon d={icon} size={20} />{label}
      {counts[id] > 0 && <span className="nav-count">{counts[id]}</span>}
    </button>;
  };
  const account = <div className="account">
    <span className="avatar">{initials(user)}</span><strong>{user}</strong>
    <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={() => { setMenu(false); setSignOut(true); }}><Icon d={IC.out} /></button>
  </div>;
  return <div className="app-frame">
    <aside className="rail">
      <Brand />
      <nav aria-label="Main navigation">
        {groups.map(([name, ids]) => <div key={name}><div className="nav-label">{name}</div>{ids.map(navButton)}</div>)}
      </nav>
      {account}
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="topbar-inner">
          <Brand />
          <span className="store-name"><Icon d={IC.store} size={19} /><strong>{store || "Your store"}</strong></span>
          <div className="utility">
            <button className="icon-btn" title="Refresh" aria-label="Refresh" disabled={loading} onClick={refresh}>
              {loading ? <Spin /> : <Icon d={IC.ref} />}
            </button>
            <button className="icon-btn" title="Switch theme" aria-label="Switch theme" onClick={toggleTheme}>
              <Icon d={theme === "dark" ? IC.sun : IC.moon} size={20} />
            </button>
          </div>
        </div>
      </header>
      <main>
        <div className="page-head">
          <div>
            <h1>{sections.find(s => s[0] === view)[1]}</h1>
            <p>{new Date(date).toLocaleDateString("en-AU", { weekday:"long", day:"numeric", month:"long", year:"numeric", timeZone:"UTC" })}</p>
          </div>
          {view === "dashboard" && <div className="quick">
            <button className="btn primary" onClick={actions.gap}><Icon d={IC.plus} size={20} />Log gap</button>
            <button className="btn" onClick={actions.code}><Icon d={IC.plus} />Near Code</button>
            <button className="btn" onClick={actions.theft}><Icon d={IC.plus} />Theft</button>
          </div>}
        </div>
        {children}
      </main>
    </div>
    <nav className="mobile-nav" aria-label="Mobile navigation">
      {mobile.map(id => {
        if (id !== "more") return navButton(id);
        return <button key={id} aria-expanded={menu} aria-current={!mobile.includes(view) ? "page" : undefined}
          onClick={() => setMenu(true)}><Icon d={IC.more} sw={4} size={20} />More</button>;
      })}
    </nav>
    {menu && <Modal title="More" onClose={() => setMenu(false)} width={400}>
      <nav className="more-menu" aria-label="More pages">{["theft","reports","settings"].map(navButton)}</nav>{account}
    </Modal>}
    {signOut && <Confirmation title="Sign out?" action="Sign out" onClose={() => setSignOut(false)} onConfirm={onSignOut}>
      You’re signed in as {user}.
    </Confirmation>}
  </div>;
}

function Empty({ icon, children }) {
  return <div className="empty"><Icon d={icon} size={26} /><p>{children}</p></div>;
}

function PanelHeading({ title, onClick, label }) {
  return <div className="panel-heading"><h2>{title}</h2>
    <button className="link" onClick={onClick}>{label}<Icon d={IC.arrow} size={16} /></button>
  </div>;
}

function RepVisits({ suppliers, gaps, credits, onView, date }) {
  const [today, tomorrow] = visitDays(date);
  const schedule = [today, tomorrow].map(day => suppliers.filter(s => s.visitDay === day));
  const [all, setAll] = useState(false);
  const size = schedule[0].length + schedule[1].length;
  return <section className="panel visits">
    <PanelHeading title="Rep visits" label="Suppliers" onClick={() => onView(null)} />
    {!size && <Empty icon={IC.calendar}>No rep visits today or tomorrow.</Empty>}
    {schedule.map((reps, i) => {
      const visible = all ? reps : reps.slice(0, i === 0 ? 4 : Math.max(0, 4 - schedule[0].length));
      if (!visible.length) return null;
      return <div key={i}>
        <div className="day-label">{i === 0 ? "Today" : "Tomorrow"}</div>
        {visible.map(s => {
          const open = gaps.filter(g => g.supplierId === s.id && isActive(g));
          const follow = open.filter(g => g.status === "deletion_followup").length;
          const value = total(credits.filter(c => c.supplierId === s.id));
          return <button className="rep" key={s.id} onClick={() => onView(s.id)}>
            <span className="avatar">{initials(s.name)}</span>
            <span>
              <strong>{s.name}</strong>
              {s.contact && <small>{s.contact}</small>}
              {s.deliveryDay && <small>Delivers {s.deliveryDay}</small>}
              <small className="rep-work">{[count(open.length,"gap"), follow && count(follow,"follow-up"), value && money(value) + " credits"].filter(Boolean).join(" · ")}</small>
            </span>
            <Icon d={IC.right} size={17} />
          </button>;
        })}
      </div>;
    })}
    {size > 4 && <button className="link expand" onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show all " + size + " visits"}</button>}
  </section>;
}

export function Dashboard({ gaps, suppliers, alerts, credits, notifs, onResolve, onDismissNotif, navigate, date, depts }) {
  const [selection, setSelection] = useState(null);
  const priority = gaps.filter(isPriority);
  const recent = gaps.filter(g => g.status !== "deletion_confirmed");
  const filter = selection || (priority.length ? "priority" : "all");
  const list = filter === "priority" ? priority : recent;
  const open = gaps.filter(isActive);
  const days = visitDays(date);
  const visitCount = suppliers.filter(s => days.includes(s.visitDay)).length;
  const dueToday = alerts.filter(c => c.useByDate <= date).length;
  const jumpTo = selector => document.querySelector(selector)?.scrollIntoView({ block: "start" });
  const metrics = [
    ["Open gaps", open.length, "box", "info", () => navigate("gaps", "active")],
    ["Priority gaps", priority.length, "flag", "danger", () => navigate("gaps", "priority")],
    ["Near code", alerts.length, "code", "orange", () => navigate("code", "due")],
    ["Credits due", money(total(credits)), "dollar", "positive", () => navigate("suppliers", "credits")],
  ];
  return <>
    <div className="metrics">
      {metrics.map(([label,value,icon,tone,action]) => <button key={label} onClick={action} className={"metric panel " + tone}>
        <span className="metric-icon"><Icon d={IC[icon]} size={23} /></span>
        <span className="metric-value"><span>{label}</span><strong>{value}</strong></span>
        <Icon d={IC.right} size={16} />
      </button>)}
    </div>
    {notifs.filter(n => !n.read).map(n => <div className={"notice " + (n.type === "urgent" ? "danger" : "warning")} key={n.id}>
      <Icon d={IC.bell} /><span>{n.text}</span>
      <button className="icon-btn" aria-label="Dismiss notification" onClick={() => onDismissNotif(n.id)}><Icon d={IC.x} /></button>
    </div>)}
    {(dueToday > 0 || visitCount > 0) && <div className="agenda">
      {dueToday > 0 && <button onClick={() => jumpTo(".dates")}><Icon d={IC.code} size={16} />{dueToday} due or overdue</button>}
      {visitCount > 0 && <button onClick={() => jumpTo(".visits")}><Icon d={IC.calendar} size={16} />{count(visitCount, "rep visit")}</button>}
    </div>}
    <div className="dashboard">
      <section className="panel queue">
        <PanelHeading title="Shelf gaps" label="All gaps" onClick={() => navigate("gaps", "all")} />
        <div className="tabs">
          <button aria-pressed={filter === "priority"} onClick={() => setSelection("priority")}>Priority <span>{priority.length}</span></button>
          <button aria-pressed={filter === "all"} onClick={() => setSelection("all")}>Recent</button>
        </div>
        {!list.length && <Empty icon={IC.gap}>{filter === "priority" ? "No priority gaps." : "No gaps yet. Use Log gap when you spot an empty shelf."}</Empty>}
        {list.slice(0, 6).map(g => <GapRow key={g.id} gap={g} depts={depts} supplier={suppliers.find(s => s.id === g.supplierId)}
          onResolve={onResolve} />)}
        {list.length > 6 && <button className="link expand" onClick={() => navigate("gaps", filter)}>View all {count(list.length, "gap")}<Icon d={IC.arrow} size={16} /></button>}
      </section>
      <div className="side-stack">
        <section className="panel dates">
          <PanelHeading title="Near code" label="View all" onClick={() => navigate("code", "due")} />
          {!alerts.length && <Empty icon={IC.code}>No active items due within 14 days.</Empty>}
          {alerts.slice(0, 4).map(c => {
            const alert = codeAlert(c.useByDate, date);
            return <button key={c.id} className={"due " + alert.tone} onClick={() => navigate("code", "due", c.id)}>
              <span className="date-block">
                <strong>{Number(c.useByDate.slice(8,10))}</strong>
                {new Date(c.useByDate).toLocaleString("en-AU", {month:"short", timeZone:"UTC"})}
              </span>
              <span><strong>{c.description}</strong>
                <small>{fmtLocation(c.aisle,c.bay,depts)}</small>
                <small className="due-label">{alert.label}</small>
              </span><Icon d={IC.right} size={17} />
            </button>;
          })}
        </section>
        <RepVisits suppliers={suppliers} gaps={gaps} credits={credits} date={date} onView={id => navigate("suppliers", "all", id)} />
      </div>
    </div>
  </>;
}

function GapRow({ gap: g, supplier, onResolve, onDelete, depts }) {
  const [photo, setPhoto] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [deletion, setDeletion] = useState(false);
  const ordered = ["ordered", "awaiting_arrival"].includes(g.status);
  const follow = g.status === "deletion_followup";
  const location = fmtLocation(g.aisle, g.bay, depts);
  const resolve = status => {
    setExpanded(false); setDeletion(false);
    onResolve(g.id, status);
  };
  const toggle = () => { setExpanded(!expanded); setDeletion(false); };
  const mainAction = ordered ? "Arrived" : follow ? "Review" : "Mark ordered";
  return <article className="gap-row" aria-label={g.description}>
    <div className="gap-main">
      {g.imageUrl ?
        <button className="thumbnail" onClick={() => setPhoto(true)} aria-label={"View photo for " + g.description}>
          <img src={g.imageUrl} loading="lazy" alt="" />
        </button> :
        <span className="thumbnail placeholder"><Icon d={IC.box} size={26} sw={1.5} /></span>}
      <div className="gap-detail">
        <div className="product-name">{g.description}</div>
        <small>{[supplier?.name || "Unknown supplier",g.stockCode && "Stock " + g.stockCode].filter(Boolean).join(" · ")}</small>
        {location && <small className="location">{location}</small>}
        {onDelete && <small>{[g.loggedBy,fmtDate(g.loggedAt)].filter(Boolean).join(" · ")}</small>}
        {g.unavailableUntil && <small>Expected back {fmtDate(g.unavailableUntil)}</small>}
      </div>
      {onDelete && <button onClick={() => setConfirm("remove")} className="icon-btn remove" title="Delete record" aria-label={"Delete " + g.description}><Icon d={IC.x} /></button>}
      <div className="gap-state">
        <Badge status={g.status} />
        {g.priority === "high" && <span className="high"><Icon d={IC.flag} size={13} />High</span>}
      </div>
      <div className="gap-buttons">
        {!follow && <button className="btn soft" onClick={() => ordered ? setConfirm("arrived") : resolve("ordered")}>{mainAction}</button>}
        <button className={follow ? "btn soft" : "icon-btn options"} aria-expanded={expanded} onClick={toggle}
          aria-label={(follow ? "Review " : "More actions for ") + g.description}>
          {follow ? mainAction : <Icon d={expanded ? IC.x : IC.more} sw={expanded ? 2 : 3.6} />}
        </button>
      </div>
    </div>
    {(onDelete || expanded) && g.notes && <p className="gap-note">{g.notes}</p>}
    {expanded && <div className="row-extra">
      {!onDelete && <small>{[g.loggedBy,fmtDate(g.loggedAt)].filter(Boolean).join(" · ")}</small>}
      {ordered ? <button className="btn" onClick={() => resolve("not_arrived")}>Didn’t arrive · Reopen</button> :
        deletion || follow ? <>
          <button className="btn" onClick={() => setConfirm("deletion")}>Confirm deletion</button>
          {follow ? <button className="btn" onClick={() => resolve("open")}>Reopen gap</button>
            : <button className="btn" onClick={() => resolve("deletion_followup")}>Follow up</button>}
          <button className="link" onClick={toggle}>Cancel</button>
        </> : <>
          {g.status !== "unavailable" && <button className="btn" onClick={() => resolve("unavailable")}>Unavailable</button>}
          <button className="btn" onClick={() => setDeletion(true)}>Deletion</button>
        </>}
    </div>}
    {photo && <Modal title={g.description} onClose={() => setPhoto(false)} width={720}>
      <img className="photo" src={g.imageUrl} alt={"Gap: " + g.description} />
    </Modal>}
    {confirm && <Confirmation title={confirm === "deletion" ? "Confirm product deletion?" : confirm === "arrived" ? "Stock arrived?" : "Delete gap record?"}
      action={confirm === "deletion" ? "Confirm deletion" : confirm === "arrived" ? "Confirm arrival" : "Delete record"}
      onClose={() => setConfirm(null)}
      onConfirm={() => confirm === "remove" ? onDelete(g.id) : resolve(confirm === "deletion" ? "deletion_confirmed" : "arrived")}>
      <strong>{g.description}</strong>
      {confirm === "deletion" ? " will leave the gap list and count as a deletion in Reports." :
        " will be permanently removed from the gap list and reports."}
    </Confirmation>}
  </article>;
}

function Filters({ options, filter, change }) {
  return <div className="filters status-filters" role="group" aria-label="Filter by status">
    {options.map(([id,label], index) => <button key={id} className={index >= 3 ? "extra-filter" : ""}
      aria-pressed={filter === id} onClick={() => change(id)}>{label}</button>)}
    <select aria-label="More statuses" className="other-status" onChange={e => change(e.target.value)}
      value={options.slice(3).some(([id]) => id === filter) ? filter : ""}>
      <option value="" disabled>Status</option>
      {options.slice(3).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
    </select>
  </div>;
}

export function GapsView({ gaps, suppliers, onAdd, onResolve, onDelete, initialFilter, depts }) {
  const [filter, setFilter] = useState(initialFilter || "all");
  const [supFilter, setSupFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("recent");
  const byId = new Map(suppliers.map(s => [s.id,s]));
  const filtered = gaps.filter(g => gapMatches(g,filter) &&
    (supFilter === "all" || String(g.supplierId) === supFilter) &&
    matchesSearch(search, g.description, g.stockCode, g.notes, g.aisle, g.bay, fmtLocation(g.aisle,g.bay,depts), byId.get(g.supplierId)?.name));
  if (sort === "location") filtered.sort(byLocation);
  const options = [["all","All"],["active","Active"],["priority","Priority"],
    ...["open","missed","ordered","awaiting_arrival","unavailable","deletion_followup"].map(f => [f,STATUS_META[f].label])];
  return <>
    <div className="list-toolbar">
      <ListSearch label="Search gaps" placeholder="Product, code or aisle" value={search} onChange={setSearch} />
      <button className="btn primary" onClick={onAdd}><Icon d={IC.plus} />Log gap</button>
    </div>
    <Filters options={options} filter={filter} change={setFilter} />
    <div className="sort-row">
      <select aria-label="Supplier filter" value={supFilter} onChange={e => setSupFilter(e.target.value)}>
        <option value="all">All suppliers</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <select aria-label="Sort gaps" value={sort} onChange={e => setSort(e.target.value)}>
        <option value="recent">Newest first</option><option value="location">Aisle &amp; bay</option>
      </select>
    </div>
    <div className="list-count" role="status">{count(filtered.length,"gap")}
      {(filter !== "all" || search || supFilter !== "all") && <button className="link" onClick={() => {
        setSearch(""); setFilter("all"); setSupFilter("all");
      }}>Clear filters</button>}
    </div>
    <section className="panel gap-list" aria-label="Gap list">
      {!filtered.length && <Empty icon={IC.gap}>{gaps.length ? "No gaps match these filters." : "Use Log gap to record your first gap."}</Empty>}
      {filtered.map(g => <GapRow key={g.id} gap={g} depts={depts} supplier={byId.get(g.supplierId)} onResolve={onResolve} onDelete={onDelete} />)}
    </section>
  </>;
}

export function CloseToCodeView({ items, suppliers, onAdd, onUpdateStatus, onDelete, initialFilter, date, focusId, depts }) {
  const [filter, setFilter] = useState(initialFilter || "active");
  const [focus, setFocus] = useState(focusId);
  const [search, setSearch] = useState("");
  const [remove, setRemove] = useState(null);
  const byId = new Map(suppliers.map(s => [s.id,s]));
  const sorted = items.filter(i => (!focus || i.id === focus) &&
    (filter === "due" ? i.status === "active" && codeAlert(i.useByDate,date) : filter === "all" || i.status === filter) &&
    matchesSearch(search, i.description, i.aisle, i.notes, fmtLocation(i.aisle,i.bay,depts), byId.get(i.supplierId)?.name))
    .sort((a,b) => new Date(a.useByDate) - new Date(b.useByDate));
  const options = [["active","Active"],["due","Due within 14 days"],["all","All"],
    ...["marked_down","returned","removed"].map(f => [f,CODE_STATUS_META[f].label])];
  const change = f => { setFocus(null); setFilter(f); };
  return <>
    <div className="list-toolbar">
      <ListSearch label="Search near-code items" placeholder="Product or aisle" value={search} onChange={s => { setFocus(null); setSearch(s); }} />
      <button className="btn primary" onClick={onAdd}><Icon d={IC.plus} />Add item</button>
    </div>
    <Filters options={options} filter={filter} change={change} />
    <div className="list-count" role="status">{count(sorted.length,"item")}
      {focus && <button className="link" onClick={() => setFocus(null)}>Show all due</button>}
      {search && <button className="link" onClick={() => setSearch("")}>Clear search</button>}
    </div>
    <section className="panel code-list" aria-label="Near code items">
      {!sorted.length && <Empty icon={IC.code}>{items.length ? "No items match these filters." : "Use Add item to track your first use-by date."}</Empty>}
      {sorted.map(item => {
        const active = item.status === "active";
        const alert = active && codeAlert(item.useByDate,date);
        const update = async status => { if (await onUpdateStatus(item.id,status)) setFocus(null); };
        return <article key={item.id} className="code-row">
          <div className="gap-detail">
            <div className="product-name">{item.description} <Badge status={item.status} meta={CODE_STATUS_META} /></div>
            <small>{[item.quantity, byId.get(item.supplierId)?.name, fmtLocation(item.aisle,item.bay,depts)].filter(Boolean).join(" · ")}</small>
            {item.notes && <p className="gap-note">{item.notes}</p>}
          </div>
          <div className="use-by">Use by {fmtDate(item.useByDate)}
            {alert && <span className={"due-label " + alert.tone}>{alert.label}</span>}
          </div>
          <div className="code-actions">
            {active && <>
              <button className="btn soft" onClick={() => update("marked_down")}>Mark down</button>
              <button className="btn" onClick={() => update("returned")}>Returned</button>
              <button className="btn" onClick={() => update("removed")}>Remove</button>
            </>}
            <button className="icon-btn remove" title="Delete record" aria-label={"Delete " + item.description} onClick={() => setRemove(item)}><Icon d={IC.trash} size={17} /></button>
          </div>
        </article>;
      })}
    </section>
    {remove && <Confirmation title="Delete record?" action="Delete record" onClose={() => setRemove(null)}
      onConfirm={async () => { if (await onDelete(remove.id)) setFocus(null); }}>
      Permanently delete {remove.description}? Use Remove to keep a record of stock taken off the shelf.
    </Confirmation>}
  </>;
}
