import { onBridge } from "./nolio-bridge";
import { bridgeWindow, deliverBridge } from "./nolio-digest";
import { manualEmailLanguage } from "./manual-workout-email-locale";
import { prisma } from "./db";
import { SessionResolutionError } from "./canonical-session";
import { workoutRevision } from "./workout-update";
import { addDaysKey, dayBounds, dateKey, localDate } from "./dates";
import { effectivePrescription } from "./effective-prescription";
import { buildPrivateSafeSessionDownload } from "./fit-export";
import { manualWorkoutEmail } from "./manual-workout-email-template";
import { manualWorkoutEmailContent } from "./manual-workout-email-content";
import { buildUniversalWorkoutCard } from "./universal-workout-card-server";
import { renderUniversalWorkoutPng } from "./universal-workout-render";
import { eligibleManualEmail, manualEmailActionable, manualEmailChanged, manualEmailConfigured, manualEmailDue, manualEmailKey, manualEmailOrigin, manualEmailEveningTarget } from "./manual-workout-email";
import { sendManualEmail } from "./manual-workout-email-transport";
import { savedPlanEmailPreview, plannedWorkoutDeliverySteps } from "./delivery-workout-preview";
import { readDeliveryWorkout } from "./delivery-session";
import { currentWorkoutWhere, requiresNolioReview } from "./calendar-workouts";
import type { readNolioEveningPreview } from "./nolio-evening-preview";

async function snapshot(userId: string, sessionId: string) {
  const workout = await prisma.workout.findFirst({ where: { id: sessionId, userId } });
  if (!workout || !workout.planned || workout.feedbackStatus === "skipped") return { kind: "cancelled" as const, revision: "cancelled", resolved: null, workout };
  if (workout.completed || workout.feedbackStatus) return null;
  let resolved: Awaited<ReturnType<typeof effectivePrescription>>;
  try { resolved = await effectivePrescription(userId, sessionId); }
  catch (error) {
    if (!(error instanceof SessionResolutionError)) throw error;
    return { kind: "held" as const, revision: `invalid:${workoutRevision(workout)}`, resolved: null, workout, guarded: requiresNolioReview(userId, workout) };
  }
  if (!resolved) return null;
  const audit = await prisma.auditLog.findFirst({ where: { subjectId: userId, entityId: sessionId, action: "workout.approved" }, orderBy: { createdAt: "desc" } });
  let confirmed: string | null = null;
  try { confirmed = audit?.after ? JSON.parse(audit.after).revision : null; } catch { /* malformed historical evidence never confirms */ }
  // Manual Garmin MVP supports single FIT files only, not ZIP multisport bundles.
  const ready = manualEmailActionable(resolved.canonical, workout, confirmed) && resolved.canonical.capability.downloadFormat !== "zip";
  return { kind: ready ? "ready" as const : "held" as const, revision: resolved.canonical.revision, resolved, workout,
    ...(requiresNolioReview(userId, workout) && { guarded: true }) };
}

/** Reconciliation sees effective revisions (including safety/check-in changes),
 * not just explicit workout edits. It never bypasses athlete approval. */
