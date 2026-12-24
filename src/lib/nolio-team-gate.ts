export const calendarProvider = "nolio-team-calendar";

export function calendarPilot(id: string) {
  return !!id && process.env.VERCEL_ENV === "preview" &&
    process.env.JMM_NOLIO_BRIDGE_IDS === id && !!process.env.TOKEN_ENCRYPTION_KEY &&
    /^usr_[A-Za-z0-9]+$/.test(process.env.JMM_NOLIO_PREVIEW_OWNER ?? "") &&
    !process.env.NOLIO_CLIENT_ID && process.env.ENABLE_NOLIO_RESULTS !== "true";
}

export function calendarScope(scope:unknown) {
  return typeof scope === "string" && scope.trim().split(/\s+/).sort().join(" ") === "planned:read settings:read";
}
