import { intervalsConnectorEnabled, trainingCapabilities, stravaConnectorEnabled, STRAVA_DISABLED_MESSAGE } from "@/lib/capabilities";
import { intervalsOAuthConfigured } from "@/lib/intervals-oauth";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { athlinksConfigured } from "@/lib/athlinks";
import { ATHLINKS_DEFERRED } from "@/lib/athlinks-availability";
import { disconnectIntervals, intervalsPilotAllows, IntervalsOAuthError } from "@/lib/intervals-oauth";
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const connectors = await prisma.connector.findMany({
    where: { userId: user.id },
    select: {
      provider: true,
      status: true,
      lastSyncAt: true,
      lastSyncCount: true,
      lastError: true,
      syncStartedAt: true,
    },
  });
  const configs = [
    {
      id: "nolio", name: "Nolio", env: "NOLIO",
      description: process.env.ENABLE_NOLIO_RESULTS==="true" && process.env.NOLIO_WEBHOOK_SECRET
        ? "Connect your calendar and allow private review of new completed workouts. Reconnect to grant results access."
        : "Link your own Nolio calendar for structured workout publishing.",
    },
    {
      id: "strava",
      name: "Strava",
      env: "STRAVA",
      description: stravaConnectorEnabled() ? "Import recorded activities. Sync after connecting." : STRAVA_DISABLED_MESSAGE,
    },
    {
      id: "google_cal",
      name: "Google Calendar",
      env: "GOOGLE",
      path: "google-cal",
      description:
        "Import busy time and publish your upcoming planned workouts.",
    },
    {
      id: "oura",
      name: "Oura",
      env: "OURA",
      description: "Import sleep, HRV and readiness. Sync after connecting.",
    },
    {
      id: "whoop",
      name: "Whoop",
      env: "WHOOP",
      description: "Import recovery, HRV and sleep; or upload cycle CSV.",
    },
  ];
  const providers: any[] = configs.map((p) => {
    const configured = !!(
      process.env[`${p.env}_CLIENT_ID`] && process.env[`${p.env}_CLIENT_SECRET`]
    ) && (p.id !== "strava" || stravaConnectorEnabled());
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      configured: p.id === "whoop" || configured,
      setupEnv: [`${p.env}_CLIENT_ID`, `${p.env}_CLIENT_SECRET`],
      method: configured
        ? "oauth"
        : p.id === "whoop"
          ? "upload"
          : "unavailable",
      connectUrl: configured
        ? `/api/connectors/${p.path || p.id}/authorize`
        : null,
      capabilities: { imports: p.id !== "nolio" && (p.id !== "strava" || stravaConnectorEnabled()), publishesStructuredWorkouts: p.id === "nolio" && configured, automaticDeviceDelivery: false },
      status:
        connectors.find((c) => c.provider === p.id)?.status || "disconnected",
    };
  });
  providers.push(
    ...[
      {
        id: "garmin",
        name: "Garmin / COROS",
        description:
          "Upload completed TCX, FIT or Garmin activities CSV. Automatic Garmin/COROS imports and structured workout delivery are not implemented.",
        capabilities: { imports: "file", publishesStructuredWorkouts: false, automaticDeviceDelivery: false },
      },
      {
        id: "apple",
        name: "Apple Health",
        description:
          "Upload export.xml from your Apple Health export (maximum 4 MB).",
      },
      {
        id: "athlinks",
        name: "Athlinks",
        description:
          "Optional race-history imports are deferred. Add races and personal bests manually; existing imported records remain available.",
        deferred: ATHLINKS_DEFERRED,
      },
      {
        id: "intervals",
        name: "Intervals.icu",
        description:
          "Authorize your own Intervals.icu account to import permitted activities and wellness, and publish structured run/bike workouts. Garmin forwarding requires your Intervals connection; watch receipt remains unverified.",
        method: "oauth" as const,
        connectUrl: "/api/connectors/intervals/authorize",
        setupEnv: ["INTERVALS_CLIENT_ID", "INTERVALS_CLIENT_SECRET"],
        capabilities: { imports: true, publishesStructuredWorkouts: true, automaticDeviceDelivery: false },
      },
    ].map((p) => ({
      ...p,
      method: p.id === "athlinks" ? "athlinks" : p.id === "intervals" ? "oauth" : "upload",
      configured: p.id === "athlinks" ? athlinksConfigured() : p.id === "intervals" ? intervalsOAuthConfigured() && intervalsPilotAllows(user.id) : true,
      status:
        connectors.find((c) => c.provider === p.id)?.status || "disconnected",
    })),
  );
  return Response.json({
    capabilities: trainingCapabilities(),
    providers: providers.filter(p => p.id !== "intervals" || intervalsConnectorEnabled()).map((p) => ({
      ...p,
      ...connectors.find((c) => c.provider === p.id),
    })),
    connectors: connectors.filter(c => c.provider !== "intervals" || intervalsConnectorEnabled()),
  });
}
export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body.provider !== "string") return Response.json({ error: "Provider is required" }, { status: 400 });
  const provider = body.provider;
  if (provider === "coros" || provider === "garmin_direct") return Response.json({
    error: "Use the provider's authorization controls to disconnect safely.", code: "dedicated_disconnect_required",
  }, { status: 409, headers: { "Cache-Control": "private, no-store" } });
  if (provider === "nolio") {
    const {endNolioAccess}=await import("@/lib/nolio-results");
    await prisma.$transaction(tx=>endNolioAccess(tx,user.id),{isolationLevel:"Serializable"});
    return Response.json({ok:true});
  }
  if (provider === "intervals") {
    const targetAthlete = body.athleteId || new URL(req.url).searchParams.get("athleteId");
    if (targetAthlete && targetAthlete !== user.id) return Response.json({ error: "Disconnect your own account." }, { status: 403 });
    try { return Response.json(await disconnectIntervals(user.id)); }
    catch (error) {
      return Response.json({ error: error instanceof IntervalsOAuthError ? error.message : "Could not disconnect. Please retry.",
        code: error instanceof IntervalsOAuthError ? error.code : "disconnect_failed" },
      { status: error instanceof IntervalsOAuthError ? error.status : 503 });
    }
  }
  await prisma.connector.updateMany({
    where: { userId: user.id, provider: String(provider) },
    data: {
      status: "disconnected",
      tokenEnc: null,
      refreshEnc: null,
      expiresAt: null,
      lastError: null,
      syncStartedAt: null,
    },
  });
  return Response.json({ ok: true });
}
