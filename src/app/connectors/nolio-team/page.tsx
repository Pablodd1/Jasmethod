import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { teamConfig } from "@/lib/nolio-team-read";

export const dynamic = "force-dynamic";

export default async function TeamPreview() {
  if (!teamConfig()) notFound();
  if (!await getCurrentUser()) redirect("/login");
  return (
    <main className="mx-auto max-w-xl space-y-5 px-6 py-12">
      <h1 className="text-2xl font-semibold">Preview a completed Nolio workout</h1>
      <p>Authorize read access with your own Nolio account. JMM will display a JSON summary of
        your most recent completed training session. Races are separate.</p>
      <p>JMM discards the token and workout after this request. Your publishing connection stays unchanged.</p>
      <form method="post" action="/api/connectors/nolio-team/authorize">
        <button className="rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white" type="submit">
          Connect Nolio for one read
        </button>
      </form>
    </main>
  );
}
