import { teamResults } from "./nolio-team-gate";
import { meters, seconds } from "./nolio-contract";
import { dateKey, localDate, addDaysKey } from "./dates";
import { ApiError } from "./access";
import { nolioAuthorization, nolioRequest } from "./nolio-client";

type Row = Record<string, unknown>;
type Page = { data: Row[]; has_more: boolean };
type Kind = "trainings" | "competitions";
// Nolio API v2 migration guide sections 5.6 and 6. No GPS, names,
// provider ids or files leave this adapter. Restricted rows stay excluded.
export async function raceGarmin(
  userId: string,
  end: string,
  timezone: string,
  api = { auth: nolioAuthorization, read: nolioRequest },
) {
  if (
    (!teamResults(userId) && (process.env.ENABLE_NOLIO_RESULTS !== "true" ||
    !process.env.NOLIO_WEBHOOK_SECRET)) ||
    !process.env.TOKEN_ENCRYPTION_KEY
  )
    throw new ApiError("Nolio results are disabled.", 409);
  try {
    localDate(end, timezone);
  } catch {
    throw new ApiError("Invalid end date.");
  }
  if (end > dateKey(new Date(), timezone))
    throw new ApiError("Choose a past date or today.");
  const start = addDaysKey(end, -6);
  const { token, scope, owner } = await api.auth(userId);
  const scopes = scope?.split(/\s+/);
  if (
    !/^usr_[A-Za-z0-9]+$/.test(owner) ||
    !scopes?.includes("real:read") ||
    !scopes.includes("settings:read")
  )
    throw new ApiError("Nolio completed activity permission required.", 403);
  const me = await api.read(token, "me/");
  if (me?.id !== owner || me.timezone !== timezone)
    throw new ApiError("Check Nolio owner and time zone.", 409);
  async function list(kind: Kind) {
    const seen = new Set<string>(),
      out: {
        kind: Kind;
        date: string;
        seconds: number | null;
        meters: number | null;
      }[] = [];
    const params = new URLSearchParams({
      date_from: start,
      date_to: end,
      limit: "100",
      fields:
        "id,user,date_start,source,restriction,total_duration,total_distance,duration,distance",
    });
    for (let n = 0; n < 4; n++) {
      const page: Page = await api.read(token, "real/" + kind + "/?" + params);
      if (
        !Array.isArray(page?.data) ||
        page.data.length > 100 ||
        typeof page.has_more !== "boolean"
      )
        break;
      for (const r of page.data) {
        const id = r?.id,
          date = r?.date_start;
        if (
          r?.user !== owner ||
          typeof id !== "string" ||
          !(
            kind === "trainings" ? /^trn_[A-Za-z0-9]+$/ : /^cmp_[A-Za-z0-9]+$/
          ).test(id) ||
          seen.has(id) ||
          typeof date !== "string" ||
          date < start ||
          date > end
        )
          throw new ApiError("Nolio result mismatch.", 409);
        localDate(date, timezone);
        seen.add(id);
        if (
          r.source !== "garmin" ||
          (r.restriction != null && r.restriction !== false)
        )
          continue;
        const time = seconds(r.total_duration ?? r.duration),
          distance = meters(r.total_distance ?? r.distance);
        if (time !== null || distance !== null)
          out.push({ kind, date, seconds: time, meters: distance });
      }
      if (!page.has_more) return out;
      if (!page.data.length) break;
      params.set("starting_after", String(page.data[page.data.length - 1].id));
    }
    throw new ApiError("Incomplete Nolio week.", 409);
  }
  const [runs, races] = await Promise.all([
    list("trainings"),
    list("competitions"),
  ]);
  const current = await api.auth(userId);
  if (current.owner !== owner || current.scope !== scope)
    throw new ApiError("Nolio connection changed.", 409);
  return [...runs, ...races].sort((a, b) => b.date.localeCompare(a.date));
}
