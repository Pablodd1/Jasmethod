import { calendarOwner,calendarPilot,calendarScope,teamResults } from "./nolio-team-gate";
import { ApiError } from "./access";
import { prisma } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";

const api = "https://www.nolio.io/api/v2/";
export async function nolioAuthorization(userId: string) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"nolio-token:" + userId}))`;
      const link = await tx.connector.findUnique({
        where: { userId_provider: { userId, provider: "nolio" } },
      });
      if (!link?.tokenEnc || !link.externalRef || link.status !== "connected")
        throw new ApiError("Connect your Nolio account first.", 409);
      const pilot=calendarPilot(userId);
      const results=teamResults(userId) && calendarScope(link.scope,true);
      if((process.env.JMM_NOLIO_PRODUCTION_OWNER && process.env.JMM_NOLIO_BRIDGE_IDS === userId && !pilot) || (pilot && (link.externalRef!==calendarOwner() || !calendarScope(link.scope,results))))
        throw new ApiError("Check calendar owner and permissions.",403);
      if (link.expiresAt && link.expiresAt.getTime() > Date.now() + 60000)
        return { token: decryptSecret(link.tokenEnc), owner: link.externalRef, scope:link.scope, publishing:link.nolioPublishing };
      const client = pilot ? process.env.NOLIO_TEAM_CLIENT_ID : process.env.NOLIO_CLIENT_ID,
        secret = pilot ? process.env.NOLIO_TEAM_CLIENT_SECRET : process.env.NOLIO_CLIENT_SECRET;
      if (!client || !secret || !link.refreshEnc)
        throw new ApiError("Reconnect your Nolio account.", 409);
      const response = await fetch("https://www.nolio.io/api/token/", {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
        body: new URLSearchParams({
          client_id: client,
          client_secret: secret,
          grant_type: "refresh_token",
          refresh_token: decryptSecret(link.refreshEnc),
        }),
      });
      if (!response.ok)
        throw new ApiError(
          "Nolio authorization could not be renewed. Reconnect your account.",
          409,
        );
      const next = await response.json();
      if (
        (pilot && next.scope!==undefined && !calendarScope(next.scope,results)) ||
        typeof next.access_token !== "string" || !next.access_token ||
        !Number.isFinite(next.expires_in) ||
        next.expires_in <= 0
      )
        throw new ApiError("Nolio returned an incomplete authorization.", 502);
      const refreshed = await tx.connector.updateMany({
        where: { id: link.id, externalRef:link.externalRef, status:"connected",refreshEnc:link.refreshEnc },
        data: {
          ...(typeof next.scope==="string" && {scope:next.scope}),
          tokenEnc: encryptSecret(next.access_token),
          refreshEnc: next.refresh_token
            ? encryptSecret(next.refresh_token)
            : link.refreshEnc,
          expiresAt: new Date(Date.now() + next.expires_in * 1000),
        },
      });
      if(!refreshed.count) throw new ApiError("Connection changed. Check authorization again.",409);
      return { token: String(next.access_token), owner: link.externalRef, scope:typeof next.scope==="string" ? next.scope : link.scope, publishing:link.nolioPublishing };
    },
    { timeout: 15000 },
  );
}

export async function nolioRequest(
  token: string,
  path: string,
  method = "GET",
  body?: unknown,
) {
  const res = await fetch(api + path, {
    method,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok)
    throw new ApiError(
      `Nolio returned ${res.status}. Review the connection and calendar before retrying.`,
      res.status === 429 ? 429 : 502,
    );
  return res.json();
}
