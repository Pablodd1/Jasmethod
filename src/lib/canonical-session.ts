import { environmentRevisionContext, type DailyEnvironmentAssessment } from "./daily-environment";
// Server-side canonical workout boundary. Consumers must not infer steps from prose.
import { createHash } from "node:crypto";
import { sessionPurposeTitle, sportConsistentTitle } from './session-purpose-title';
import { sportHeartRateTarget } from "./sport-heart-rate";
import { HR_ZONE_UPPER_FACTORS, POWER_ZONE_UPPER_FACTORS, OPEN_TARGET_RPE, SWIM_ZONE_MULT } from "./zone-factors";
export { HR_ZONE_UPPER_FACTORS, POWER_ZONE_UPPER_FACTORS } from "./zone-factors";
import type { WorkoutStep } from "./prescription";
import { normalizeSportStructure, sportStructureSteps, sportStepInstruction, SportStructureError, type SportStructure, type SportStepDetail, type SwimStroke } from "./sport-structure";

export const SESSION_SCHEMA_VERSION = 2;
export const FIT_STEP_LIMIT = 50; // Conservative device policy, not a FIT format limit.
export const SPORTS = ["run", "bike", "swim", "strength", "mobility", "recovery", "brick", "hyrox", "boxing"] as const;
export type SessionSport = typeof SPORTS[number];
export type StepEndpoint = { type: "time"; seconds: number } | { type: "distance"; meters: number } | { type: "reps"; reps: number } | { type: "lap" };
export interface TargetProfile {
  ftp?: number | null; lthr?: number | null; runPaceBase?: number | null; swimPaceBase?: number | null;
  units?: string | null; intensityPct?: number | null; injured?: boolean | null;
  weightKg?: number | null; sweatRateMlH?: number | null; sodiumMgPerL?: number | null; gutTrained?: boolean | null;
  nutritionContext?: string | null;
  manualPrs?:string|null; referenceEvidence?:Record<string,{source:string;observedAt:string;unit:string;value:number}>;
  /** Internal projection date; server evidence builder sets this for future sessions. */
  referenceAsOf?:string;referenceTimezone?:string;
  goal?: string | null; experience?: string | null; weeklyHours?: number | null; birthYear?: number | null;
}
export interface ResolvedTarget {
  rpe?: number;
  type: "open" | "power" | "heartRate" | "pace" | "speed" | "swimStroke";
  stroke?: SwimStroke;
  low?: number; high?: number;
  label: string;
  source: "explicit" | "profile_reference" | "effort";
  missingReason?: string;
  reference?:{source:string;observedAt:string;unit:string;value:number};
}
export interface CanonicalStep extends Omit<WorkoutStep, "target"> {
  endpoint: StepEndpoint;
  target: ResolvedTarget;
  sportDetail?: SportStepDetail;
  componentId?: string;
  componentSport?: SessionSport;
}
export interface ExportCapability {
  mode: "native" | "generic" | "split" | "unavailable";
  available: boolean;
  fitSport: "running" | "cycling" | "swimming" | "generic" | null;
  fitSubSport?: "generic" | "lapSwimming";
  downloadFormat?: "fit" | "zip";
  reason: string;
  deviceTested: false;
}
export interface CanonicalSession {
  schemaVersion: 2; id: string; athleteId: string; revision: string; revisionNumber: number;
  dateLocal: string; timezone: string; title: string; sport: SessionSport; durationMin: number;
  verdict: "ready" | "rest" | "blocked"; reviewRequirement?:"session_structure"|"current_review"; reason: string; steps: CanonicalStep[];
  exactTimeSeconds: number | null; capability: ExportCapability;
  sportStructure?: SportStructure;
  components?: CanonicalSession[];
  environment?: DailyEnvironmentAssessment;
}
export class SessionResolutionError extends Error {
  constructor(message: string, public status = 422) { super(message); }
}
function fail(message: string): never { throw new SessionResolutionError(message); }
const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown, min: number, max: number, label: string): number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fail(`Invalid ${label}.`);
const positive = (v: unknown, max: number, label: string) => finite(v, Number.MIN_VALUE, max, label);
const integer = (v: unknown, max: number, label: string) => {
  const n = positive(v, max, label); return Number.isInteger(n) ? n : fail(`Invalid ${label}: use a whole number.`);
};
const paceText = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;

