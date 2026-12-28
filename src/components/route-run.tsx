"use client";
import { useAuth } from "./auth";
import { useState, type FormEvent } from "react";
import type { planRun } from "@/lib/route-run";
type Preview = ReturnType<typeof planRun>["preview"];
const fields = [
  ["warm", "Warm-up m", 1000],
  ["reps", "Reps (1–20)", 4],
  ["work", "Rep m", 400],
  ["easy", "Between reps m", 200],
  ["cool", "Cool-down m", 1000],
  ["pace", "TCX timing only · sec/km", 360],
  ["wind", "Wind km/h", ""],
  ["from", "Wind from °", ""],
] as const;
export function RouteRun() {
  const [plan, setPlan] = useState<Preview>();
  const [files, setFiles] = useState<{ fit: string; tcx: string }>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const { user } = useAuth();
  if (user?.role !== "coach" && user?.role !== "admin") return null;
  function reset() {
    setPlan(undefined);
    setFiles(undefined);
    setError("");
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const file = form.get("route") as File,
        map = form.get("map") as File;
      if (file.size + map.size > 3000000)
        throw Error("Choose smaller files (3 MB combined).");
      let route = "";
      if (/\.fit$/i.test(file.name)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        for (let i = 0; i < bytes.length; i += 24576)
          route += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
      } else route = await file.text();
      const values = Object.fromEntries(
        fields.map(([k]) => [k, form.get(k) ? Number(form.get(k)) : null]),
      );
      const res = await fetch("/api/race-scenarios/route-run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...values,
          route,
          osm: await map.text(),
          stops: form.get("stops"),
          approval: plan?.revision,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "Unable to review course");
      if (plan) setFiles(data);
      else setPlan(data);
    } catch (err) {
      reset();
      setError(err instanceof Error ? err.message : "Review failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mx-auto my-6 max-w-4xl rounded-xl border p-5">
      <summary className="cursor-pointer font-semibold">
        Coach · Route-aware running intervals
      </summary>
      <form
        onSubmit={submit}
        onChange={(e) => {
          if ((e.target as HTMLInputElement).name !== "review") reset();
        }}
      >
        <fieldset disabled={busy} className="space-y-4 py-4 min-w-0">
          <p>
            Upload to JMM for this review only. Use a single GPX track or FIT
            course with 2–1,750 distinct points, gaps ≤250 m. Optional
            OpenStreetMap Overpass JSON with nodes and ways.{" "}
            <a
              className="underline"
              href="https://www.openstreetmap.org/copyright"
            >
              © OpenStreetMap contributors
            </a>
            .
          </p>
          <label className="block">
            Course
            <input
              className="block max-w-full"
              name="route"
              type="file"
              accept=".fit,.gpx"
              required
            />
          </label>
          <label className="block">
            OSM extract
            <input
              className="block max-w-full"
              name="map"
              type="file"
              accept=".json"
            />
          </label>
          <label className="block">
            Known stops in metres from route origin, comma separated
            <input
              className="block border rounded p-2 bg-transparent"
              name="stops"
              placeholder="850, 2310"
            />
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {fields.map(([key, label, value]) => (
              <label key={key}>
                {label}
                <input
                  className="block w-full border p-2 rounded bg-transparent"
                  name={key}
                  type="number"
                  min={value === "" ? 0 : 1}
                  defaultValue={value}
                  required={value !== ""}
                />
              </label>
            ))}
          </div>
          <p>
            Map coverage unknown. Reps avoid marked stops by over 50 m. GPS can
            drift. Check every crossing, including recoveries. Always yield and
            disregard unsafe cues.
          </p>
          {plan && (
            <section aria-live="polite">
              <p>
                Start {plan.offset} m along the route · {plan.total} m session.
                Marked stops (m) {plan.stops.join(", ") || "none detected"}.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr>
                      {[
                        "Step",
                        "Start m",
                        "Length m",
                        "Lat, lon",
                        "Grade %",
                        "Headwind km/h",
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {plan.rows.map((r) => (
                      <tr key={r.at}>
                        <td>{r.name}</td>
                        <td>{r.at}</td>
                        <td>{r.m}</td>
                        <td>
                          {r.lat.toFixed(5)}, {r.lon.toFixed(5)}
                        </td>
                        <td>{r.grade ?? "— Elevation missing for this step"}</td>
                        <td>{r.head ?? "— Wind speed not supplied"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                FIT steps use distance with open targets. TCX is a separate
                course with estimated times. No location triggers or guaranteed
                alerts.
              </p>
              {!files && (
                <label>
                  <input name="review" type="checkbox" required /> I reviewed
                  the route, crossings and distances.
                </label>
              )}
            </section>
          )}
          {!files && (
            <button
              className="bg-blue-800 text-white p-3 rounded"
              type="submit"
            >
              {busy
                ? "Checking…"
                : plan
                  ? "Approve reviewed route and distances"
                  : "Preview placement"}
            </button>
          )}
          {files && (
            <div className="flex gap-5 underline">
              <a
                download="JMM-Run.fit"
                href={"data:application/octet-stream;base64," + files.fit}
              >
                Workout FIT
              </a>
              <a
                download="JMM-Route.tcx"
                href={
                  "data:application/xml;charset=utf-8," +
                  encodeURIComponent(files.tcx)
                }
              >
                Course TCX
              </a>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
        </fieldset>
      </form>
    </details>
  );
}
