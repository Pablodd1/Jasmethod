import { teamResults } from "./nolio-team-gate";
import { sessionEnergy } from "./workout-energy";
import { dateKey, localDate } from "./dates";
import { recoveryMode, type Segment } from "./interval-review";
import { meters, seconds, remoteId } from "./nolio-contract";
import { nolioAuthorization, nolioRequest } from "./nolio-client";

export function onBridge(id: string) {
  return !!id && !!process.env.JMM_NOLIO_BRIDGE_IDS?.split(",").some(x => x.trim() === id);
}
type Row = Record<string, any>;
type Athlete = { id: string; timezone: string; profile?:{ weightKg:number|null }|null };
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

function expand(nodes:Row[], output:Row[]=[], depth=0) {
  requireMatch(depth<6 && Array.isArray(nodes));
  for(const s of nodes){
    if(s.kind==="repeat"){
      requireMatch(s.steps?.length && Number.isSafeInteger(s.times) && s.times>0 && s.times<=200);
      for(let i=0;i<s.times;i++) expand(s.steps,output,depth+1);
    } else {
      requireMatch(output.length<500 && s.kind==="step" && (s.duration || s.distance || s.comment));
      output.push(s);
    }
  }
  return output;
}

function estimate(rows:Row[],sport:string,weightKg:number|null|undefined,duration?:number) {
  const type:Record<string,string>={"Running":"run","Cycling - Road":"bike","Swimming":"swim","Strength":"strength"};
  if(!Object.hasOwn(type,sport) || !weightKg || weightKg<=0 || !duration || !rows.length) return null;
  const segments=[];
  for(const s of rows){
    const zones=s.targets?.filter((t:Row)=>t.type==="zone" && t.stream==="heartrate");
    if(s.duration?.unit!=="s" || !(s.duration.value>0) || s.distance || zones?.length!==1 ||
       !Number.isInteger(zones[0].zone) || zones[0].zone<1 || zones[0].zone>7) return null;
    segments.push({seconds:s.duration.value,zone:"z"+zones[0].zone});
  }
  if(segments.reduce((sum,x)=>sum+x.seconds,0)!==duration) return null;
  return sessionEnergy(segments,type[sport],{weightKg},null).kcal;
}

function prescription(r: Row, sport: string,user:Athlete) {
  requireMatch(r.name && typeof r.name === "string" && !r.parts?.length &&
    (!r.has_structured_workout || r.workout?.length) && (!r.description_html || r.description));
  const nodes = expand(r.workout ?? []);
  const kcal = estimate(nodes,sport,user.profile?.weightKg,r.duration?.unit==="s"?r.duration.value:undefined);
  const steps = nodes.map(s => {
    if(!s.duration && !s.distance) return {phase:"note",seconds:0,text:String(s.comment)};
    const duration = [measure(s.duration),measure(s.distance)].filter(Boolean).join(" + ");
    const targets = (s.targets ?? []).map(target).join(" / ");
    const role = s.intensity === "work" ? "work" : s.intensity === "rest" || s.intensity === "recovery" ? "recovery" : null;
    const segment: Segment | undefined = role ? {
      sport, role, seconds: seconds(s.duration), meters: meters(s.distance), target: targets || null,
      ...(role === "recovery" && {mode: recoveryMode(sport,String(s.comment ?? ""))}),
    } : undefined;
    return { segment, phase: String(s.intensity ?? ""), timed: !s.lap_advance && !s.distance && s.duration?.unit === "s", seconds: s.duration?.unit === "s" ? Number(s.duration.value) : 0,
      text: [s.intensity, duration, targets, s.lap_advance && "LAP", s.comment].filter(Boolean).join(" · ") };
  });
  const links = Array.from(new Set(Array.from(String(r.description_html ?? "").matchAll(/src=["'](https:\/\/(?:www\.youtube(?:-nocookie)?\.com|player\.vimeo\.com)\/[^"'<>\s]+)["']/gi),m=>m[1])));
  return { id: String(r.id), revision: String(r.revision), name: String(r.name),
    header: [r.date_start,r.time ?? r.moment,sport,measure(r.duration),measure(r.distance),
      r.show_rpe && r.rpe != null && "RPE " + r.rpe, measure(r.energy) || (kcal ? "≈ "+kcal+" kcal (MET)" : "kcal —")].filter(Boolean).join(" · "),
    description: String(r.description ?? ""), links, steps };
}
export type BridgeWorkout = ReturnType<typeof prescription> & { actual?: string };