export function resolveStepTarget(step: Pick<WorkoutStep, "zone" | "target">, sport: string, profile?: TargetProfile | null): ResolvedTarget {
  const z = Number(step.zone.slice(1));
  const rpe = OPEN_TARGET_RPE[z];
  const explicit = step.target;
  const label = (type: ResolvedTarget["type"], low: number, high: number) => {
    if (type === "pace") {
      const factor = profile?.units === "imperial" ? 1.609344 : 1;
      return `${paceText(low * factor)}${low === high ? "" : `–${paceText(high * factor)}`}/${factor === 1 ? "km" : "mi"} (plan reference)`;
    }
    const unit = type === "power" ? "W" : type === "heartRate" ? "bpm" : "m/s";
    return low === high ? `${high} ${unit}` : low === 0 ? `≤${high} ${unit}` : `${low}–${high} ${unit}`;
  };
  if (explicit !== undefined) {
    if (!obj(explicit) || !["open", "power", "heartRate", "pace", "speed"].includes(explicit.type)) fail("Unknown step target type.");
    if (explicit.rpe !== undefined && (explicit.type !== "open" || !Number.isInteger(explicit.rpe) ||
        explicit.rpe < 1 || explicit.rpe > 10 || OPEN_TARGET_RPE.findIndex(v => v >= explicit.rpe!) !== z))
      fail("Explicit RPE must be an integer from 1 to 10 in its matching effort band.");
    if (explicit.type === "open") {
      if (explicit.low != null || explicit.high != null) fail("Open targets cannot contain numeric bounds.");
      return { type: "open", source: "explicit", ...(explicit.rpe !== undefined && {rpe:explicit.rpe}), label: `Open effort · RPE ${explicit.rpe ?? rpe}/10` };
    }
    const max = explicit.type === "power" ? 3000 : explicit.type === "heartRate" ? 250 : explicit.type === "pace" ? 3600 : 50;
    const low = finite(explicit.low, explicit.type === "power" ? 0 : explicit.type === "pace" ? 20 : explicit.type === "speed" ? .001 : Number.MIN_VALUE, max, "target lower bound");
    const high = positive(explicit.high, max, "target upper bound");
    if (low > high) fail("Target lower bound exceeds upper bound.");
    if (["power", "heartRate"].includes(explicit.type) && (!Number.isInteger(low) || !Number.isInteger(high))) fail("Power and heart-rate targets require whole units.");
    return { type: explicit.type, low, high, label: label(explicit.type, low, high), source: "explicit" };
  }
  if(sport==="swim"&&profile?.swimPaceBase!=null){
    const css=positive(profile.swimPaceBase,600,"CSS reference"),range=SWIM_ZONE_MULT[`z${Math.min(5,z)}`];
    const low=css*range.fast,high=css*range.slow,imperial=profile.units==="imperial",display=imperial?.9144:1;
    return {type:"pace",low:low*10,high:high*10,source:"profile_reference",label:`${paceText(low*display)}–${paceText(high*display)}/100 ${imperial?"yd":"m"} (CSS reference)`};
  }
  // Endurance anchors are not universal prescriptions for skill/strength sports.
  if (!["run", "bike"].includes(sport)) return { type: "open", source: "effort", label: `Open effort · RPE ${rpe}/10` };
  if (sport === "bike" && profile?.ftp != null) {
    const ftp = positive(profile.ftp, 1000, "FTP anchor");
    // Z7 is an unbounded analysis bucket, not a finite training power range.
    if (z === 7) return { type: "open", source: "effort", label: `Open effort · RPE ${rpe}/10`, missingReason: "This zone needs an explicit coach-reviewed power target; FTP does not define its upper bound." };
    const high = Math.round(ftp * POWER_ZONE_UPPER_FACTORS[z]);
    const low = z === 1 ? 0 : Math.min(high, Math.round(ftp * POWER_ZONE_UPPER_FACTORS[z - 1]) + 1);
    return { type: "power", low, high, source: "profile_reference", label: `${label("power", low, high)} (FTP plan reference)` };
  }
  if (sport === "run" && profile?.runPaceBase != null) {
    const pace = positive(profile.runPaceBase, 3600, "running pace anchor") * [0, 1.4, 1.2, 1.08, 1, .95, .9, .85][z];
    return { type: "pace", low: pace, high: pace, source: "profile_reference", label: label("pace", pace, pace) };
  }
  const heartRate=sportHeartRateTarget(profile?.manualPrs,sport,z,profile?.referenceAsOf?new Date(profile.referenceAsOf):new Date(),profile?.referenceTimezone??"UTC");
  if (heartRate) {
    const {low,high,reference}=heartRate;
    if (high > 250) fail("Resolved heart-rate target exceeds the supported range.");
    return {type:"heartRate",low,high,source:"profile_reference",reference,label:`${label("heartRate",low,high)} (${sport} ${reference.metric==="lthr"?"threshold":"maximum"} HR · athlete-reported ${reference.observedAt})`};
  }
  return { type: "open", source: "effort", label: `Open effort · RPE ${rpe}/10`, missingReason: sport === "bike" ? "No validated, dated FTP or sport-specific LTHR benchmark is available." : "No validated, dated running pace or sport-specific LTHR benchmark is available." };
}

