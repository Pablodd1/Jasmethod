import { calendarScope, plannedScope, resultsScope } from "./nolio-team-gate";
import { createHash, createHmac } from "node:crypto";

type Config = { clientId: string; clientSecret: string; redirectUri: string };
const base = "https://www.nolio.io";
const scopes = ["planned:read", "planned:write", "settings:read",
  ...(process.env.ENABLE_NOLIO_RESULTS === "true" && process.env.NOLIO_WEBHOOK_SECRET ? ["real:read"] : [])];

function requiredScopes(readOnly:boolean, results:boolean) {
  return readOnly ? (results ? resultsScope : plannedScope).split(" ") : scopes;
}

function verifier(cfg: Config, state: string) {
  return createHmac("sha256", cfg.clientSecret)
    .update("jmm-nolio-pkce:" + state)
    .digest("base64url");
}

export function nolioAuthUrl(cfg: Config, state: string, readOnly=false, results=false) {
  const url = new URL("/api/authorize/", base);
  url.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    state,
    scope: requiredScopes(readOnly, results).join(" "),
    code_challenge_method: "S256",
    code_challenge: createHash("sha256")
      .update(verifier(cfg, state))
      .digest("base64url"),
  }).toString();
  return url.toString();
}

export async function nolioExchange(cfg: Config, code: string, state?: string, readOnly=false, results=false) {
  if (!state) throw Error("Missing authorization transaction");
  const response = await fetch(base + "/api/token/", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      code,
      code_verifier: verifier(cfg, state),
    }),
  });
  if (!response.ok) throw Error("Nolio authorization exchange failed");
  const token = await response.json();
  if (
    typeof token.access_token !== "string" ||
    !token.access_token ||
    (readOnly && !calendarScope(token.scope, results)) ||
    !requiredScopes(readOnly, results).every(
      (scope) =>
        typeof token.scope === "string" &&
        token.scope.split(/\s+/).includes(scope),
    )
  )
    throw Error("Required Nolio permissions missing");
  const me = await fetch(base + "/api/v2/me/", {
    headers: { Authorization: "Bearer " + token.access_token },
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
    redirect: "error",
  });
  if (!me.ok) throw Error("Nolio identity unavailable");
  const identity = await me.json();
  if (
    typeof identity.id !== "string" ||
    !/^usr_[A-Za-z0-9]+$/.test(identity.id)
  )
    throw Error("Invalid Nolio identity");
  return { ...token, athlete: { id: identity.id } };
}
