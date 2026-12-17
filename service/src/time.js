// Times are kept in universal time. People and their AIs see them in the owner's own time zone, which
// the owner's browser tells 2mem whenever they open their page.

export const now = () => new Date().toISOString().slice(0, 19) + "Z";

/** The time zone a browser sent, such as "America/New_York", or null when it is not one. */
export function zoneName(v) {
  try { return v ? new Intl.DateTimeFormat("en", { timeZone: String(v) }).resolvedOptions().timeZone : null; } catch { return null; }
}

/** "2026-12-16 21:20:04", as the clock in that zone shows it. */
const clock = (ms, zone) => new Date(ms).toLocaleString("sv-SE", { timeZone: zone || "UTC", dateStyle: "short", timeStyle: "medium" });

export const localTime = (t, zone) => (t.length > 10 ? clock(Date.parse(t), zone).slice(0, 16) : t);

/** A date that was kept without its time is shown as it is. */
export const localDay = (t, zone) => (t.length > 10 ? clock(Date.parse(t), zone).slice(0, 10) : t);

/** The moment a day begins in that zone, in universal time. */
export function dayStart(day, zone) {
  const start = Date.parse(`${day}T00:00:00Z`);
  const ahead = (ms) => Date.parse(`${clock(ms, zone).replace(" ", "T")}Z`) - ms;
  const ms = start - ahead(start - ahead(start)); // twice, for days on which the clocks change
  return new Date(ms).toISOString().slice(0, 19) + "Z";
}