export function normalizeSteps(input: unknown, sport: SessionSport, profile?: TargetProfile | null): CanonicalStep[] {
  if (!Array.isArray(input) || !input.length) fail("The saved prescription has no executable steps.");
  const flat: Record<string, any>[] = [];
  const expand = (nodes: unknown[], depth = 0, group?: string) => {
    if (depth > 4) fail("Repeat nesting is too deep.");
    for (const node of nodes) {
      if (!obj(node)) fail("Malformed workout step.");
      if (node.repeat !== undefined) {
        const count = integer(node.repeat, 100, "repeat count");
        if (!Array.isArray(node.steps) || !node.steps.length) fail("A repeat must contain explicit steps.");
        for (let i = 0; i < count; i++) expand(node.steps, depth + 1, node.group || `Repeat ${i + 1}/${count}`);
      } else {
        if (flat.length >= 1000) fail("Expanded prescription exceeds the safety limit.");
        flat.push({ ...node, group: node.group ?? group });
      }
    }
  };
  expand(input);
  return flat.map((step) => {
    if (typeof step.name !== "string" || !step.name.trim() || step.name.length > 1000) fail("Every step needs a valid name.");
    if (!["warmup", "active", "recovery", "cooldown"].includes(step.phase)) fail("Unknown workout step phase.");
    if (typeof step.zone !== "string" || !/^z[1-7]$/.test(step.zone)) fail("Invalid workout step zone.");
    for (const key of ["note", "group"]) if (step[key] != null && (typeof step[key] !== "string" || step[key].length > 20000)) fail(`Invalid step ${key}.`);
    let endpoint: StepEndpoint;
    const ep = step.endpoint;
    if (ep !== undefined) {
      if (!obj(ep)) fail("Invalid step endpoint.");
      if (ep.type === "time") endpoint = { type: "time", seconds: finite(ep.seconds, 0.001, 86400, "step seconds") };
      else if (ep.type === "distance") endpoint = { type: "distance", meters: finite(ep.meters, 0.01, 1000000, "step distance") };
      else if (ep.type === "reps") endpoint = { type: "reps", reps: integer(ep.reps, 10000, "exercise reps") };
      else if (ep.type === "lap") endpoint = { type: "lap" };
      else fail("Unknown step endpoint type.");
      if (step.reps != null && (endpoint.type !== "reps" || step.reps !== endpoint.reps)) fail("Conflicting exercise reps and endpoint.");
      if (endpoint.type === "time" && step.seconds != null && step.seconds !== endpoint.seconds) fail("Conflicting time endpoints.");
    } else if (step.reps != null) endpoint = { type: "reps", reps: integer(step.reps, 10000, "exercise reps") };
    else endpoint = { type: "time", seconds: finite(step.seconds, 0.001, 86400, "step seconds") };
    const target = resolveStepTarget(step as WorkoutStep, sport, profile);
    // Distance estimates support display. The endpoint still controls execution and export.
    let seconds = endpoint.type === "time" ? endpoint.seconds : step.seconds == null ? 0 : finite(step.seconds, 0, 86400, "duration estimate");
    if (endpoint.type === "distance" && seconds === 0 && target.low != null && target.high != null) {
      const midpoint = (target.low + target.high) / 2;
      const estimate = target.type === "pace" ? endpoint.meters * midpoint / 1000
        : target.type === "speed" ? endpoint.meters / midpoint : 0;
      if (estimate <= 86400) seconds = Math.round(estimate);
    }
    return { name: step.name, seconds, zone: step.zone, phase: step.phase, ...(step.note ? { note: step.note } : {}), ...(step.group ? { group: step.group } : {}), ...(endpoint.type === "reps" ? { reps: endpoint.reps } : {}), endpoint, target };
  });
}

