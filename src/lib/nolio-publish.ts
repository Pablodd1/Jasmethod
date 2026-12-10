import { createHash } from "node:crypto";
import { ApiError } from "./access";
import { prisma } from "./db";
import { dateKey } from "./dates";
import { effectivePrescription } from "./effective-prescription";
import { buildUniversalWorkoutCard } from "./universal-workout-card-server";
import { nolioWorkoutPreview } from "./nolio-workout-preview";
import { nolioAuthorization, nolioRequest } from "./nolio-client";

type Receipt = {
  status: "sending" | "published";
  owner: string;
  sport: string;
  digest: string;
  id?: string;
  revision?: string;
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
}) {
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
    session.verdict !== "ready" ||
    !workout.approved ||
    session.revision !== input.revision ||
    JSON.parse(approval?.after || "{}").revision !== session.revision ||
    session.dateLocal < dateKey(new Date(), session.timezone)
  )
    throw new ApiError(
      "Review and approve this exact workout revision first.",
      409,
    );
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
  const { token, owner } = await nolioAuthorization(input.userId);
  let previous: Receipt | null = workout.nolioReceipt
    ? JSON.parse(workout.nolioReceipt)
    : null;
  if (previous && previous.owner !== owner)
    throw new ApiError(
      "This session belongs to a different Nolio connection.",
      409,
    );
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
    if (candidates.length !== 1)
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
    if (!check.is_valid || !matches(remote, check.summary))
      throw new ApiError(
        "The interrupted publication could not be verified.",
        409,
      );
    const repaired = await prisma.workout.updateMany({
      where: {
        id: workout.id,
        userId: input.userId,
        nolioReceipt: workout.nolioReceipt,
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
    return { status: "verified", id: remote.id };
  }
  if (!previous && input.existingId) {
    const remote = await nolioRequest(
      token,
      collection + encodeURIComponent(input.existingId) + "/",
    );
    if (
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
    const remote = await nolioRequest(token, path);
    if (
      !remote.revision ||
      remote.group ||
      remote.recurrence ||
      remote.athletes?.length !== 1 ||
      remote.athletes[0] !== owner
    )
      throw new ApiError(
        "This Nolio session is no longer an individual workout on the linked calendar.",
        409,
      );
    if (remote.revision !== previous.revision) {
      if (input.existingId !== previous.id)
        return {
          status: "choose_existing",
          sessions: [{ id: previous.id!, name: remote.name }],
        };
      previous = { ...previous, revision: remote.revision, digest: "" };
    }
    replaces = remote.summary;
    if (digest === previous.digest && !input.auto)
      return { status: "verified", id: previous.id };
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
    if (!Array.isArray(day.data) || day.has_more)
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
  const confirm = digestOf([
    digest,
    previous?.id ?? null,
    previous?.revision ?? null,
    checked.summary,
    input.auto === true,
  ]);
  if (!input.confirm)
    return {
      status: "preview",
      confirm,
      replaces,
      summary: checked.summary,
      description: body.description,
    };
  if (input.confirm !== confirm)
    throw new ApiError("The preview changed. Review the current workout.", 409);
  const receipt: Receipt = {
    ...previous,
    status: "sending",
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
  const claimed = await prisma.workout.updateMany({
    where: {
      id: workout.id,
      userId: input.userId,
      approved: true,
      completed: false,
      prescription: workout.prescription,
      nolioReceipt: workout.nolioReceipt,
    },
    data: { nolioReceipt: claim, nolioRemoteId: previous?.id },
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
          description_html: "<p>" + html(description) + "</p>",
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
  await prisma.workout.update({
    where: { id: workout.id },
    data: { nolioReceipt: submitted, nolioRemoteId: sent.id },
  });
  const read = await nolioRequest(
    token,
    collection + encodeURIComponent(sent.id) + "/",
  );
  if (!matches(read, checked.summary))
    throw new ApiError(
      "Nolio accepted the request but the saved workout could not be verified. Review it before retrying.",
      409,
    );
  await prisma.workout.update({
    where: { id: workout.id },
    data: {
      nolioReceipt: JSON.stringify({
        ...receipt,
        status: "published",
        id: read.id,
        revision: read.revision,
      }),
    },
  });
  if (input.auto)
    await prisma.$transaction(
      async (tx) => {
        const link = await tx.connector.findUniqueOrThrow({
          where: {
            userId_provider: { userId: input.userId, provider: "nolio" },
          },
        });
        if (link.externalRef !== owner || link.status !== "connected")
          throw new ApiError("Nolio connection changed.", 409);
        const prefs = JSON.parse(link.nolioPublishing || "{}");
        const sports = prefs.owner === owner ? prefs.sports : {};
        await tx.connector.update({
          where: { id: link.id },
          data: {
            nolioPublishing: JSON.stringify({
              owner,
              sports: { ...sports, [session.sport]: input.sport },
            }),
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
  return { status: "verified", id: read.id };

  function matches(read: any, summary: string) {
    return (
      typeof summary === "string" &&
      summary.trim().length > 0 &&
      !!read.revision &&
      read.date_start === session.dateLocal &&
      read.name === body.name &&
      read.sport === input.sport &&
      !read.group &&
      read.athletes?.length === 1 &&
      read.athletes[0] === owner &&
      read.has_structured_workout === true &&
      read.workout?.length === body.workout.length &&
      read.summary?.trim().endsWith(summary.trim()) &&
      read.description?.trim() === body.description.trim() &&
      (read.time ?? "").slice(0, 5) === (workout.startTime ?? "").slice(0, 5)
    );
  }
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
  const sport =
    receipt?.sport ??
    (prefs.owner === link.externalRef
      ? prefs.sports?.[workout.canonical.sport]
      : null);
  if (!sport) return;
  const input = { userId, workoutId, revision, sport };
  const checked = await publishNolioWorkout(input);
  if (checked.status === "verified") return;
  if (checked.status !== "preview" || !checked.confirm)
    throw new ApiError("Nolio revision requires review.", 409);
  await publishNolioWorkout({ ...input, confirm: checked.confirm });
}
