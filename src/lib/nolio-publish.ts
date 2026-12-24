import { onBridge } from "./nolio-bridge";
import { createHash, createHmac } from "node:crypto";
import { ApiError } from "./access";
import { prisma } from "./db";
import { dateKey } from "./dates";
import { effectivePrescription } from "./effective-prescription";
import { buildUniversalWorkoutCard } from "./universal-workout-card-server";
import { nolioWorkoutPreview } from "./nolio-workout-preview";
import { nolioAuthorization, nolioRequest } from "./nolio-client";
import { checkNolioCompletion } from "./nolio-results";

import { individual, remoteId, verifiedNolioDetail, requireNolioAssignment } from "./nolio-contract";
type Receipt = {
  status: "sending" | "published";
  owner: string;
  sport: string;
  digest: string;
  id?: string;
  revision?: string;
  sourceRevision?: string;
  descriptionHash?: string;
};
const digestOf = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const html = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\n", "<br>");
export async function publishNolioWorkout(input: {
  userId: string;
  workoutId: string;
  revision: string;
  sport: string;
  confirm?: string;
  existingId?: string;
  auto?: boolean;
  worker?: boolean;
  actorId?: string;
  expires?: number;
}) {
  if(onBridge(input.userId)) throw new ApiError("This Nolio calendar is read-only in JMM.",409);
  const resolved = await effectivePrescription(input.userId, input.workoutId);
  if (
    !resolved ||
    !resolved.workout.planned ||
    resolved.workout.completed ||
    resolved.workout.feedbackStatus
  )
    throw new ApiError("Select a current planned workout.", 409);
  const { canonical: session, workout } = resolved;
  const approval = await prisma.auditLog.findFirst({
    where: {
      subjectId: input.userId,
      entityId: workout.id,
      action: "workout.approved",
    },
    orderBy: { createdAt: "desc" },
  });
  if (
    !approval || session.verdict !== "ready" ||
    !workout.approved ||
    session.revision !== input.revision ||
    JSON.parse(approval?.after || "{}").revision !== session.revision ||
    session.dateLocal < dateKey(new Date(), session.timezone)
  )
    throw new ApiError(
      "Review and approve this exact workout revision first.",
      409,
    );
  if(approval.actorId!==input.userId)
    await requireNolioAssignment(approval.actorId,input.userId);
  else if (await prisma.coachAssignment.findFirst({where:{athleteId:input.userId,status:"active",consent:"granted"}}))
    throw new ApiError("Managed sessions need approval from your assigned coach before publishing.",403);
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: input.userId },
    select: { language: true },
  });
  const card = buildUniversalWorkoutCard(
    session,
    resolved.nutrition,
    user.language === "es" ? "es" : "en",
    workout.startTime,
    resolved.targetProfile?.units,
  );
  const { dry_run, ...draft } = nolioWorkoutPreview(
    card,
    workout.startTime,
  ).preview;
  const { token, owner, scope, publishing } = await nolioAuthorization(input.userId);
  if(input.auto && (input.worker || input.actorId!==input.userId))
    throw new ApiError("Only the connected athlete can enable automatic publishing.",403);
  const enableSport = async () => {
    const prefs=JSON.parse(publishing||"{}");
    const sports=prefs.owner===owner?prefs.sports:{};
    const changed=await prisma.connector.updateMany({
      where:{userId:input.userId,provider:"nolio",externalRef:owner,status:"connected",nolioPublishing:publishing},
      data:{nolioPublishing:JSON.stringify({owner,sports:{...sports,[session.sport]:input.sport}})},
    });
    if(!changed.count)
      throw new ApiError("Workout verified, but the connection or preference changed. Check automatic publishing.",409);
  };
  let previous: Receipt | null = workout.nolioReceipt
    ? JSON.parse(workout.nolioReceipt)
    : null;
  if (previous && previous.owner !== owner)
    throw new ApiError(
      "This session belongs to a different Nolio connection.",
      409,
    );
  if (workout.deliveryId || (workout.nolioRemoteId && !previous))
    throw new ApiError("A different delivery route or a reviewed import is linked. Reconcile it first.",409);
  if (previous && (previous.id !== (workout.nolioRemoteId ?? undefined) ||
      (previous.id && !remoteId.test(previous.id)) || previous.sport !== input.sport ||
      !["sending","published"].includes(previous.status) ||
      (previous.status === "published" && (!previous.id || !previous.revision))))
    throw new ApiError("The saved Nolio identity needs review.",409);
  const [identity,sports] = await Promise.all([
    nolioRequest(token,"me/"), nolioRequest(token,"settings/sports/?is_active=true&limit=100")
  ]);
  const mapped=Array.isArray(sports.data)&&sports.data.find((s:any)=>s.sport===input.sport&&s.is_active&&s.is_structured_workout_enabled);
  if (!mapped || typeof mapped.name!=="string" || sports.has_more!==false)
    throw new ApiError("Choose an active structured workout sport from this account.",409);
  if (identity.id !== owner || !identity.timezone ||
      (workout.startTime && identity.timezone !== session.timezone))
    throw new ApiError("Verify the connected Nolio identity and time zone before scheduling.",409);
  const reference = digestOf([owner, workout.id]).slice(0, 20);
  const body = {
    ...draft,
    sport: input.sport,
    description: draft.description + "\n\nJMM · " + reference,
  };
  const digest = digestOf([owner, workout.id, session.revision, body]);
  const collection = "planned/trainings/";
  if (previous?.status === "sending") {
    if (previous.digest !== digest)
      throw new ApiError(
        "Review the interrupted publication before changing this workout.",
        409,
      );
    const dateRows = previous.id
      ? null
      : await nolioRequest(
          token,
          collection +
            "?" +
            new URLSearchParams({
              date_from: session.dateLocal,
              date_to: session.dateLocal,
              limit: "100",
            }),
        );
    const candidates = previous.id
      ? [previous.id]
      : dateRows?.has_more
        ? []
        : (dateRows?.data ?? [])
            .filter(
              (r: any) =>
                r.name === body.name &&
                r.sport === input.sport &&
                r.athletes?.length === 1 &&
                r.athletes[0] === owner,
            )
            .map((r: any) => r.id);
    if (candidates.length !== 1 || !remoteId.test(candidates[0]))
      throw new ApiError(
        "Delivery is uncertain. Review the Nolio day before retrying.",
        409,
      );
    const check = await nolioRequest(token, collection, "POST", {
      ...body,
      dry_run,
    });
    const remote = await nolioRequest(
      token,
      collection + encodeURIComponent(candidates[0]) + "/",
    );
    if (!check.is_valid || check.dry_run!==true || !verifiedNolioDetail(remote, body, owner, candidates[0]))
      throw new ApiError(
        "The interrupted publication could not be verified.",
        409,
      );
    const repaired = await prisma.workout.updateMany({
      where: {
        id: workout.id,
        userId: input.userId,
        nolioReceipt: workout.nolioReceipt, prescription:workout.prescription, approved:true, planned:true, completed:false,
      },
      data: {
        nolioRemoteId: remote.id,
        nolioReceipt: JSON.stringify({
          ...previous,
          status: "published",
          id: remote.id,
          revision: remote.revision,
        }),
      },
    });
    if (!repaired.count)
      throw new ApiError("Publication changed. Refresh the workout.", 409);
    return { status: "verified", id: remote.id, preferenceUnchanged:input.auto===true };
  }
  if (!previous && input.existingId) {
    if (await prisma.workout.findFirst({where:{nolioRemoteId:input.existingId},select:{id:true}}))
      throw new ApiError("That session is already linked. Compare the calendars first.",409);
    const remote = await nolioRequest(
      token,
      collection + encodeURIComponent(input.existingId) + "/",
    );
    if (!individual(remote,owner) || remote.id !== input.existingId ||
      remote.date_start !== session.dateLocal ||
      remote.sport !== input.sport ||
      remote.group ||
      remote.recurrence ||
      remote.athletes?.length !== 1 ||
      remote.athletes[0] !== owner ||
      !remote.revision
    )
      throw new ApiError(
        "Select an individual, non-recurring session on the same date and in the same sport.",
        409,
      );
    previous = {
      status: "published",
      digest: "",
      owner,
      sport: input.sport,
      id: input.existingId,
      revision: remote.revision,
    };
  }
  const path = previous
    ? collection + encodeURIComponent(previous.id!) + "/"
    : collection;
  let replaces: string | undefined;
  if (previous) {
    const remote = await nolioRequest(token, path + "?with_description_html=true");
    if (
      !individual(remote,owner) || remote.id !== previous.id || !remote.revision ||
      remote.group ||
      remote.recurrence ||
      remote.athletes?.length !== 1 ||
      remote.athletes[0] !== owner
    )
      throw new ApiError(
        "This Nolio session is no longer an individual workout on the linked calendar.",
        409,
      );
    if (remote.revision !== previous.revision)
      throw new ApiError("An outside edit changed this workout. Reconcile the latest Nolio revision first.",409);
    if (previous.digest === digest) {
      if (!verifiedNolioDetail(remote,body,owner,previous.id!))
        throw new ApiError("The linked workout differs from the approved session. Review the calendar.",409);
      if(input.auto){
        // An existing verified copy only needs a preference change, never a second PATCH.
        const secret=process.env.TOKEN_ENCRYPTION_KEY;
        if(!secret)throw new ApiError("Publishing verification unavailable.",503);
        const expires=input.confirm?input.expires:Date.now()+600000;
        const confirm=createHmac("sha256",secret).update(JSON.stringify([
          "nolio-opt-in-v1",input.userId,digest,previous.id,remote.revision,publishing,mapped.name,expires,
        ])).digest("hex");
        if(!input.confirm)return {status:"preview",confirm,expires,preferenceOnly:true,
          description:body.name,summary:session.sport+" → "+mapped.name};
        if(!expires||!Number.isSafeInteger(expires)||expires<Date.now()||expires>Date.now()+600000||confirm!==input.confirm)
          throw new ApiError("Review the publishing preference again.",409);
        await enableSport();
      }
      return { status:"verified", id:previous.id };
    }
    // Do not flatten a coach's formatted notes, routes, or embedded media on update.
    if ((remote.description || remote.description_html) && (!remote.description || !previous.descriptionHash ||
        previous.descriptionHash !== digestOf(remote.description.trim()) ||
        (remote.description_html && remote.description_html.replace(/<br\s*\/>/gi,"<br>") !== "<p>" + html(remote.description) + "</p>")))
      throw new ApiError("Existing coach notes or formatting need a side-by-side review before replacement.",409);
    if (remote.moment || (remote.time && identity.timezone !== session.timezone))
      throw new ApiError("Review the existing time and AM/PM slot before replacing this session.",409);
    const completion=await checkNolioCompletion(token,owner,scope,previous.id!);
    if(completion==="unknown" && (remote.date_start<=dateKey(new Date(),identity.timezone) ||
        remote.date_start<=dateKey(new Date(),session.timezone)))
      throw new ApiError("Check for a recorded result before replacing a same-day or earlier session.",409);
    replaces = remote.summary;

  } else {
    const day = await nolioRequest(
      token,
      collection +
        "?" +
        new URLSearchParams({
          date_from: session.dateLocal,
          date_to: session.dateLocal,
          limit: "100",
        }),
    );
    if (!Array.isArray(day.data) || day.has_more!==false)
      throw new ApiError("Review the full Nolio day before publishing.", 409);
    const linked = day.data.length
      ? await prisma.workout.findMany({
          where: {
            userId: input.userId,
            id: { not: workout.id },
            nolioRemoteId: { in: day.data.map((s: any) => s.id) },
          },
          select: { nolioRemoteId: true },
        })
      : [];
    const known = new Set(linked.map((w) => w.nolioRemoteId));
    const unmatched = day.data.filter((s: any) => !known.has(s.id));
    if (unmatched.length)
      return {
        status: "choose_existing",
        sessions: unmatched
          .filter(
            (s: any) =>
              s.sport === input.sport &&
              !s.group &&
              !s.recurrence &&
              s.athletes?.length === 1 &&
              s.athletes[0] === owner,
          )
          .map((s: any) => ({ id: s.id, name: s.name })),
      };
  }
  const checked = await nolioRequest(token, collection, "POST", {
    ...body,
    dry_run,
  });
  if (
    !checked.is_valid ||
    checked.dry_run !== true ||
    typeof checked.summary !== "string"
  )
    throw new ApiError("Nolio could not validate the preview.", 422);
  const secret=process.env.TOKEN_ENCRYPTION_KEY;
  if (!secret) throw new ApiError("Publishing verification unavailable.",503);
  const expires=input.confirm ? input.expires : Date.now()+600000;
  const confirm = createHmac("sha256",secret).update(JSON.stringify([
    "nolio-publish-v1", input.actorId??input.userId, input.worker===true, expires, mapped.name,
    digest,
    previous?.id ?? null,
    previous?.revision ?? null,
    checked.summary,
    input.auto === true,
    input.auto ? publishing : null,
  ])).digest("hex");
  if (!input.confirm)
    return {
      status: "preview",
      confirm, expires,
      replaces,
      summary: session.sport+" → "+mapped.name+" · "+checked.summary,
      description: body.description,
    };
  if (input.confirm !== confirm || !expires || !Number.isSafeInteger(expires) || expires<Date.now() || expires>Date.now()+600000)
    throw new ApiError("The preview changed. Review the current workout.", 409);
  const receipt: Receipt = {
    ...previous,
    status: "sending",
    sourceRevision:session.revision,
    descriptionHash:digestOf(body.description.trim()),
    owner,
    sport: input.sport,
    digest,
  };
  const claim = JSON.stringify(receipt);
  const current = await effectivePrescription(input.userId, workout.id);
  if (
    !current ||
    current.canonical.revision !== session.revision ||
    current.canonical.verdict !== "ready"
  )
    throw new ApiError("Workout changed. Review it again.", 409);
  const claimed = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`garmin-delivery:${input.userId}:${workout.id}`}))`;
    const garmin = await tx.auditLog.findFirst({where:{subjectId:input.userId,entityId:workout.id,action:"garmin.delivery.v1"},
      orderBy:[{createdAt:"desc"},{id:"desc"}], select:{after:true}});
    if (garmin && JSON.parse(garmin.after || "{}").status !== "cancelled")
      throw new ApiError("Resolve the existing Garmin delivery before publishing through Nolio.",409);
    const active = await tx.connector.findFirst({where:{userId:input.userId,provider:"nolio",status:"connected",externalRef:owner}});
    if (!active) throw new ApiError("Nolio authorization changed. Reconnect before publishing.",409);
    if(input.actorId && input.actorId!==input.userId && !await tx.coachAssignment.findFirst({
      where:{coachId:input.actorId,athleteId:input.userId,status:"active",consent:"granted"}}))
      throw new ApiError("The athlete assignment has changed.",403);
    if (approval.actorId!==input.userId && !await tx.coachAssignment.findFirst({
        where:{coachId:approval.actorId,athleteId:input.userId,status:"active",consent:"granted"}}))
      throw new ApiError("The approving assignment has changed.",403);
    if(input.worker){
      const prefs=JSON.parse(active.nolioPublishing||"{}");
      if(prefs.paused || prefs.owner!==owner || prefs.sports?.[session.sport]!==input.sport)
        throw new ApiError("Automatic publishing is no longer authorized for this sport.",409);
    }
    return tx.workout.updateMany({
    where: {
      id: workout.id,
      userId: input.userId,
      approved: true, planned:true, originalPlan:workout.originalPlan, title:workout.title, sport:workout.sport, date:workout.date, startTime:workout.startTime,
      nolioRemoteId:workout.nolioRemoteId, deliveryId:null, feedbackStatus:null,
      completed: false,
      prescription: workout.prescription,
      nolioReceipt: workout.nolioReceipt,
    },
    data: { nolioReceipt: claim, nolioRemoteId: previous?.id },
    });
  });
  if (!claimed.count)
    throw new ApiError(
      "Another change is in progress. Refresh before continuing.",
      409,
    );
  const { description, ...fields } = body;
  const sent = previous
    ? await nolioRequest(
        token,
        path + "?revision=" + encodeURIComponent(previous.revision!),
        "PATCH",
        {
          ...fields,
          time: workout.startTime || null,
          description_html: "<p>" + html(description).replaceAll("<br>","<br/>") + "</p>",
        },
      )
    : await nolioRequest(token, path, "POST", body);
  if (
    !/^ptrn_[A-Za-z0-9]+$/.test(sent.id) ||
    (previous && sent.id !== previous.id)
  )
    throw new ApiError("Nolio submission needs verification.", 502);
  // Persist the returned identity even if readback is interrupted. Never blindly recreate.
  const submitted = JSON.stringify({ ...receipt, id: sent.id });
  const recorded = await prisma.workout.updateMany({
    where: { id:workout.id, userId:input.userId, nolioReceipt:claim },
    data: { nolioReceipt: submitted, nolioRemoteId: sent.id },
  });
  if (!recorded.count) throw new ApiError("Submission changed. Reconcile before retrying.",409);
  const read = await nolioRequest(
    token,
    collection + encodeURIComponent(sent.id) + "/",
  );
  if (!verifiedNolioDetail(read,body,owner,sent.id) || (sent.revision && sent.revision !== read.revision))
    throw new ApiError(
      "Nolio accepted the request but the saved workout could not be verified. Review it before retrying.",
      409,
    );
  const verified = await prisma.workout.updateMany({
    where: { id:workout.id, userId:input.userId, nolioReceipt:submitted, approved:true, planned:true, completed:false, prescription:workout.prescription },
    data: {
      nolioReceipt: JSON.stringify({
        ...receipt,
        status: "published",
        id: read.id,
        revision: read.revision,
      }),
    },
  });
  if (!verified.count) throw new ApiError("Local approval changed while publishing. Reconcile this session.",409);
  if (input.auto) await enableSport();
  return { status: "verified", id: read.id };

}

export async function reconcileNolioRevision(
  userId: string,
  workoutId: string,
  revision: string,
) {
  const workout = await effectivePrescription(userId, workoutId);
  if (
    !workout ||
    workout.canonical.revision !== revision ||
    !workout.workout.approved
  )
    return;
  const link = await prisma.connector.findUnique({
    where: { userId_provider: { userId, provider: "nolio" } },
  });
  if (!link?.tokenEnc || link.status !== "connected") return;
  const prefs = JSON.parse(link.nolioPublishing || "{}");
  if (prefs.paused === true) return;
  const receipt: Receipt | null = JSON.parse(
    workout.workout.nolioReceipt || "null",
  );
  if (
    receipt &&
    (receipt.id !== workout.workout.nolioRemoteId ||
      receipt.status !== "published")
  )
    throw new ApiError("The Nolio publication needs reconciliation.", 409);
  const sport = prefs.owner === link.externalRef ? prefs.sports?.[workout.canonical.sport] : null;
  if (!sport || !/^spt_[A-Za-z0-9]+$/.test(sport)) return;
  if (receipt && receipt.sport !== sport) throw new ApiError("The authorized sport changed. Review the link.",409);
  const input = { userId, workoutId, revision, sport, worker:true };
  const checked = await publishNolioWorkout(input);
  if (checked.status === "verified") return;
  if (checked.status !== "preview" || !checked.confirm)
    throw new ApiError("Nolio revision requires review.", 409);
  await publishNolioWorkout({ ...input, confirm: checked.confirm, expires:checked.expires });
}
