import { calendarPilot, teamResults } from "@/lib/nolio-team-gate";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { teamConfig } from "@/lib/nolio-team-read";

export const dynamic = "force-dynamic";

export default async function TeamPreview() {
  if (!teamConfig()) notFound();
  const user=await getCurrentUser();
  if (!user) redirect("/login");
  const preview = process.env.VERCEL_ENV === "preview";
  if (!preview && !calendarPilot(user.id)) notFound();
  return (
    <main className="mx-auto max-w-xl space-y-5 px-6 py-12">
      {calendarPilot(user.id) && <section className="space-y-3 border-b pb-6">
        <h2 className="text-xl font-semibold">Connect your Nolio calendar</h2>
        <p>Read your planned workouts and sport settings. JMM stores encrypted access until you disconnect. No publishing.</p>
        <form method="post" action="/api/connectors/nolio-team/authorize">
          <input type="hidden" name="intent" value="calendar"/>
          <button className="rounded-lg bg-teal-800 px-4 py-3 text-white" type="submit">Connect planned calendar</button>
        </form>
        {teamResults(user.id) && <form method="post" action="/api/connectors/nolio-team/authorize">
          <input type="hidden" name="intent" value="calendar-results"/>
          <p>Optional · Read completed activities too. Replaces your calendar grant. Access stays encrypted until disconnected. Garmin summaries are read on demand without saving activities or sending alerts.</p>
          <button className="rounded-lg bg-teal-800 px-4 py-3 text-white" type="submit">Connect plan and completed workouts</button>
        </form>}
      </section>}
      {preview && <><h1 className="text-2xl font-semibold">Preview a completed Nolio workout</h1>
      <p>Authorize read access with your own Nolio account. JMM will display a JSON summary of
        your most recent completed training session. Races are separate.</p>
      <p>JMM discards the token and workout after this request. Your publishing connection stays unchanged.</p>
      <form method="post" action="/api/connectors/nolio-team/authorize">
        <button className="rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white" type="submit">
          Connect Nolio for one read
        </button>
      </form></>}
    </main>
  );
}
