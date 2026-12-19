import { prisma } from "./db";
import { dayBounds } from "./dates";
import { generateAndDeliverActivityReport } from "./activity-report";
import type { Prisma } from "@prisma/client";
import { mergeProviderMeasurements } from "./sport-measurements";

// Provider records remain the source of measured results. A fulfilled plan is
// linked to the import so it is never counted a second time in training load.
export async function storeActivity(
  userId: string,
  timezone: string,
  activity: any,
  options: { beforeWrite?: (tx: Prisma.TransactionClient) => Promise<void> } = {},
): Promise<boolean> {
  if (
    !activity.externalId ||
    !Number.isFinite(new Date(activity.date).getTime()) ||
    !Number.isFinite(activity.durationMin) ||
    activity.durationMin <= 0
  )
    throw new Error("Activity has invalid date or duration");
  let savedId: string | null = null;
  let corrected = false;
  let hadReport = false;
  const created = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
    await options.beforeWrite?.(tx);
    const existing = await tx.workout.findFirst({
      where: {
        userId,
        externalId: activity.externalId,
        source: activity.source,
      },
    });
    if (existing) {
      if(activity.source==="garmin_direct"&&activity.actualDetails)activity={...activity,actualDetails:mergeProviderMeasurements(existing.actualDetails,activity.actualDetails)};
      const fields = [
        "sport",
        "title",
        "date",
        "durationMin",
        "distanceKm",
        "avgHr",
        "maxHr",
        "avgPower",
        "np",
        "tss",
        "calories",
        "notes",
        "actualDetails",
      ];
      const updatedFields = Object.fromEntries(fields
        .filter(key => activity[key] !== undefined && (key !== "actualDetails" || (activity.source === "garmin_direct" && typeof activity[key] === "string")))
        .map(key => [key, activity[key]]));
      const changed = Object.entries(updatedFields).some(([key, value]) =>
        JSON.stringify(value) !== JSON.stringify(existing[key as keyof typeof existing]));
      if (!changed && existing.actualDurationMin === activity.durationMin) return false;
      await clearActivityLinks(tx, userId, [existing.id]);
      await tx.workout.update({
        where: { id: existing.id },
        data: { ...updatedFields, actualDurationMin: activity.durationMin, insights: null },
      });
      savedId = existing.id;
      corrected = true;
      hadReport = !!existing.insights;
      await matchActivity(tx, userId, timezone, { ...existing, ...activity, id: existing.id });
      return false;
    }
    // Preserve each provider's observation. Cross-provider reconciliation is a
    // read-time evidence decision, never grounds to discard a provider record.
    const fields = [
      "date",
      "sport",
      "title",
      "durationMin",
      "distanceKm",
      "avgHr",
      "maxHr",
      "avgPower",
      "np",
      "tss",
      "calories",
      "source",
      "notes",
      "externalId",
      "actualDetails",
    ];
    const data = Object.fromEntries(
      fields
        .filter((k) => activity[k] !== undefined && (k!=="actualDetails" || (activity.source==="garmin_direct"&&typeof activity[k]==="string")))
        .map((k) => [k, activity[k]]),
    );
    const saved = await tx.workout.create({
      data: {
        userId,
        type: "endurance",
        planned: false,
        completed: true,
        actualDurationMin: activity.durationMin,
        ...data,
      } as any,
    });
    savedId = saved.id;
    await matchActivity(tx, userId, timezone, saved);
    return true;
  });
  // New activity → KCoach Activity Report (post-activity narrative, owner
  // request 2026-09-26): computed from stored history, persisted on the
  // workout, pushed to the athlete's Telegram if opted in. Report generation
  // must never fail the ingest that produced it.
  // FLOOD GUARD (Codex review P1-8): reports/notifications are for LIVE
  // training only. Historical backfill (first-connect imports of months of
  // activities) generates silently — otherwise one connect = hundreds of
  // Telegram messages.
  if (
    (created || corrected) &&
    activity.source !== "garmin_direct" &&
    savedId &&
    (hadReport || Date.now() - new Date(activity.date).getTime() < 48 * 3600000)
  )
    await generateAndDeliverActivityReport(userId, timezone, savedId, { deliver: created }).catch(
      () => {},
    );
  return created;
}

// A duration alone cannot distinguish a morning interval session from an
// evening easy run. Abstain whenever more than one prescription could fit.
export function selectUnambiguousPlan<T extends { durationMin: number }>(
  candidates: T[], actualDurationMin: number,
): T | null {
  const eligible = candidates.filter(w =>
    Math.abs(w.durationMin - actualDurationMin) <= Math.max(10, w.durationMin * 0.3));
  return eligible.length === 1 ? eligible[0] : null;
}

async function matchActivity(tx: any, userId: string, timezone: string, activity: any) {
  const { start, end } = dayBounds(timezone, new Date(activity.date));
  const candidates = await tx.workout.findMany({ where: {
    userId, planned: true, completed: false, matchedPlanId: null,
    feedbackStatus: null,
    AND: [
      { OR: [{ source: null }, { source: { notIn: ["superseded-plan", "superseded-starter", "superseded-starter-rest"] } }] },
      { OR: [{ planDay: null }, { planDay: { plan: { userId, status: "active" } } }] },
    ],
    sport: activity.sport, date: { gte: start, lt: end },
  }});
  const best = selectUnambiguousPlan<any>(candidates, activity.durationMin);
  // Keep drafts in the ambiguity check. Removing them first could make a
  // second session appear to be the only match. Never credit a provisional
  // draft on duration alone, even when this is the sole candidate.
  if (!best) return;
  if (!best.approved && best.prescription != null) {
    // Imports also run without the notification stack. Keep legacy plans
    // eligible, but abstain when a saved prescription cannot be verified.
    try {
      const plan = typeof best.prescription === "string"
        ? JSON.parse(best.prescription) : best.prescription;
      if (!plan || typeof plan !== "object" || Array.isArray(plan) ||
          plan.planningStatus === "provisional") return;
    } catch { return; }
  }
  await tx.workout.update({ where: { id: best.id },
    data: { completed: true, matchedPlanId: activity.id } });
}

async function clearActivityLinks(tx: any, userId: string, activityIds: string[]) {
  // Preserve explicit athlete/coach feedback; only retract automatic completion.
  await tx.workout.updateMany({ where: { userId, planned: true,
    matchedPlanId: { in: activityIds }, feedbackStatus: null },
    data: { completed: false, matchedPlanId: null } });
  await tx.workout.updateMany({ where: { userId, planned: true,
    matchedPlanId: { in: activityIds } }, data: { matchedPlanId: null } });
}

export async function deleteImportedActivities(userId: string, source: string, externalIds: string[]) {
  if (!externalIds.length) return { count: 0 };
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
    const rows = await tx.workout.findMany({ where: { userId, source,
      planned: false, externalId: { in: externalIds } }, select: { id: true } });
    await clearActivityLinks(tx, userId, rows.map(row => row.id));
    const deleted = await tx.workout.deleteMany({ where: { userId, source,
      planned: false, id: { in: rows.map(row => row.id) } } });
    return deleted;
  });
}
