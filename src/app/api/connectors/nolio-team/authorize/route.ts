import { calendarPilot, calendarProvider, resultsProvider, teamResults } from "@/lib/nolio-team-gate";
import { nolioAuthUrl } from "@/lib/nolio-oauth";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { appMutationOriginAllowed } from "@/lib/request-origin";
import { createOAuthState } from "@/lib/oauth-state";
import { teamAuthorization, teamConfig, teamProvider } from "@/lib/nolio-team-read";

export async function POST(req: Request) {
  const cfg = teamConfig();
  if (!cfg) return new Response(null, { status: 404 });
  if (!appMutationOriginAllowed(req, { APP_URL: cfg.redirectUri }) || new URL(req.url).search)
    return new Response(null, { status: 403 });
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  const intent = (req.headers.get("content-type")??"").startsWith("application/x-www-form-urlencoded") &&
    (await req.formData()).get("intent");
  const results = intent === "calendar-results";
  if (results && !teamResults(user.id)) return new Response(null,{status:403});
  const calendar = intent === "calendar" || results;
  if((!calendar && process.env.VERCEL_ENV !== "preview") || (calendar && !calendarPilot(user.id))) return new Response(null,{status:403});
  const provider = results ? resultsProvider : calendar ? calendarProvider : teamProvider;
  const state = createOAuthState(provider);
  await prisma.oAuthTransaction.create({
    data: { state, userId: user.id, provider, expiresAt: new Date(Date.now() + 600000) },
  });
  return Response.redirect(calendar ? nolioAuthUrl(cfg,state,true,results) : teamAuthorization(cfg, state), 303);
}