// Replace the entire day atomically on refresh. No local plan, history or provider record is mutated.
export async function bridgeDay(...args: Parameters<typeof bridgeSnapshot>) {
  return (await bridgeSnapshot(...args)).sessions;
}

export async function bridgeSnapshot(user: Athlete, day: string, api = {auth:nolioAuthorization, read:nolioRequest},
  includeResults=false, {calendarView=false} = {}) {
  requireMatch(/^\d{4}-\d\d-\d\d$/.test(day) && dateKey(localDate(day,user.timezone),user.timezone) === day);
  const {token,owner,scope} = await api.auth(user.id);
  requireMatch(owner && scope?.split(/\s+/).includes("planned:read") && scope.split(/\s+/).includes("settings:read"));
  const read = (path:string) => api.read(token,path);
  const me = await read("me/");
  requireMatch(me.id === owner && typeof me.timezone === "string" && me.timezone.trim());
  // A floating calendar date has no instant to convert. Keep alert clocks in JMM.
  const sameZone = me.timezone === user.timezone;
  if (!sameZone) new Intl.DateTimeFormat("en", { timeZone: me.timezone });
  // A daypart orders a floating calendar day. Never use it to infer an alert time.
  const dayparts = ["morning", "noon", "afternoon", "evening"];
  const safeDate = (r: Row) => sameZone || (r.time === null &&
    (r.moment === null || (calendarView && dayparts.includes(r.moment))));
  const order = new Map<string, number>();
  async function list() {
    const page = await read("planned/trainings/?date_from="+day+"&date_to="+day+"&limit=100&with_revision=true");
    requireMatch(page.has_more === false && Array.isArray(page.data));
    const rows = new Map<string,string>();
    for (const r of page.data) {
      requireMatch(Array.isArray(r.athletes) && r.athletes.length);
      if (!r.athletes.includes(owner)) continue;
      requireMatch(safeDate(r) && remoteId.test(r.id) && r.date_start === day && typeof r.revision === "string" && r.revision &&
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
      requireMatch(safeDate(r) && sport && r.id === id && r.revision === rev && r.date_start === day &&
        Array.isArray(r.athletes) && r.athletes.includes(owner));
      if (calendarView && r.time === null && dayparts.includes(r.moment))
        order.set(id, dayparts.indexOf(r.moment));
      result.push(prescription(r,sport,user));
    }
  }
  const review = { status: "off" as "consent" | "off" | "unavailable" | "verified", separate: [] as string[] };
  if(includeResults && teamResults(user.id) && !scope.split(/\s+/).includes("real:read")) review.status="consent";
  if(includeResults && day<=dateKey(new Date(),user.timezone) &&
    (teamResults(user.id) || process.env.ENABLE_NOLIO_RESULTS==="true") &&
    scope.split(/\s+/).includes("real:read")){
    review.status="unavailable";
    // Activities without a provider link must never complete a same-day plan.
    const page = sameZone ? await read("real/trainings/?date_from="+day+"&date_to="+day+"&limit=100&fields=id,user,date_start,source,restriction,planned,total_duration,total_distance,duration,distance").catch(()=>null) : null;
    const ids = new Set<string>();
    if(page?.has_more===false && Array.isArray(page.data) && page.data.every((r:Row)=>{
      if(r?.user!==owner || r.date_start!==day || typeof r.id!=="string" ||
        !/^trn_[A-Za-z0-9]+$/.test(r.id) || ids.has(r.id)) return false;
      ids.add(r.id);
      return true;
    })){
      review.status="verified";
      for(const r of page.data){
        if((r.restriction!=null && r.restriction!==false) || r.source!=="garmin") continue;
        const time=r.total_duration??r.duration, distance=r.total_distance??r.distance;
        if(time?.unit!=="s" || !Number.isFinite(time.value) || time.value<=0) continue;
        const summary=["Garmin",measure(time),distance && ["km","m"].includes(distance.unit) &&
          Number.isFinite(distance.value) && distance.value>0 && measure(distance)].filter(Boolean).join(" · ");
        const session=result.find(s=>s.id===r.planned);
        if(session && page.data.filter((x:Row)=>x.planned===session.id).length===1)
          session.actual=summary;
        else review.separate.push(summary);
      }
    }
  }
  requireMatch(JSON.stringify(before) === JSON.stringify(await list()));
  const current = await api.auth(user.id);
  requireMatch(current.owner === owner && current.scope === scope);
  return { review, sessions: result.sort((a,b)=>(order.get(a.id) ?? -1) - (order.get(b.id) ?? -1) || a.header.localeCompare(b.header)) };
}
