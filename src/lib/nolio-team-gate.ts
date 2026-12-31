export const calendarProvider = "nolio-team-calendar";

export function calendarOwner() {
  return process.env.VERCEL_ENV === "production"
    ? process.env.JMM_NOLIO_PRODUCTION_OWNER : process.env.JMM_NOLIO_PREVIEW_OWNER;
}

export function productionCalendar() {
  return process.env.VERCEL_ENV === "production" &&
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/,"") === "https://jasmiamimethod.fit" &&
    !!process.env.NOLIO_TEAM_CLIENT_ID && !!process.env.NOLIO_TEAM_CLIENT_SECRET &&
    !process.env.JMM_NOLIO_PREVIEW_OWNER && !!process.env.JMM_NOLIO_PRODUCTION_OWNER;
}

export function calendarPilot(id: string) {
  return !!id && (process.env.VERCEL_ENV === "preview" || productionCalendar()) &&
    process.env.JMM_NOLIO_BRIDGE_IDS === id && !!process.env.TOKEN_ENCRYPTION_KEY &&
    /^usr_[A-Za-z0-9]+$/.test(calendarOwner() ?? "") &&
    !process.env.NOLIO_CLIENT_ID && process.env.ENABLE_NOLIO_RESULTS !== "true";
}

export const resultsProvider = "nolio-team-calendar-results";
export const plannedScope = "planned:read settings:read";
export const resultsScope = "planned:read real:read settings:read";

export function teamResults(id: string) {
  return calendarPilot(id) && process.env.JMM_NOLIO_TEAM_RESULTS === "true";
}

export function calendarScope(scope:unknown, results=false) {
  return typeof scope === "string" && scope.trim().split(/\s+/).sort().join(" ") === (results ? resultsScope : plannedScope);
}
