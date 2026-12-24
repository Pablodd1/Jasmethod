import { dateKey, localDate } from "./dates";
import { remoteId } from "./nolio-contract";
import { nolioAuthorization, nolioRequest } from "./nolio-client";

export function onBridge(id: string) {
  return !!id && !!process.env.JMM_NOLIO_BRIDGE_IDS?.split(",").some(x => x.trim() === id);
}
type Row = Record<string, any>;
type Athlete = { id: string; timezone: string };
function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw new Error("Incomplete or conflicting Nolio snapshot");
}

function measure(q: Row | null) {
  if (q == null) return "";
  requireMatch(Number.isFinite(q.value) && typeof q.unit === "string");
  return q.unit === "s" && Number.isInteger(q.value) && q.value >= 60
    ? Math.floor(q.value/60) + ":" + String(q.value%60).padStart(2,"0") + " min"
    : q.value + " " + q.unit;
}
function target(t: Row): string {
  if (t.type === "no_target") return "—";
  if (t.type === "rpe" && Number.isFinite(t.rpe)) return "RPE " + t.rpe;
  if (t.type === "zone" && t.stream && t.zone != null) {
    const r = t.resolved;
    return t.stream + " Z" + t.zone + (r && (r.low != null || r.high != null)
      ? " (" + (r.low ?? "…") + "–" + (r.high ?? "…") + " " + r.unit + ")" : "");
  }
  requireMatch(t.type === "raw" && t.unit && t.value != null);
  return [t.value,t.value_max].filter(x => x != null).join("–") + " " + t.unit;
}

function prescription(r: Row, sport: string) {
  requireMatch(r.name && typeof r.name === "string" && !r.parts?.length &&
    (!r.has_structured_workout || r.workout?.length) && (!r.description_html || r.description));
  const steps = ((r.workout ?? []) as Row[]).map(s => {
    requireMatch(s.kind === "step" && (s.duration || s.distance));
    const duration = [measure(s.duration),measure(s.distance)].filter(Boolean).join(" + ");
    const targets = (s.targets ?? []).map(target).join(" / ");
    return { phase: String(s.intensity ?? ""), seconds: s.duration?.unit === "s" ? Number(s.duration.value) : 0,
      text: [s.intensity, duration, targets, s.lap_advance && "LAP", s.comment].filter(Boolean).join(" · ") };
  });
  const links = Array.from(new Set(Array.from(String(r.description_html ?? "").matchAll(/src=["'](https:\/\/(?:www\.youtube(?:-nocookie)?\.com|player\.vimeo\.com)\/[^"'<>\s]+)["']/gi),m=>m[1])));
  return { id: String(r.id), revision: String(r.revision), name: String(r.name),
    header: [r.date_start,r.time ?? r.moment,sport,measure(r.duration),measure(r.distance),
      r.show_rpe && r.rpe != null && "RPE " + r.rpe, measure(r.energy)].filter(Boolean).join(" · "),
    description: String(r.description ?? ""), links, steps };
}
export type BridgeWorkout = ReturnType<typeof prescription>;

// Replace the entire day atomically on refresh. No local plan, history or provider record is mutated.
export async function bridgeDay(user: Athlete, day: string, api = {auth:nolioAuthorization, read:nolioRequest}) {
  requireMatch(/^\d{4}-\d\d-\d\d$/.test(day) && dateKey(localDate(day,user.timezone),user.timezone) === day);
  const {token,owner,scope} = await api.auth(user.id);
  requireMatch(owner && scope?.split(/\s+/).includes("planned:read") && scope.split(/\s+/).includes("settings:read"));
  const read = (path:string) => api.read(token,path);
  const me = await read("me/");
  requireMatch(me.id === owner && me.timezone === user.timezone);
  async function list() {
    const page = await read("planned/trainings/?date_from="+day+"&date_to="+day+"&limit=100&with_revision=true");
    requireMatch(page.has_more === false && Array.isArray(page.data));
    const rows = new Map<string,string>();
    for (const r of page.data) {
      requireMatch(Array.isArray(r.athletes) && r.athletes.length);
      if (!r.athletes.includes(owner)) continue;
      requireMatch(remoteId.test(r.id) && r.date_start === day && typeof r.revision === "string" && r.revision &&
        (!rows.has(r.id) || rows.get(r.id) === r.revision));
      rows.set(r.id,r.revision);
    }
    return [...rows].sort(([a],[b])=>a.localeCompare(b));
  }
  const before = await list();
  const result: BridgeWorkout[] = [];
  if (before.length) {
    const sports = await read("settings/sports/?is_active=true&limit=100");
    requireMatch(sports.has_more === false && Array.isArray(sports.data));
    for (const [id,rev] of before) {
      const r = await read("planned/trainings/"+id+"/?with_description_html=true");
      const sport = sports.data.find((s:Row)=>s.sport === r.sport)?.name;
      requireMatch(sport && r.id === id && r.revision === rev && r.date_start === day &&
        Array.isArray(r.athletes) && r.athletes.includes(owner));
      result.push(prescription(r,sport));
    }
    requireMatch(JSON.stringify(before) === JSON.stringify(await list()));
  }
  const current = await api.auth(user.id);
  requireMatch(current.owner === owner && current.scope === scope);
  return result.sort((a,b)=>a.header.localeCompare(b.header));
}