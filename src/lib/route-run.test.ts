import test from "node:test";
import assert from "node:assert/strict";
import { Decoder, Stream, Encoder, Profile } from "@garmin/fitsdk";
import { XMLValidator } from "fast-xml-parser";
import { planRun } from "./route-run";
const track = (xs: number[]) =>
  '<gpx version="1.1"><trk><trkseg>' +
  xs.map((x) => `<trkpt lat="0" lon="${x / 1000}"/>`).join("") +
  "</trkseg></trk></gpx>";
const input = {
  route: track(Array.from({ length: 40 }, (_, i) => i)),
  warm: 200,
  work: 400,
  easy: 100,
  cool: 200,
  reps: 2,
  pace: 360,
  wind: 10,
  from: 90,
  osm: "",
  stops: "450",
};
test("shift all distances and verify separate exports", () => {
  const { preview: p, files } = planRun(input);
  assert.equal(p.offset, 301);
  assert.equal(p.total, 1300);
  assert.equal(p.rows[1].head, "10.0");
  assert.throws(() => files("old"));
  assert.throws(() => planRun({ ...input, pace: 365 }).files(p.revision));
  const { fit, tcx } = files(p.revision);
  const d = new Decoder(Stream.fromByteArray(Buffer.from(fit, "base64")));
  assert(d.checkIntegrity());
  const { messages, errors } = d.read();
  assert.deepEqual(errors, []);
  assert.deepEqual(
    messages.workoutStepMesgs?.map((s) => s.durationDistance),
    [200, 400, 100, 400, 200],
  );
  assert.equal(XMLValidator.validate(tcx), true);
  assert.equal(tcx.match(/<CoursePoint>/g)?.length, 6);
});
test("both loop traversals flagged", () => {
  const osm = JSON.stringify({
    elements: [
      {
        type: "node",
        tags: { highway: "traffic_signals" },
        lat: 0,
        lon: 0.0085,
      },
    ],
  });
  const p = planRun({
    ...input,
    stops: "",
    osm,
    route: track([0, 2, 4, 6, 8, 10, 12, 14, 12, 10, 8, 6, 4, 2, 0]),
  }).preview;
  assert.equal(p.stops.length, 2);
  for (const s of p.stops)
    for (const r of p.rows.filter((r) => r.phase === "active"))
      assert(s < r.at - 50 || s > r.at + r.m + 50);
});
test("reject no fit, sparse track, malformed FIT, bad parameters", () => {
  for (const change of [
    { work: 3000 },
    { route: track([0, 5, 10]) },
    { route: "bad" },
    { reps: 1.2 },
    { osm: "{}" },
    { stops: "-1" },
  ])
    assert.throws(() => planRun({ ...input, ...change }));
});
test("FIT course accepted while activities rejected", () => {
  function encode(type: string) {
    const enc = new Encoder();
    const id = { mesgNum: Profile.MesgNum.FILE_ID, type };
    enc.writeMesg(id);
    for (let i = 0; i < 30; i++) {
      const record = {
        mesgNum: Profile.MesgNum.RECORD,
        positionLat: 0,
        positionLong: Math.round(((i * 0.001) / 180) * 2147483648),
      };
      enc.writeMesg(record);
    }
    return Buffer.from(enc.close()).toString("base64");
  }
  assert.equal(
    planRun({ ...input, route: encode("course") }).preview.offset,
    301,
  );
  assert.throws(() => planRun({ ...input, route: encode("activity") }));
});

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { canCoach, ApiError } from "./access";
import { appMutationOriginAllowed } from "./request-origin";
import * as http from "./race-scenario-http";

test("actual handler limits review to same-origin coaches and gates exports on unchanged input", async () => {
  let role = "athlete";
  const deps: Record<string, unknown> = {
    "@/lib/route-run": { planRun },
    "@/lib/access": {
      canCoach,
      ApiError,
      trainingAccess: async () => ({ actor: { id: "fixture", role } }),
    },
    "@/lib/request-origin": {
      appMutationOriginAllowed: (r: Request) =>
        appMutationOriginAllowed(r, { APP_URL: "https://example.test" }),
    },
    "@/lib/ratelimit": { rateLimit: () => ({ ok: true }) },
    "@/lib/race-scenario-http": http,
  };
  const source = readFileSync(
    "src/app/api/race-scenarios/route-run/route.ts",
    "utf8",
  );
  const out = {} as { POST: (req: Request) => Promise<Response> };
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    { exports: out, require: (id: string) => deps[id], Response },
  );
  const post = (approval?: string, origin = "https://example.test") =>
    out.POST(
      new Request("https://example.test", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ ...input, approval }),
      }),
    );
  assert.equal((await post()).status, 403);
  role = "coach";
  assert.equal((await post(undefined, "https://other.test")).status, 403);
  const p = await (await post()).json();
  assert.equal(p.fit, undefined);
  assert.equal((await post("changed")).status, 409);
  const res = await post(p.revision);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.ok((await res.json()).fit);
});

test("missing conditions are explained before approval and zero wind stays measured as zero", () => {
  const unknown = planRun({ ...input, wind: null, from: null }).preview;
  assert.ok(unknown.rows.every((r) => r.grade === null && r.head === null));
  assert.throws(() => planRun({ ...input, wind: 10, from: null }));
  const calm = planRun({ ...input, wind: 0, from: null }).preview;
  assert.ok(calm.rows.every((r) => r.head === "0.0"));
  const ui = readFileSync("src/components/route-run.tsx", "utf8");
  const preview = ui.slice(0, ui.indexOf('name="review"'));
  assert.match(preview, /r.grade \?\? "— Elevation missing for this step"/);
  assert.match(preview, /r.head \?\? "— Wind speed not supplied"/);
});
