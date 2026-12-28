import { appMutationOriginAllowed } from "@/lib/request-origin";
import { trainingAccess, canCoach, ApiError } from "@/lib/access";
import { rateLimit } from "@/lib/ratelimit";
import {
  readScenarioJson,
  scenarioError,
  SCENARIO_HEADERS,
} from "@/lib/race-scenario-http";
import { planRun } from "@/lib/route-run";
export async function POST(req: Request) {
  try {
    const { actor } = await trainingAccess(req);
    if (!canCoach(actor) || !appMutationOriginAllowed(req))
      throw new ApiError("Coach access from JMM required", 403);
    if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
      throw new ApiError("Expected JSON", 415);
    if (!rateLimit("route-run:" + actor.id, 12, 60000).ok)
      throw new ApiError("Try again in a minute", 429);
    const { approval, ...input } = await readScenarioJson(req, 4 * 1024 * 1024);
    try {
      const plan = planRun(input);
      if (approval !== undefined && approval !== plan.preview.revision)
        throw new ApiError("Review the changed plan again", 409);
      return Response.json(
        approval === undefined
          ? plan.preview
          : plan.files(plan.preview.revision),
        { headers: SCENARIO_HEADERS },
      );
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(
        e instanceof Error &&
          e.message === "No fit without changing the session"
          ? e.message
          : "Check the route, map extract and session limits.",
      );
    }
  } catch (e) {
    return scenarioError(e);
  }
}