export function exportCapability(sport: SessionSport, steps: CanonicalStep[], verdict: CanonicalSession["verdict"], structure?: SportStructure, components?: CanonicalSession[]): ExportCapability {
  const no = (reason: string): ExportCapability => ({ mode: "unavailable", available: false, fitSport: null, reason, deviceTested: false });
  if (verdict !== "ready" || !steps.length) return no("No executable workout: resolve the safety/check-in requirement in the app.");
  if (sport === "brick") {
    if (structure?.kind !== "brick" || !components?.length) return no("A brick needs explicit ordered sport components and transitions. A single-file multisport workout is unvalidated.");
    const unavailable = components.find(c => !c.capability.available);
    if (unavailable) return no(`Component ${unavailable.title}: ${unavailable.capability.reason}`);
    return { mode: "split", available: true, fitSport: null, downloadFormat: "zip", reason: "Separate ordered sport FIT files plus a transition manifest (.ZIP). Start each component manually; transitions remain in the manifest/app. Single-file multisport and hardware compatibility are unverified.", deviceTested: false };
  }
  if (steps.length > FIT_STEP_LIMIT) return no(`This session has ${steps.length} steps; the conservative device policy allows ${FIT_STEP_LIMIT}. No steps were truncated.`);
  if (sport === "swim") {
    if (structure?.kind === "openWater") return no("Open-water swim is distinct from pool swimming. Its structured-workout device workflow is unverified; use full web instructions.");
    if (structure?.kind !== "pool") return no("Pool/open-water context, pool length, stroke and explicit lengths/rests are missing. Legacy prose is not converted into a pool workout.");
    if (steps.some(s => s.sportDetail?.kind === "pool" && s.sportDetail.sendOffSeconds !== undefined)) return no("Send-off intervals are preserved in the app, but their start-to-start timing is not validated in this FIT encoder. They are never converted into fixed rests.");
    return { mode: "native", available: true, fitSport: "swimming", fitSubSport: "lapSwimming", downloadFormat: "fit", reason: "Pool lengths, strokes and explicit rests are SDK round-trip validated. Hardware transfer/execution remain unverified; inspect pool length and every step before swimming.", deviceTested: false };
  }
  if (["strength", "hyrox"].includes(sport)) {
    if (structure?.kind !== sport) return no(sport === "strength" ? "Individual exercise/set/reps/rest identity is missing. Legacy combined lift prose is not converted into a workout." : "Explicit run/station/load/endpoint structure is missing. No HYROX station data is inferred from prose.");
    if (steps.some(s => s.target.type !== "open")) return no("Generic strength/HYROX companions require explicit open effort.");
    if (steps.some(s => Buffer.byteLength(companionInstruction(s), "utf8") > 180)) return no("Essential exercise/station identity exceeds the safe FIT note limit. Shorten explicit IDs/names; the full web guidance is preserved.");
    return { mode: "generic", available: true, fitSport: "generic", downloadFormat: "fit", reason: "Generic timed/lap companion: complete each prescribed reps/distance step, then press LAP. Exercise/station identity, load and original endpoints remain in notes/app. Native strength/HYROX semantics and device support are unverified.", deviceTested: false };
  }
  if (["mobility", "recovery", "boxing"].includes(sport)) {
    if (steps.some(s => !["time", "lap"].includes(s.endpoint.type) || s.target.type !== "open")) return no("This generic companion supports only explicit timed/lap steps with open effort. Use the full web instructions.");
    return { mode: "generic", available: true, fitSport: "generic", downloadFormat: "fit", reason: "Generic timed/lap companion; full technique guidance stays in the app. Device compatibility is unverified.", deviceTested: false };
  }
  if (steps.some(s => s.endpoint.type === "reps")) return no("Exercise-repetition endpoints are not validated for this endurance activity profile.");
  return { mode: "native", available: true, fitSport: sport === "run" ? "running" : "cycling", downloadFormat: "fit", reason: "Structured FIT encoding supported. Transfer and execution on your device are unverified; inspect every step before training.", deviceTested: false };
}
/** Exact endpoint conversion is disclosed, never passed off as native rep/distance tracking. */
export function companionInstruction(step: CanonicalStep): string {
  const e = step.endpoint;
  const action = e.type === "reps" ? `Complete ${e.reps} reps, then press LAP.` : e.type === "distance" ? `Complete ${e.meters} m, then press LAP.` : e.type === "lap" ? "Press LAP when this step is complete." : `Continue for ${e.seconds} s.`;
  return [step.name, sportStepInstruction(step.sportDetail), action].filter(Boolean).join(" ");
}

