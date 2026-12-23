import type { Workout } from "@prisma/client";
import type { CanonicalSession } from "./canonical-session";
import { individual, remoteId, requireNolioAssignment } from "./nolio-contract";
import { nolioAuthorization, nolioRequest } from "./nolio-client";
import { reviewedPlan } from "./nolio-reconciliation";
import { manualEmailEveningTarget } from "./manual-workout-email";
import { prisma } from "./db";
import { deliveryWorkoutPreview, type DeliveryWorkoutPreview } from "./delivery-workout-preview";
import { dateKey, localDate } from "./dates";
import { hasWorkoutReport } from "./calendar-workouts";
import type { GraphicStep } from "./workout-graphic";
import type { ManualWorkoutEmailLanguage } from "./manual-workout-email-locale";

export type NolioEveningPreview = { preview: DeliveryWorkoutPreview; graphic: GraphicStep[]; providerRevision: string };
type Binding = { actorId: string; after: string | null };

/** The provider plan exists independently of today's readiness. Only an exact,
 * previously reviewed individual binding is eligible for this non-executable
 * evening preview. Do not copy names, notes, health data or arbitrary text. */
export function buildNolioEveningPreview(input: {
  userId: string; workout: Workout; session: CanonicalSession; now: Date;
  language: ManualWorkoutEmailLanguage; owner: string; identity: Record<string, unknown>;
  remote: Record<string, any>; binding: Binding;
}): NolioEveningPreview | null {
  const { userId, workout: w, session, now, language, owner, identity, remote, binding } = input;
  try {
    if (w.userId !== userId || session.athleteId !== userId || session.id !== w.id ||
        !w.planned || hasWorkoutReport(w) || w.source !== "nolio-planned" ||
        dateKey(w.date, session.timezone) !== session.dateLocal || !binding.actorId ||
        w.nolioReceipt || w.deliveryId || !w.nolioRemoteId || !remoteId.test(w.nolioRemoteId) ||
        identity.id !== owner || identity.timezone !== session.timezone ||
        manualEmailEveningTarget(session.timezone, now) !== session.dateLocal ||
        !individual(remote, owner) || remote.id !== w.nolioRemoteId || remote.date_start !== session.dateLocal) return null;
    const base = JSON.parse(w.originalPlan || "null");
    const stored = JSON.parse(w.prescription || "null");
    const saved = stored?.savedPlan?.verdict === "planned" ? stored.savedPlan : stored;
    const evidence = JSON.parse(binding.after || "null");
    if (!base || !saved?.reviewedImport || saved.verdict !== "planned" || !evidence?.session?.reviewedImport ||
        !base.bindingRevision || base.bindingRevision !== remote.revision || evidence.providerRevision !== remote.revision) return null;
    const plan = reviewedPlan(remote, w.sport, w.type);
    if (plan.sport !== w.sport || plan.type !== w.type || plan.durationMin !== w.durationMin || plan.startTime !== w.startTime ||
        base.sport !== plan.sport || base.type !== plan.type || base.durationMin !== plan.durationMin ||
        base.startTime !== plan.startTime || (base.moment ?? null) !== plan.moment ||
        saved.sport !== plan.sport || saved.durationMin !== plan.durationMin ||
        evidence.session.sport !== plan.sport || evidence.session.durationMin !== plan.durationMin ||
        JSON.stringify(saved.steps) !== JSON.stringify(plan.steps) || JSON.stringify(evidence.session.steps) !== JSON.stringify(plan.steps)) return null;
    const preview = deliveryWorkoutPreview(w, { ...session, language }, localDate(session.dateLocal, session.timezone));
    if (!preview) return null;
    const es = language === "es";
    const phases: Record<string, string> = es
      ? { warmup: "Calentamiento", active: "Trabajo principal", recovery: "Recuperación", cooldown: "Vuelta a la calma" }
      : { warmup: "Warm-up", active: "Main set", recovery: "Recovery", cooldown: "Cool-down" };
    const graphic: GraphicStep[] = plan.steps.map(step => ({
      name: phases[step.phase], seconds: step.seconds, zone: step.zone, phase: step.phase as GraphicStep["phase"],
    }));
    preview.heading = es ? "Plan de Nolio revisado — vista previa, no autorizado para ejecutar" : "Reviewed Nolio plan — preview, not cleared to execute";
    preview.steps = plan.steps.map((step: {phase: string; seconds: number; zone: string; target: {rpe: number}}, index: number) => {
      const mins = Math.floor(step.seconds / 60), secs = step.seconds % 60;
      const duration = mins ? `${mins} min${secs ? ` ${secs} s` : ""}` : `${secs} s`;
      return `${index + 1}. ${phases[step.phase]} · ${duration} · ${step.zone.toUpperCase()} · RPE ${step.target.rpe}/10`;
    });
    preview.caution = es
      ? "Bloques previstos en Nolio; la preparación de mañana puede cambiarlos. Comprueba el entrenamiento en Garmin Connect y sincroniza tu reloj. No se ha confirmado la recepción ni se adjunta un FIT."
      : "These are the scheduled Nolio blocks; tomorrow's readiness may change them. Check Garmin Connect and sync your watch. Device receipt is not confirmed, and no FIT is attached.";
    return { preview, graphic, providerRevision: remote.revision };
  } catch { return null; }
}

/** No publishing or device writes. Recheck current assignment and connector after readback. */
export async function readNolioEveningPreview(userId: string, w: Workout, session: CanonicalSession, now: Date, language: ManualWorkoutEmailLanguage): Promise<NolioEveningPreview | null> {
  if (w.userId !== userId || !w.nolioRemoteId || !remoteId.test(w.nolioRemoteId)) return null;
  try {
    const { token, owner, scope } = await nolioAuthorization(userId);
    if (!scope?.split(/\s+/).includes("planned:read")) return null;
    const [remote, identity, binding] = await Promise.all([
      nolioRequest(token, "planned/trainings/" + w.nolioRemoteId + "/"), nolioRequest(token, "me/"),
      prisma.auditLog.findFirst({ where: { subjectId: userId, entityId: w.id, action: "workout.nolio_bound" }, orderBy: [{createdAt:"desc"}, {id:"desc"}], select: { actorId: true, after: true } }),
    ]);
    if (!binding) return null;
    const result = buildNolioEveningPreview({userId, workout: w, session, now, language, owner, identity, remote, binding});
    if (!result) return null;
    await requireNolioAssignment(binding.actorId, userId);
    const active = await prisma.connector.findFirst({ where: { userId, provider: "nolio", externalRef: owner, status: "connected", scope }, select: { id: true } });
    return active ? result : null;
  } catch { return null; }
}
