import { calendarPilot, calendarProvider, resultsProvider, teamResults } from "@/lib/nolio-team-gate";
import { connectCalendar } from "@/lib/nolio-team-calendar";
import { ApiError } from "@/lib/access";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { readTeamWorkout, teamConfig, teamProvider } from "@/lib/nolio-team-read";

export const dynamic = "force-dynamic";

function reply(body: object, status: number) {
  return Response.json(body, { status, headers: {
    "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  } });
}

export async function GET(req: Request) {
  const cfg = teamConfig();
  if (!cfg) return reply({ error: "Unavailable." }, 404);
  const params = new URL(req.url).searchParams;
  const state = params.get("state");
  const code = params.get("code");
  if (!state || !/^[a-f0-9]{64}$/.test(state) || !code || params.has("error") ||
      params.getAll("state").length !== 1 || params.getAll("code").length !== 1)
    return reply({ error: "Invalid or declined authorization." }, 400);
  try {
    const user = await getCurrentUser();
    if (!user) return reply({ error: "Sign in to JMM first." }, 401);
    const now = new Date();
    if(calendarPilot(user.id)){
      for (const provider of teamResults(user.id) ? [calendarProvider,resultsProvider] : [calendarProvider]) {
        const planned = await prisma.oAuthTransaction.updateMany({
          where:{state,userId:user.id,provider,usedAt:null,expiresAt:{gt:now}},
          data:{usedAt:now}
        });
        if(planned.count===1){
          await connectCalendar(user.id,state,code,provider===resultsProvider);
          return Response.redirect(new URL("/today/focus",cfg.redirectUri),303);
        }
      }
    }
    if(process.env.VERCEL_ENV !== "preview") return reply({error:"Invalid calendar authorization."},403);
    const claim = await prisma.oAuthTransaction.updateMany({
      where: { state, provider: teamProvider, userId: user.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claim.count !== 1) return reply({ error: "Invalid or expired authorization." }, 403);
    const workout = await readTeamWorkout(cfg, state, code);
    return reply({ workout, saved: false }, 200);
  } catch (error) {
    if (error instanceof ApiError) return reply({ error: error.message }, error.status);
    return reply({ error: "Could not complete the Nolio preview." }, 502);
  }
}