export interface CanonicalSessionInput {
  athleteId: string; workout: Record<string, any>; prescription: unknown; profile?: TargetProfile | null;
  dateLocal: string; timezone: string;
  revisionContext?: unknown;
  environment?: DailyEnvironmentAssessment;
  safety?: { status: "clear" | "unknown" | "hold" | "urgent"; reason: string; [key: string]: unknown };
}
export function canonicalSession(input: CanonicalSessionInput): CanonicalSession {
  const { workout: w, profile, safety } = input;
  if (w.userId != null && w.userId !== input.athleteId) fail("Session does not belong to this athlete.");
  if (!SPORTS.includes(w.sport)) fail("Unsupported workout sport.");
  if (typeof w.title !== "string" || !w.title.trim()) fail("Workout title is missing.");
  finite(w.durationMin, 0, 1440, "workout duration");
  let p: any = input.prescription;
  let sport = w.sport as SessionSport;
  let verdict: CanonicalSession["verdict"] = "ready", reason = "Resolved saved prescription.";
  let steps: CanonicalStep[] = [];
  let sportStructure: SportStructure | undefined;
  let components: CanonicalSession[] | undefined;
  // A retained explicit source may be held at zero minutes after adaptation.
  // Reading its explanation never reconstructs executable steps.
  let structureHoldReason: string | undefined;
  if (w.durationMin === 0) {
    try { const held = typeof p === "string" ? JSON.parse(p) : p; if (obj(held) && typeof held.structureReviewRequired === "string") structureHoldReason = held.structureReviewRequired; } catch { /* rest remains rest */ }
  }
  if (profile?.injured || w.planDay?.dayOff || w.dayOff) {
    verdict = "rest"; reason = profile?.injured ? "A current injury restriction blocks training." : "Rest day has no workout to export.";
  } else if (safety && safety.status !== "clear") {
    verdict = safety.status === "unknown" ? "blocked" : "rest"; reason = safety.reason;
  } else if (w.durationMin === 0) {
    verdict = "rest"; reason = structureHoldReason || "Rest day has no workout to export.";
  } else {
    try {
      if (typeof p === "string") p = JSON.parse(p);
      if (!obj(p)) fail("No saved prescription. Complete the session-day check-in before training or export.");
      if (p.sport !== undefined && p.sport !== w.sport) {
        // Existing reviewed protocol adaptation substitutes gentle mobility for
        // a paused strength protocol. Keep that explicit substitution faithful.
        if (w.sport === "strength" && p.sport === "mobility" && p.verdict === "easy") sport = "mobility";
        else fail("Saved prescription sport differs from the session; refresh the plan.");
      }
      if (p.verdict === "rest" || p.durationMin === 0) { verdict = "rest"; reason = typeof p.structureReviewRequired === "string" ? p.structureReviewRequired : "The saved prescription requires rest."; }
      else {
        if(sport==="swim"&&(p.durationMin??w.durationMin)>75&&!p.sportStructure)fail("Generic swims over 75 minutes require coach review of actual swim history and explicit pool/open-water structure. This is a product review threshold, not a physiological limit.");
        if (p.verdict !== undefined && !["full", "trim", "easy", "planned"].includes(p.verdict)) fail("Unrecognized prescription safety verdict.");
        if (p.durationMin != null) positive(p.durationMin, 1440, "prescription duration");
        if (p.sportStructure !== undefined) {
          sportStructure = normalizeSportStructure(p.sportStructure, sport);
          if (sportStructure.kind === "brick") {
            const structure = sportStructure;
            components = structure.components.map(component => {
              const child = canonicalSession({ ...input, workout: { ...w, id: `${w.id}:${component.id}`, sport: component.sport, title: component.title, durationMin: component.durationMin }, prescription: { sport: component.sport, title: component.title, verdict: p.verdict, durationMin: component.durationMin, steps: component.steps, sportStructure: component.sportStructure } });
              if (child.verdict !== "ready") fail(`Component ${component.title}: ${child.reason}`);
              return child;
            });
            const estimatedMinutes = components.reduce((sum, c) => sum + c.durationMin, 0) + structure.transitions.reduce((sum, t) => sum + (t.endpoint.type === "time" ? t.endpoint.seconds / 60 : 0), 0);
            if (estimatedMinutes > (p.durationMin ?? w.durationMin) + .000001) fail("Component durations and timed transitions exceed the brick's declared time budget.");
            steps = components.flatMap((component, i) => {
              const rows: CanonicalStep[] = component.steps.map(step => ({ ...step, componentId: structure.components[i].id, componentSport: component.sport, group: `${i + 1}. ${component.title}${step.group ? ` · ${step.group}` : ""}` }));
              const transition = structure.transitions[i];
              if (transition) rows.push({ name: `Transition ${i + 1}`, zone: "z1", phase: "recovery", endpoint: transition.endpoint, seconds: transition.endpoint.type === "time" ? transition.endpoint.seconds : 0, note: transition.instruction, target: { type: "open", source: "explicit", label: "Manual transition; follow the app/manifest instructions" }, sportDetail: { kind: "transition", afterComponentId: transition.afterComponentId } });
              return rows;
            });
            if (steps.length > 1000) fail("Expanded brick exceeds the 1,000-step safety limit.");
          } else {
            const entries = sportStructureSteps(sportStructure);
            // The general CSS reference cannot establish pace for other strokes or drills.
            steps = normalizeSteps(entries.map(e => sport==="swim"&&e.detail?.kind==="pool"&&e.detail.stroke==="freestyle"&&profile?.swimPaceBase!=null?{...e.step,target:undefined}:e.step), sport, profile).map((step, i) => {
              const detail = entries[i].detail;
              return { ...step, ...(detail ? { sportDetail: detail } : {}), note: [sportStepInstruction(detail), step.note].filter(Boolean).join(" ") || undefined,
                ...(detail?.kind === "pool" && step.target.type !== "pace" ? { target: { type: "swimStroke" as const, stroke: detail.stroke, source: "explicit" as const, label: `${detail.stroke} · ${step.target.label}` } } : {}) };
            });
          }
        } else steps = normalizeSteps(p.steps, sport, profile);
        if (steps.every(s => s.endpoint.type === "time") && Math.abs(steps.reduce((sum, s) => sum + s.seconds, 0) - (p.durationMin ?? w.durationMin) * 60) > 0.001) fail("Step durations do not match the prescribed total. Review the session before exporting.");
      }
    } catch (error) { steps = []; sportStructure = undefined; components = undefined; verdict = "blocked"; reason = error instanceof SessionResolutionError || error instanceof SportStructureError ? error.message : "The saved prescription is malformed. Review it before training or export."; }
  }
  // Older adaptations may have replaced the row title with "Rest and recover".
  // Recover only its saved identity for review, never executable instructions.
  let displayTitle = typeof p?.title === "string" ? p.title : w.title;
  if (verdict === "blocked" && typeof w.originalPlan === "string") {
    try { const original = JSON.parse(w.originalPlan); if (obj(original) && typeof original.title === "string" && original.title.trim()) displayTitle = original.title; } catch { /* Keep the current saved title. */ }
  }
  steps=steps.map(step=>{if(step.target.reference)return step;const sportKey=step.componentSport??sport;const field=sportKey==="bike"?"ftp":sportKey==="swim"?"swimPaceBase":"runPaceBase";const reference=profile?.referenceEvidence?.[field];return step.target.source==="profile_reference"&&reference?{...step,target:{...step.target,reference}}:step;});
  const core = { schemaVersion: SESSION_SCHEMA_VERSION as 2, id: String(w.id || ""), athleteId: input.athleteId, dateLocal: input.dateLocal, timezone: input.timezone, title: sessionPurposeTitle(sportConsistentTitle(displayTitle, sport), steps), sport, durationMin: verdict === "ready" ? (p?.durationMin ?? w.durationMin) : 0, verdict, ...(verdict==="blocked"?{reviewRequirement:input.safety?.status==="clear"?"session_structure" as const:"current_review" as const}:{}), reason, steps, exactTimeSeconds: steps.length && steps.every(s => s.endpoint.type === "time") ? steps.reduce((sum, s) => sum + (s.endpoint.type === "time" ? s.endpoint.seconds : 0), 0) : null, capability: exportCapability(sport, steps, verdict, sportStructure, components), ...(sportStructure ? { sportStructure } : {}), ...(components ? { components } : {}) };
  const revision = createHash("sha256").update(JSON.stringify({ core, environment: input.environment ? environmentRevisionContext(input.environment) : null, source: [w.prescription, w.originalPlan, w.intensity, w.notes, w.startTime], actuals: [w.feedbackStatus, w.feedbackAt, w.feedbackNote, w.actualDurationMin, w.actualSport, w.actualDetails, w.rpe, w.completed, w.distanceKm, w.avgHr, w.avgPower, w.calories, w.preWeightKg, w.postWeightKg], profile: [profile?.ftp, profile?.lthr, profile?.runPaceBase, profile?.swimPaceBase, profile?.intensityPct, profile?.injured, profile?.units, profile?.weightKg, profile?.sweatRateMlH, profile?.sodiumMgPerL, profile?.gutTrained, profile?.nutritionContext], safety, context: input.revisionContext })).digest("hex");
  return { ...core, ...(input.environment ? { environment: input.environment } : {}), revision, revisionNumber: parseInt(revision.slice(0, 12), 16) };
}
export function requireSessionRevision(session: CanonicalSession, expected: unknown) {
  if (expected != null && expected !== session.revision) throw new SessionResolutionError("This session or its safety/targets changed. Reload the workout before downloading.", 409);
}
export function requireExportable(session: CanonicalSession) {
  if (session.verdict !== "ready") throw new SessionResolutionError(session.reason, 409);
  if (!session.capability.available) throw new SessionResolutionError(session.capability.reason, 422);
}
export function fitFilename(session: CanonicalSession): string {
  const slug = session.title.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 45).toLowerCase() || "workout";
  const id = createHash("sha256").update(`${session.athleteId}:${session.id}`).digest("hex").slice(0, 8);
  return `${session.dateLocal}-${session.sport}-${slug}-${id}-${session.revision.slice(0, 8)}.fit`;
}
