import { productionCalendar } from "./nolio-team-gate";
import { createHmac, createHash } from "node:crypto";
import { ApiError } from "./access";
import { nolioRequest } from "./nolio-client";
import { meters, seconds } from "./nolio-contract";

const scope = "real:read";
export const teamProvider = "nolio-team";
type Config = { clientId: string; clientSecret: string; redirectUri: string };

export function teamConfig(): Config | null {
  const { VERCEL_ENV, NEXT_PUBLIC_APP_URL, NOLIO_TEAM_CLIENT_ID: clientId,
    NOLIO_TEAM_CLIENT_SECRET: clientSecret } = process.env;
  if ((VERCEL_ENV !== "preview" && !productionCalendar()) || !clientId || !clientSecret || !NEXT_PUBLIC_APP_URL ||
      clientId === process.env.NOLIO_CLIENT_ID) return null;
  try {
    const base = new URL(NEXT_PUBLIC_APP_URL);
    if (base.protocol !== "https:" || base.username || base.password) return null;
    return { clientId, clientSecret, redirectUri: base.origin + "/api/connectors/nolio-team/callback" };
  } catch { return null; }
}

function verifier(cfg: Config, state: string) {
  return createHmac("sha256", cfg.clientSecret).update("jmm-team-read:" + state).digest("base64url");
}

export function teamAuthorization(cfg: Config, state: string) {
  const url = new URL("https://www.nolio.io/api/authorize/");
  url.search = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: "code",
    scope, state, code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier(cfg, state)).digest("base64url"),
  }).toString();
  return url;
}

// Reject over-broad grants too. A publishing client must never work here.
export function requireTeamScope(granted: unknown) {
  if (typeof granted !== "string" || granted.trim() !== scope)
    throw new ApiError("Authorize only completed workout read access.", 403);
}

type WorkoutPage = { data?: unknown; has_more?: boolean };

export function ownWorkout(owner: unknown, page: WorkoutPage | null) {
  if (typeof owner !== "string" || !/^usr_[A-Za-z0-9]+$/.test(owner) ||
      !Array.isArray(page?.data) || page.data.length > 1)
    throw new ApiError("Unexpected Nolio response.", 502);
  if (!page.data.length) {
    if (page.has_more !== false) throw new ApiError("Incomplete workout response.", 502);
    return null;
  }
  const row: Record<string, unknown> | null = page.data[0];
  if (row?.user !== owner || typeof row.id !== "string" || !/^trn_[A-Za-z0-9]+$/.test(row.id) ||
      typeof row.date_start !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date_start))
    throw new ApiError("Could not verify workout ownership or date.", 502);
  const restricted = !!row.restriction || typeof row.source !== "string" || !row.source.trim() || /strava/i.test(row.source);
  return {
    date: row.date_start, restricted,
    durationSeconds: restricted ? null : seconds(row.total_duration ?? row.duration),
    distanceMeters: restricted ? null : meters(row.total_distance ?? row.distance),
  };
}

// A single request lifetime. No connector, refresh token, webhook or sync job.
export async function readTeamWorkout(cfg: Config, state: string, code: string) {
  const response = await fetch("https://www.nolio.io/api/token/", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      grant_type: "authorization_code", code, code_verifier: verifier(cfg, state),
      redirect_uri: cfg.redirectUri, client_id: cfg.clientId, client_secret: cfg.clientSecret,
    }),
  });
  if (!response.ok) throw new ApiError("Nolio authorization failed.", 502);
  const token = await response.json();
  requireTeamScope(token?.scope);
  if (typeof token.access_token !== "string" || !token.access_token.trim())
    throw new ApiError("Nolio did not return an access token.", 502);
  const me = await nolioRequest(token.access_token, "me/");
  if (typeof me?.id !== "string" || !/^usr_[A-Za-z0-9]+$/.test(me.id))
    throw new ApiError("Could not verify Nolio identity.", 502);
  // No athlete parameter. Nolio defaults to the authenticated owner, newest first.
  const fields = "id,user,date_start,source,restriction,total_duration,total_distance,duration,distance";
  const page = await nolioRequest(token.access_token, "real/trainings/?limit=1&fields=" + fields);
  return ownWorkout(me.id, page);
}
