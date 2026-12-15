import { ApiError } from "./access";

type Row = Record<string, any>;
export const remoteId = /^ptrn_[A-Za-z0-9]+$/;
export const localSlot = /^(morning|noon|afternoon|evening)$/;
export function individual(row: Row, owner: string) {
  return typeof row?.id === "string" && remoteId.test(row.id) &&
    typeof row.revision === "string" && !!row.revision &&
    !row.group && !row.recurrence && !row.parts?.length &&
    Array.isArray(row.athletes) && row.athletes.length === 1 && row.athletes[0] === owner;
}
export function seconds(q: any) {
  return q?.unit === "s" && Number.isFinite(q.value) && q.value > 0 ? q.value : null;
}
export function meters(q: any) {
  const factor = q?.unit === "km" ? 1000 : q?.unit === "m" ? 1 : 0;
  return factor && Number.isFinite(q?.value) && q.value > 0 ? Math.round(q.value * factor * 1000) / 1000 : null;
}
function value(v: unknown, unit: string) {
  if (unit === "/km" && typeof v === "string" && /^\d{1,3}:[0-5]\d$/.test(v)) {
    const [m,s] = v.split(":").map(Number);
    return m * 60 + s;
  }
  if ((unit === "bpm" || unit === "W") && typeof v === "number" && Number.isInteger(v)) return v;
  return null;
}
export function targetOf(step: Row) {
  if (!Array.isArray(step?.targets) || step.targets.length !== 1) return null;
  const t = step.targets[0];
  if (t?.type === "rpe" && Number.isInteger(t.rpe) && t.rpe >= 1 && t.rpe <= 10)
    return { type:"rpe" as const, low:t.rpe as number, high:t.rpe as number };
  if (t?.type !== "raw") return null;
  const low = value(t.value,t.unit), high = value(t.value_max ?? t.value,t.unit);
  if (low == null || high == null || low <= 0 || high < low) return null;
  const type = t.unit === "W" ? "power" : t.unit === "bpm" ? "heartRate" : "pace";
  return { type, low, high };
}
function leaf(step: Row) {
  const time = seconds(step?.duration), distance = meters(step?.distance);
  const target = targetOf(step);
  if (step?.kind !== "step" || !target || !!time === !!distance ||
      (step.duration != null && time == null) || (step.distance != null && distance == null) ||
      !["warmup","work","rest","cooldown"].includes(step.intensity)) return null;
  return JSON.stringify([step.intensity,time,distance,target,step.comment ?? ""]);
}

/** A provider summary is display text. Only a fresh detail can verify a saved workout. */
export function verifiedNolioDetail(read: Row, expected: Row, owner: string, id: string) {
  if (!individual(read,owner) || read.id !== id || read.date_start !== expected.date_start ||
      read.name !== expected.name || read.sport !== expected.sport ||
      (read.time ?? null) !== (expected.time ?? null) || (read.moment ?? null) !== (expected.moment ?? null) ||
      typeof read.description !== "string" || read.description.trim() !== expected.description.trim() ||
      !seconds(expected.duration) || seconds(read.duration) !== seconds(expected.duration) ||
      seconds(read.total_duration ?? read.duration) !== seconds(expected.duration) ||
      !read.has_structured_workout || !Array.isArray(read.workout) || !read.workout.length ||
      read.workout.length !== expected.workout.length) return false;
  if (expected.distance && (!meters(expected.distance) || meters(read.distance) !== meters(expected.distance) ||
      meters(read.total_distance ?? read.distance) !== meters(expected.distance))) return false;
  return expected.workout.every((step: Row, i: number) => {
    const a = leaf(step);
    return a !== null && a === leaf(read.workout[i]);
  });
}

export async function requireNolioAssignment(actorId: string, athleteId: string) {
  if (actorId === athleteId) return;
  const { prisma } = await import("./db");
  const row = await prisma.coachAssignment.findUnique({
    where:{coachId_athleteId:{coachId:actorId,athleteId}},
    select:{status:true,consent:true},
  });
  if (row?.status !== "active" || row.consent !== "granted")
    throw new ApiError("An active assignment and athlete consent are required.",403);
}
