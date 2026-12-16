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
  const state = createOAuthState(teamProvider);
  await prisma.oAuthTransaction.create({
    data: { state, userId: user.id, provider: teamProvider, expiresAt: new Date(Date.now() + 600000) },
  });
  return Response.redirect(teamAuthorization(cfg, state), 303);
}
