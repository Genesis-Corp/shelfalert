// Use calendar days at the store, even before 08:00 in Perth or across DST.
export function storeDate(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = type => parts.find(p => p.type === type).value;
  return [get("year"), get("month"), get("day")].join("-");
}

export function visitDays(date) {
  const weekday = new Intl.DateTimeFormat("en-AU", { weekday: "long", timeZone: "UTC" });
  return [0, 1].map(offset => weekday.format(Date.parse(date) + offset * 86400000));
}

export function codeAlert(date, today) {
  if (!date) return null;
  const days = (Date.parse(date) - Date.parse(today)) / 86400000;
  if (!Number.isFinite(days) || days > 14) return null;
  const tone = days <= 2 ? "danger" : days <= 7 ? "orange" : "warning";
  const label = days < 0 ? "Expired · Remove now" : days === 0 ? "Remove today" :
    days === 1 ? "1 day left" : days + " days left";
  return { days, tone, label };
}

export const isActive = gap => !["ordered", "deletion_confirmed"].includes(gap.status);
export const isPriority = gap => isActive(gap) && (gap.priority === "high" || gap.status === "missed");

export function gapMatches(gap, filter) {
  if (gap.status === "deletion_confirmed") return false;
  if (filter === "all") return true;
  if (filter === "active") return isActive(gap);
  if (filter === "priority") return isPriority(gap);
  return gap.status === filter;
}

const position = new Intl.Collator("en-AU", { numeric: true, sensitivity: "base" });
const order = (a, b) => a && b ? position.compare(a, b) : Number(!!b) - Number(!!a);
export const byLocation = (a, b) => order(a.aisle, b.aisle) || order(a.bay, b.bay);

export const fmtLocation = (aisle, bay, depts = []) => {
  const dept = depts.find(d => d.code === aisle);
  return [dept?.label || (aisle && "Aisle " + aisle), bay && "Bay " + bay].filter(Boolean).join(" · ");
};

export const fmtDate = d => d ? new Date(d).toLocaleDateString("en-AU", {
  day: "numeric", month: "short", year: "numeric", timeZone: d.length === 10 ? "UTC" : undefined
}) : "";

export const matchesSearch = (query, ...values) => values.some(value =>
  String(value ?? "").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
