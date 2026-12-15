import type { Workout } from "@prisma/client";
import type { CanonicalSession } from "./canonical-session";
import { individual, remoteId, requireNolioAssignment } from "./nolio-contract";
import { nolioAuthorization, nolioRequest } from "./nolio-client";
import { checkNolioCompletion } from "./nolio-results";
import { dateKey } from "./dates";
import { prisma } from "./db";
import { requiresNolioReview } from "./calendar-workouts";

type Plan = Pick<Workout, "id" | "userId" | "nolioReceipt" | "nolioRemoteId" | "originalPlan" |
  "prescription" | "source" | "deliveryId" | "startTime" | "sport" | "durationMin" | "approved">;

/** Read only. Never publish, create a receipt, or infer device delivery here. */
export async function notificationPlanMatches(userId: string, w: Plan, session: CanonicalSession) {
  if (!requiresNolioReview(userId, w)) return true;
  const id = w.nolioRemoteId;
  if (w.userId !== userId || session.athleteId !== userId || session.id !== w.id ||
      !id || !remoteId.test(id) || w.deliveryId) return false;
  try {
    const receipt = JSON.parse(w.nolioReceipt || "null");
    const base = JSON.parse(w.originalPlan || "null");
    const revision = receipt ? receipt.revision : base?.bindingRevision;
    if (!revision) return false;
    if (receipt) {
      if (receipt.status !== "published" || receipt.id !== id || receipt.sourceRevision !== session.revision) return false;
    } else if (w.source !== "nolio-planned" || !JSON.parse(w.prescription || "null")?.reviewedImport ||
        base.sport !== w.sport || base.durationMin !== w.durationMin || base.startTime !== w.startTime) return false;
    const { token, owner, scope } = await nolioAuthorization(userId);
    if (receipt && receipt.owner !== owner) return false;
    const [remote, identity] = await Promise.all([
      nolioRequest(token, "planned/trainings/" + id + "/"), nolioRequest(token, "me/"),
    ]);
    if (identity.id !== owner || !identity.timezone || (w.startTime && identity.timezone !== session.timezone) ||
        !individual(remote, owner) || remote.id !== id || remote.revision !== revision ||
        remote.date_start !== session.dateLocal || (remote.time ?? null) !== w.startTime) return false;
    const now = new Date();
    if (session.dateLocal <= dateKey(now, session.timezone) || session.dateLocal <= dateKey(now, identity.timezone)) {
      if (await checkNolioCompletion(token, owner, scope, id) !== "no_linked_result") return false;
    }
    // Recheck ownership and consent after the external reads. The initial
    // binding and any subsequent approval can have different authors.
    const evidence = (action: string) => prisma.auditLog.findFirst({
      where: { subjectId: userId, entityId: w.id, action },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { actorId: true, after: true },
    });
    const [link, binding, approval] = await Promise.all([
      prisma.connector.findFirst({ where: { userId, provider: "nolio", externalRef: owner,
        status: "connected", scope }, select: { id: true } }),
      receipt ? null : evidence("workout.nolio_bound"),
      w.approved ? evidence("workout.approved") : null,
    ]);
    if (!link || (!receipt && (!binding || JSON.parse(binding.after || "{}").providerRevision !== revision)) ||
        (w.approved && (!approval || JSON.parse(approval.after || "{}").revision !== session.revision))) return false;
    const actors = new Set([binding?.actorId, approval?.actorId]);
    for (const actor of actors) if (actor) await requireNolioAssignment(actor, userId);
    return true;
  } catch {
    // Unknown readback, lost access and completed sessions all withhold guidance.
    return false;
  }
}
