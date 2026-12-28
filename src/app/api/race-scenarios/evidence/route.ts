import { ApiError, trainingAccess } from "@/lib/access";
import { prisma } from "@/lib/db";
import { raceGarmin } from "@/lib/race-nolio";
import { fuelHistory } from "@/lib/race-dialog";
import { rateLimit } from "@/lib/ratelimit";
import { scenarioError, SCENARIO_HEADERS } from "@/lib/race-scenario-http";
import { onBridge } from "@/lib/nolio-bridge";
import { dateKey } from "@/lib/dates";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    const { actor } = await trainingAccess();
    const query = new URL(req.url).searchParams;
    if (
      [...query.keys()].some((k) => k !== "source" && k !== "end") ||
      query.getAll("source").length !== 1 ||
      query.getAll("end").length > 1
    )
      throw new ApiError("Choose one source.");
    if (!rateLimit("race-evidence:" + actor.id, 8, 60000).ok)
      throw new ApiError("Wait before retrying.", 429);
    if (query.get("source") === "nolio") {
      if (!onBridge(actor.id))
        throw new ApiError("Nolio bridge unavailable.", 403);
      const rows = await raceGarmin(
        actor.id,
        query.get("end") ?? "",
        actor.timezone,
      );
      return Response.json({ rows }, { headers: SCENARIO_HEADERS });
    }
    if (query.get("source") !== "fuel" || query.has("end"))
      throw new ApiError("Unknown source.");
    const reports = await prisma.workout.findMany({
      where: {
        userId: actor.id,
        date: { gte: new Date(Date.now() - 90 * 86400000), lte: new Date() },
        actualSport: { in: ["bike", "run"] },
        actualDurationMin: { gt: 0 },
        actualDetails: { not: null },
      },
      orderBy: { date: "desc" },
      take: 100,
      select: {
        date: true,
        actualSport: true,
        actualDurationMin: true,
        actualDetails: true,
      },
    });
    const rows = fuelHistory(
      reports.map((r) => ({
        ...r,
        date: new Date(dateKey(r.date, actor.timezone) + "T00:00:00Z"),
      })),
    );
    return Response.json({ rows }, { headers: SCENARIO_HEADERS });
  } catch (error) {
    return scenarioError(
      error instanceof ApiError
        ? error
        : new ApiError("Unable to verify training evidence.", 502),
    );
  }
}