export async function reconcileManualWorkoutEmails(now = new Date(), onlyUserId?: string, dependencies: { resolve: typeof snapshot; send: typeof sendManualEmail; clock: () => Date; eveningPreviewEnabled?: boolean; readEveningNolio?: typeof readNolioEveningPreview } = {
  resolve: snapshot, send: sendManualEmail, clock: () => new Date(),
  eveningPreviewEnabled: process.env.ENABLE_JMM_EVENING_WORKOUT_PREVIEW === "true",
}) {
  if (!manualEmailConfigured()) return { enabled: false, queued: 0, accepted: 0 };
  const origin = manualEmailOrigin();
  // Roll out deliberately; toggling the pilot replaces routine same-day mail, not explicit revision notices.
  const eveningPilot = dependencies.eveningPreviewEnabled === true;
  await prisma.manualWorkoutEmailOutbox.updateMany({ where: { status: "sending", attemptedAt: { lt: new Date(now.getTime() - 5 * 60_000) } }, data: { status: "unknown", error: "Interrupted attempt; no automatic resend." } });
  const preferences = await prisma.manualWorkoutEmailPreference.findMany({ where: { enabled: true, ...(onlyUserId ? { userId: onlyUserId } : {}) }, include: { user: { select: { id: true, email: true, timezone: true, language: true, profile:{select:{weightKg:true}} } } }, take: 500 });
  let queued = 0, accepted = 0, unsupportedLanguage = 0;
  for (const pref of preferences) {
    const language = manualEmailLanguage(pref.user.language);
    if (!language) { unsupportedLanguage++; continue; }
    if (!eligibleManualEmail(pref, pref.user.email) || pref.timezone !== pref.user.timezone) continue;
    if(onBridge(pref.userId)) {
      const window = bridgeWindow(now,pref);
      if(window && pref.daily) {
        const status = await deliverBridge({user:pref.user,window,channel:"email",origin,recipient:pref.user.email,
          allowed:async()=>{
            const fresh=await prisma.manualWorkoutEmailPreference.findUnique({where:{userId:pref.userId},include:{user:{select:{email:true,timezone:true}}}});
            return !!fresh && fresh.user.email===pref.user.email && fresh.user.timezone===pref.timezone &&
              fresh.updatedAt.getTime()===pref.updatedAt.getTime() && eligibleManualEmail(fresh,fresh.user.email) &&
              bridgeWindow(dependencies.clock(),fresh)?.day===window.day;
          },
          send:({subject,text,html})=>dependencies.send({to:pref.user.email,subject,text,html})
        }).catch(()=>"held");
        if(status==="accepted"){ queued++; accepted++; }
      }
      continue;
    }
    const bounds = dayBounds(pref.timezone, now);
    const evening = eveningPilot || pref.eveningPreview;
    const eveningTarget = evening ? manualEmailEveningTarget(pref.timezone, now) : null;
    const queryEnd = eveningTarget ? localDate(addDaysKey(eveningTarget, 1), pref.timezone) : bounds.end;
    const activePlan = await prisma.trainingPlan.findFirst({ where: { userId: pref.userId, status: "active" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true } });
    const [workouts, prior, queuedRows] = await Promise.all([
      prisma.workout.findMany({ where: { AND: [currentWorkoutWhere(pref.userId, activePlan?.id ?? null), { date: { gte: bounds.start, lt: queryEnd }, planned: true }] }, select: { id: true }, take: 100 }),
      prisma.manualWorkoutEmailOutbox.findMany({ where: { userId: pref.userId, createdAt: { gte: new Date(now.getTime() - 2 * 86400000) }, status: { in: ["accepted", "unknown", "sending"] }, NOT:{kind:{startsWith:"bridge-"}} }, orderBy: { createdAt: "desc" }, take: 200 }),
      prisma.manualWorkoutEmailOutbox.findMany({ where: { userId: pref.userId, status: "queued" }, orderBy: { createdAt: "asc" }, take: 200 }),
    ]);
    for (const sessionId of new Set([...workouts.map(w => w.id), ...prior.map(p => p.sessionId), ...queuedRows.map(p => p.sessionId)])) {
      const resolveState = async () => {
        if (!await readDeliveryWorkout(prisma, pref.userId, sessionId)) return { kind: "cancelled" as const, revision: "retired", resolved: null, workout: null };
        const value = await dependencies.resolve(pref.userId, sessionId);
        if (value?.resolved && value.resolved.canonical.dateLocal !== bounds.key) value.kind = "held";
        return value;
      };
      const previous = prior.find(p => p.sessionId === sessionId);
      const state = await resolveState();
      if (!state) continue;
      if (state.kind === "cancelled" && !previous) {
        await prisma.manualWorkoutEmailOutbox.updateMany({ where: { userId: pref.userId, sessionId, status: "queued" }, data: { status: "superseded", error: "Session is no longer current; no email was sent." } });
        continue;
      }
      const sessionDate = state.resolved?.canonical.dateLocal || (state.workout?.date ? dateKey(state.workout.date, pref.timezone) : bounds.key);
      const isEveningPreview = eveningTarget === sessionDate && state.kind === "held" && Boolean(state.resolved && state.workout);
      // Only a newly selected schedule can upgrade a held preview to an approval
      // email. Preserve the original installation-wide pilot and its consent.
      if (isEveningPreview && previous && !pref.eveningPreview) continue;
      if (evening && !isEveningPreview && (!previous ||
          (!pref.eveningPreview && previous.kind === "held" && state.kind !== "cancelled"))) continue;
      if (!isEveningPreview && sessionDate !== bounds.key) {
        // A moved or future session invalidates a previously sent file, but does not export tomorrow's plan.
        if (!previous || !pref.revisions) continue;
        state.kind = "held";
      }
      const changed = manualEmailChanged(previous, state);
      if (previous && !changed) continue;
      if (changed ? !pref.revisions : !pref.daily) continue;
      if (!isEveningPreview && !changed && !manualEmailDue({ dateLocal: sessionDate, timezone: pref.timezone, startTime: state.workout?.startTime || null, minuteOfDay: pref.minuteOfDay, leadMinutes: pref.leadMinutes }, now)) continue;
      // New actionable files are never sent after the scheduled start.
      if (state.kind === "ready" && state.workout?.startTime && !manualEmailDue({ dateLocal: bounds.key, timezone: pref.timezone, startTime: state.workout.startTime, minuteOfDay: changed ? 0 : pref.minuteOfDay, leadMinutes: pref.leadMinutes }, now)) continue;
      const kind = state.kind === "ready" && previous ? "revised" : state.kind;
      // Readiness context can change without changing tomorrow's Nolio plan.
      // One evening slot per bound provider revision avoids another email for
      // the same planned blocks. This key is not approval/readback evidence.
      let boundEveningRevision: string | null = null;
      if (isEveningPreview && state.workout?.source === "nolio-planned" && !state.workout.nolioReceipt) {
        try {
          const candidate = JSON.parse(state.workout.originalPlan || "null")?.bindingRevision;
          if (typeof candidate === "string" && candidate.length > 0) boundEveningRevision = candidate;
        } catch { /* invalid binding is rejected at provider readback */ }
      }
      const dedupeKey = boundEveningRevision
        ? manualEmailKey(pref.userId, sessionId, sessionDate, `nolio-evening:${boundEveningRevision}`)
        : isEveningPreview && !previous
          ? manualEmailKey(pref.userId, sessionId, sessionDate, "evening-preview")
          : manualEmailKey(pref.userId, sessionId, state.revision, `${kind}:${previous?.id || "initial"}:${language}`);
      let row = await prisma.manualWorkoutEmailOutbox.upsert({ where: { dedupeKey }, update: {}, create: { userId: pref.userId, sessionId, revision: state.revision, kind, dedupeKey, recipient: pref.recipient! } });
      // These states are only written before the SMTP boundary, so requeue is safe
      // after consent/source becomes eligible again. Never requeue sent/ambiguous rows.
      if (["superseded", "cancelled", "review"].includes(row.status)) {
        const restored = await prisma.manualWorkoutEmailOutbox.updateMany({ where: { id: row.id, status: { in: ["superseded", "cancelled", "review"] } }, data: { status: "queued", attemptedAt: null, error: null } });
        if (restored.count) row = { ...row, status: "queued" };
      }
      // A stale, definitely unsent preview can be refreshed without opening a second delivery slot.
      if (isEveningPreview && (!previous || boundEveningRevision) && row.revision !== state.revision && ["queued", "superseded"].includes(row.status)) {
        const refreshed = await prisma.manualWorkoutEmailOutbox.updateMany({ where: { id: row.id, revision: row.revision, status: { in: ["queued", "superseded"] } }, data: { revision: state.revision, status: "queued" } });
        if (!refreshed.count) continue;
        row = { ...row, revision: state.revision, status: "queued" };
      }
      if (row.status !== "queued") continue;
      queued++;
      await prisma.manualWorkoutEmailOutbox.updateMany({ where: { userId: pref.userId, sessionId, status: "queued", id: { not: row.id } }, data: { status: "superseded" } });
      const dispatchKey = manualEmailKey(pref.userId, sessionId, "dispatch", "lock");
      await prisma.manualWorkoutEmailDispatch.upsert({ where: { key: dispatchKey }, create: { key: dispatchKey, leasedUntil: new Date(0) }, update: {} });
      const locked = await prisma.manualWorkoutEmailDispatch.updateMany({ where: { key: dispatchKey, leasedUntil: { lt: new Date() } }, data: { outboxId: row.id, leasedUntil: new Date(Date.now() + 5 * 60_000) } });
      if (!locked.count) continue;
      const claimed = await prisma.manualWorkoutEmailOutbox.updateMany({ where: { id: row.id, status: "queued", revision: row.revision }, data: { status: "sending", attemptedAt: new Date() } });
      if (!claimed.count) {
        await prisma.manualWorkoutEmailDispatch.updateMany({ where: { key: dispatchKey, outboxId: row.id }, data: { outboxId: null, leasedUntil: new Date(0) } });
        continue;
      }
      try {
        // Re-read authorization and effective workout immediately before building/sending.
        const [freshPref, freshUser, fresh] = await Promise.all([
          prisma.manualWorkoutEmailPreference.findUnique({ where: { userId: pref.userId } }),
          prisma.user.findUnique({ where: { id: pref.userId }, select: { email: true, timezone: true, language: true } }),
          resolveState(),
        ]);
        const purposeAllowed = freshPref?.eveningPreview === pref.eveningPreview &&
          (changed ? freshPref?.revisions : freshPref?.daily);
        if (!freshPref || !freshUser || freshUser.language !== language || !eligibleManualEmail(freshPref, freshUser.email) || freshPref.recipient !== row.recipient || freshPref.timezone !== freshUser.timezone || !purposeAllowed || !fresh || fresh.revision !== row.revision || fresh.kind !== (kind === "revised" ? "ready" : kind)) {
          await prisma.manualWorkoutEmailOutbox.update({ where: { id: row.id }, data: { status: "superseded" } });
          continue;
        }
        const guarded = kind !== "cancelled" && "guarded" in fresh && !!fresh.guarded;
        // A reviewed Nolio binding is a real planned session, not an unassigned
        // JMM draft. Verify the provider schedule independently of session-day
        // readiness. This branch never approves, publishes or exports a FIT.
        const nolioEvening = isEveningPreview && guarded && fresh.workout?.source === "nolio-planned" && !fresh.workout.nolioReceipt;
        const readEveningNolio = dependencies.readEveningNolio || (async (...args: Parameters<typeof readNolioEveningPreview>) =>
          (await import("./nolio-evening-preview")).readNolioEveningPreview(...args));
        const nolioPreview = nolioEvening && fresh.workout && fresh.resolved
          ? await readEveningNolio(pref.userId, fresh.workout, fresh.resolved.canonical, dependencies.clock(), language) : null;
        if (guarded && (!fresh.workout || !fresh.resolved || (nolioEvening ? !nolioPreview :
            !await (await import("./notification-plan")).notificationPlanMatches(pref.userId, fresh.workout, fresh.resolved.canonical)))) {
          await prisma.manualWorkoutEmailOutbox.update({ where: { id: row.id }, data: {
            status: "review", error: "Review the Nolio link, revision and completed activity before delivery.",
          } });
          continue;
        }
        const actionable = (kind === "ready" || kind === "revised") && fresh.resolved;
        const content = actionable ? manualWorkoutEmailContent(actionable.canonical, actionable.nutrition, fresh.workout?.startTime || null, false, language, actionable.targetProfile?.units) : null;
        if(content && actionable){
          content.graphic=renderUniversalWorkoutPng(buildUniversalWorkoutCard(actionable.canonical,actionable.nutrition,language,fresh.workout?.startTime||null,actionable.targetProfile?.units));
          content.plan.graphicCid="workout-profile@jmm";
          content.plan.graphicAlt=content.plan.steps.join("; ");
        }
        const heldPreview = nolioPreview?.preview ?? (kind === "held" && fresh.resolved && fresh.workout ? savedPlanEmailPreview(fresh.workout, pref.userId, { ...fresh.resolved.canonical, language }, isEveningPreview ? localDate(sessionDate, pref.timezone) : dependencies.clock()) : null);
        if (heldPreview && !nolioPreview) {
          heldPreview.steps = plannedWorkoutDeliverySteps(fresh.workout, pref.userId, freshPref.timezone, language);
          if (heldPreview.steps.length) heldPreview.caution = language === "es"
            ? "Estos son los bloques previstos. Revisa cualquier ajuste en JMM antes de entrenar."
            : "These are the planned blocks. Review any adjustments in JMM before training.";
        }
        const plannedRest = kind === "held" && fresh.workout?.planned && fresh.workout.durationMin === 0 && fresh.resolved?.canonical.verdict === "rest";
        const email = manualWorkoutEmail({ language, kind, nolioDelivery: guarded, workoutSport: actionable ? actionable.canonical.sport : undefined, dateLabel: fresh.resolved?.canonical.dateLocal || bounds.key, revision: row.revision.slice(0, 8), workoutUrl: `${origin}/daily?sessionId=${encodeURIComponent(sessionId)}`, settingsUrl: `${origin}/workout-email/settings`, ...(content ? { readyPlan: content.plan } : {}), ...(heldPreview ? { heldPreview } : {}), plannedRest, eveningPreview: isEveningPreview, nolioPlannedGraphic: !!nolioPreview });
        const download = actionable && !guarded ? buildPrivateSafeSessionDownload(actionable.canonical) : null;
        const attachments = [
          ...(download ? [{ filename: download.filename, content: Buffer.from(download.bytes) }] : []),
          ...(content?.graphic ? [{ filename: "workout-profile.png", content: content.graphic, cid: "workout-profile@jmm" }] : []),
          ...(nolioPreview ? [{ filename: "planned-nolio-profile.png", content: (await import("./workout-graphic")).renderDayPng([nolioPreview.graphic]), cid: "planned-nolio-profile@jmm" }] : []),
        ];
        // Last-moment source/consent/time check after potentially expensive FIT/PNG work.
        const [lastPref, lastUser, last] = await Promise.all([
          prisma.manualWorkoutEmailPreference.findUnique({ where: { userId: pref.userId } }),
          prisma.user.findUnique({ where: { id: pref.userId }, select: { email: true, timezone: true, language: true } }),
          resolveState(),
        ]);
        const sendNow = dependencies.clock();
        const due = lastPref?.eveningPreview === pref.eveningPreview &&
          lastPref?.minuteOfDay === pref.minuteOfDay && lastPref?.leadMinutes === pref.leadMinutes && (isEveningPreview
          ? manualEmailEveningTarget(pref.timezone, sendNow) === sessionDate && last?.resolved?.canonical.dateLocal === sessionDate
          : dateKey(sendNow, pref.timezone) === bounds.key && (!actionable || (last?.resolved && manualEmailDue({ dateLocal: last.resolved.canonical.dateLocal, timezone: lastUser?.timezone || pref.timezone, startTime: last.workout?.startTime || null, minuteOfDay: changed ? 0 : lastPref?.minuteOfDay ?? pref.minuteOfDay, leadMinutes: lastPref?.leadMinutes ?? pref.leadMinutes }, sendNow))));
        if (!lastPref || !lastUser || lastUser.language !== language || !eligibleManualEmail(lastPref, lastUser.email) || lastPref.recipient !== row.recipient || lastPref.timezone !== lastUser.timezone || !(changed ? lastPref.revisions : lastPref.daily) || !last || last.revision !== row.revision || last.kind !== (kind === "revised" ? "ready" : kind) || !due ||
            last.workout?.nolioRemoteId !== fresh.workout?.nolioRemoteId || last.workout?.nolioReceipt !== fresh.workout?.nolioReceipt) {
          await prisma.manualWorkoutEmailOutbox.update({ where: { id: row.id }, data: { status: "superseded" } });
          continue;
        }
        if (nolioPreview) {
          const checked = last.workout && last.resolved ? await readEveningNolio(pref.userId, last.workout, last.resolved.canonical, dependencies.clock(), language) : null;
          // Provider verification can take time. Recheck recipient consent and
          // local ownership/revision again before crossing the SMTP boundary.
          const [finalPref, finalUser, finalState] = await Promise.all([
            prisma.manualWorkoutEmailPreference.findUnique({ where: { userId: pref.userId } }),
            prisma.user.findUnique({ where: { id: pref.userId }, select: { email: true, timezone: true, language: true } }),
            resolveState(),
          ]);
          if (!checked || JSON.stringify(checked) !== JSON.stringify(nolioPreview) || manualEmailEveningTarget(pref.timezone, dependencies.clock()) !== sessionDate ||
              !finalPref || !finalUser || finalUser.language !== language || !eligibleManualEmail(finalPref, finalUser.email) ||
              finalPref.recipient !== row.recipient || finalPref.timezone !== pref.timezone || finalUser.timezone !== pref.timezone ||
              finalPref.eveningPreview !== pref.eveningPreview || !(changed ? finalPref.revisions : finalPref.daily) ||
              !finalState || finalState.kind !== "held" || finalState.revision !== row.revision ||
              finalState.workout?.nolioRemoteId !== last.workout?.nolioRemoteId || finalState.workout?.nolioReceipt !== last.workout?.nolioReceipt ||
              finalState.workout?.prescription !== last.workout?.prescription || finalState.workout?.originalPlan !== last.workout?.originalPlan) {
            await prisma.manualWorkoutEmailOutbox.update({ where: { id: row.id }, data: { status: "review", error: "The Nolio plan changed or could not be verified before sending." } });
            continue;
          }
        }
        const leaseNow = new Date();
        const stillOwner = await prisma.manualWorkoutEmailDispatch.updateMany({ where: { key: dispatchKey, outboxId: row.id, leasedUntil: { gt: leaseNow } }, data: { leasedUntil: new Date(leaseNow.getTime() + 5 * 60_000) } });
        if (!stillOwner.count) {
          await prisma.manualWorkoutEmailOutbox.update({ where: { id: row.id }, data: { status: "superseded" } });
          continue;
        }
        const receipt = await dependencies.send({ to: row.recipient, ...email, attachments });
        await prisma.manualWorkoutEmailOutbox.update({ where: { id: row.id }, data: { status: receipt.status, receiptId: receipt.receiptId || null, acceptedAt: receipt.status === "accepted" ? new Date() : null } });
        if (receipt.status === "accepted") accepted++;
      } catch {
        // Includes accepted SMTP followed by a failed database write. Never requeue.
        await prisma.manualWorkoutEmailOutbox.updateMany({ where: { id: row.id, status: "sending" }, data: { status: "unknown", error: "Outcome requires review. No automatic retry." } }).catch(() => {});
      } finally {
        await prisma.manualWorkoutEmailDispatch.updateMany({ where: { key: dispatchKey, outboxId: row.id }, data: { outboxId: null, leasedUntil: new Date(0) } }).catch(() => {});
      }
    }
  }
  return { enabled: true, queued, accepted, unsupportedLanguage };
}
