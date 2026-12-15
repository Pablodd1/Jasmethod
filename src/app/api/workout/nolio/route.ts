import { trainingAccess, ApiError, errorResponse } from "@/lib/access";
import { appMutationOriginAllowed } from "@/lib/request-origin";
import { nolioAuthorization, nolioRequest } from "@/lib/nolio-client";
import { publishNolioWorkout } from "@/lib/nolio-publish";
import { requireNolioAssignment } from "@/lib/nolio-contract";
import { readStructureEditBody } from "@/lib/sport-structure-edit";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    const { actor, athlete } = await trainingAccess(req);
    await requireNolioAssignment(actor.id,athlete.id);
    const { token } = await nolioAuthorization(athlete.id);
    const result = await nolioRequest(
      token,
      "settings/sports/?is_active=true&limit=100",
    );
    if (!Array.isArray(result.data) || result.has_more)
      throw new ApiError("Unable to load the complete Nolio sport list.", 409);
    return Response.json(
      {
        sports: result.data
          .filter((s: any) => s.is_active && s.is_structured_workout_enabled)
          .map((s: any) => ({ id: s.sport, name: s.name })),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
export async function POST(req: Request) {
  try {
    if (!appMutationOriginAllowed(req))
      throw new ApiError("Same-origin request required.", 403);
    const { actor, athlete } = await trainingAccess(req);
    await requireNolioAssignment(actor.id,athlete.id);
    let body;
    try {
      body = JSON.parse(await readStructureEditBody(req));
    } catch {
      throw new ApiError("Invalid publishing request.");
    }
    if (body?.action === "pause") {
      if (actor.id !== athlete.id)
        throw new ApiError("Only the athlete can change this preference.", 403);
      await prisma.connector.updateMany({
        where: { userId: athlete.id, provider: "nolio" },
        data: { nolioPublishing: JSON.stringify({ paused: true }) },
      });
      return Response.json({ status: "paused" });
    }
    if (body?.auto === true && actor.id !== athlete.id)
      throw new ApiError(
        "Only the athlete can opt in to future publications.",
        403,
      );
    if (
      !body ||
      typeof body.id !== "string" ||
      !/^[\w:-]{1,200}$/.test(body.id) ||
      !/^[a-f0-9]{64}$/.test(body.revision) ||
      typeof body.sport!=="string" || !/^spt_[A-Za-z0-9]+$/.test(body.sport) ||
      (body.confirm !== undefined && !/^[a-f0-9]{64}$/.test(body.confirm)) ||
      (body.existingId !== undefined &&
        (typeof body.existingId!=="string" || !/^ptrn_[A-Za-z0-9]+$/.test(body.existingId)))
    )
      throw new ApiError("Invalid workout, sport or revision.");
    const result = await publishNolioWorkout({
      userId: athlete.id,
      actorId: actor.id,
      expires: body.expires,
      workoutId: body.id,
      revision: body.revision,
      sport: body.sport,
      confirm: body.confirm,
      existingId: body.existingId,
      auto: body.auto === true,
    });
    return Response.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
