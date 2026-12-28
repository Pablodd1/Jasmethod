import { Decoder, Stream } from "@garmin/fitsdk";
import { createHash } from "node:crypto";
import { parseRaceCourseGpx, type RaceCourseResult } from "./race-course";
import { axialWind } from "./race-comparison";
import { canonicalSession } from "./canonical-session";
import { buildFitWorkout } from "./fit-export";

type Input = Record<string, unknown>;
function numberIn(x: unknown, min: number, max: number) {
  if (typeof x !== "number" || !Number.isFinite(x) || x < min || x > max)
    throw Error("Check route parameters");
  return x;
}
function meters(x: unknown, max = 50000) {
  const n = numberIn(x, 1, max);
  if (!Number.isInteger(n)) throw Error("Use whole units");
  return n;
}
function parseRoute(route: unknown) {
  if (typeof route !== "string") throw Error("Select a GPX or FIT course");
  if (route.trimStart().startsWith("<")) return parseRaceCourseGpx(route);
  const decoder = new Decoder(
    Stream.fromByteArray(Buffer.from(route, "base64")),
  );
  if (!decoder.checkIntegrity()) throw Error("FIT integrity failed");
  const { messages: m, errors } = decoder.read();
  if (
    errors.length ||
    m.fileIdMesgs?.length !== 1 ||
    m.fileIdMesgs[0].type !== "course" ||
    !m.recordMesgs?.length ||
    m.recordMesgs.length > 1750
  )
    throw Error("Use a FIT course with 2–1750 records");
  const coord = (x: unknown) =>
    (numberIn(x, -2147483648, 2147483647) * 180) / 2147483648;
  const points = m.recordMesgs.map(
    (r: {
      positionLat?: number;
      positionLong?: number;
      altitude?: number;
      enhancedAltitude?: number;
    }) => {
      const h = r.enhancedAltitude ?? r.altitude;
      return `<trkpt lat="${coord(r.positionLat)}" lon="${coord(r.positionLong)}">${h == null ? "" : "<ele>" + numberIn(h, -500, 9000) + "</ele>"}</trkpt>`;
    },
  );
  return parseRaceCourseGpx(
    '<gpx version="1.1"><trk><trkseg>' +
      points.join("") +
      "</trkseg></trk></gpx>",
  );
}

// Match each traversal, including return legs. Local planar projection only on short edges.
function risks(c: RaceCourseResult, osm: unknown, manual: unknown) {
  if (typeof manual !== "string" || typeof osm !== "string")
    throw Error("Missing route review");
  const offsets = new Set<number>();
  if (manual.trim())
    for (const raw of manual.split(",")) {
      if (!/^\s*\d+\s*$/.test(raw)) throw Error("Invalid stop distance");
      offsets.add(numberIn(Number(raw), 0, c.distanceM));
    }
  if (!osm.trim()) return [...offsets];
  const items = JSON.parse(osm).elements;
  if (!Array.isArray(items) || items.length > 15000)
    throw Error("Check OSM extract");
  const count = new Map<number, number>();
  for (const e of items)
    if (e.type === "way" && e.tags?.highway && Array.isArray(e.nodes)) {
      for (const id of new Set<number>(e.nodes))
        count.set(id, (count.get(id) || 0) + 1);
    }
  const nodes = items.filter(
    (e) =>
      e.type === "node" &&
      ([
        "stop",
        "give_way",
        "traffic_signals",
        "crossing",
        "mini_roundabout",
      ].includes(e.tags?.highway) ||
        e.tags?.crossing ||
        (count.get(e.id) || 0) > 1),
  );
  if (nodes.length * c.segments.length > 2000000)
    throw Error("Use a smaller OSM extract");
  for (const n of nodes) {
    const lat = numberIn(n.lat, -90, 90),
      lon = numberIn(n.lon, -180, 180),
      scale = 111195 * Math.cos((lat * Math.PI) / 180);
    c.segments.forEach((s, i) => {
      const a = c.profile[i],
        b = c.profile[i + 1];
      const x = (lon - a.longitude) * scale,
        y = (lat - a.latitude) * 111195,
        dx = (b.longitude - a.longitude) * scale,
        dy = (b.latitude - a.latitude) * 111195;
      const t = Math.max(
        0,
        Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy)),
      );
      if (Math.hypot(x - t * dx, y - t * dy) <= 25)
        offsets.add(Math.round(s.startDistanceM + t * s.distanceM));
    });
  }
  return [...offsets];
}
export function planRun(input: Input) {
  const c = parseRoute(input.route);
  if (
    c.gapCount ||
    c.sourcePointCount > 1750 ||
    c.profile.length !== c.segments.length + 1 ||
    c.distanceM > 100000 ||
    c.segments.some(
      (s, i) =>
        s.distanceM > 250 ||
        Math.abs(c.profile[i].latitude) > 80 ||
        Math.abs(c.profile[i].longitude - c.profile[i + 1].longitude) > 180,
    )
  )
    throw Error(
      "Use one continuous track with distinct points at most 250 m apart",
    );
  const stops = risks(c, input.osm, input.stops).sort((a, b) => a - b);
  if (stops.length > 500) throw Error("Too many stops");
  const reps = meters(input.reps, 20),
    pace = numberIn(input.pace, 120, 1200);
  const wind = input.wind == null ? null : numberIn(input.wind, 0, 100);
  const from = wind === null || wind === 0 ? 0 : numberIn(input.from, 0, 360);
  const step = (name: string, phase: string, m: number) => ({ name, phase, m });
  const steps = [
    step("Warm up", "warmup", meters(input.warm)),
    ...Array.from({ length: reps }, (_, i) => [
      step("Rep " + (i + 1), "active", meters(input.work)),
      ...(i + 1 < reps ? [step("Easy", "recovery", meters(input.easy))] : []),
    ]).flat(),
    step("Cool down", "cooldown", meters(input.cool)),
  ];
  const total = steps.reduce((a, b) => a + b.m, 0);
  // Translate the entire workout. A forbidden stop interval rules out a range of starts.
  let offset = 0,
    positionM = 0;
  const excluded: { low: number; high: number }[] = [];
  for (const s of steps) {
    if (s.phase === "active")
      for (const stop of stops)
        excluded.push({
          low: stop - 50 - positionM - s.m,
          high: stop + 50 - positionM,
        });
    positionM += s.m;
  }
  for (const r of excluded.sort((a, b) => a.low - b.low)) {
    if (offset < r.low) break;
    offset = Math.max(offset, r.high + 1);
  }
  if (offset + total > c.distanceM)
    throw Error("No fit without changing the session");
  function point(d: number) {
    const i = c.segments.findIndex((s) => s.endDistanceM >= d);
    const a = c.profile[i],
      b = c.profile[i + 1],
      t = (d - a.distanceM) / c.segments[i].distanceM;
    return {
      lat: a.latitude + (b.latitude - a.latitude) * t,
      lon: a.longitude + (b.longitude - a.longitude) * t,
    };
  }
  let start = offset;
  const rows = steps.map((s) => {
    const at = start;
    start += s.m;
    let head = 0,
      delta = 0,
      known = true;
    for (const e of c.segments) {
      const overlap =
        Math.min(start, e.endDistanceM) - Math.max(at, e.startDistanceM);
      if (overlap <= 0) continue;
      if (e.gradePct === null) known = false;
      else delta += (overlap * e.gradePct) / s.m;
      if (wind !== null)
        head += (axialWind(from, e.bearingDeg!, wind) * overlap) / s.m;
    }
    return {
      ...s,
      at,
      ...point(at),
      grade: known ? delta.toFixed(1) : null,
      head: wind === null ? null : head.toFixed(1),
    };
  });
  const revision = createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");
  const preview = { revision, offset, total, stops, rows };
  function files(approval: string) {
    if (approval !== revision) throw Error("Review again");
    const durationMin = (total * pace) / 60000;
    const session = canonicalSession({
      athleteId: "route",
      workout: {
        id: revision,
        userId: "route",
        title: "Route run",
        sport: "run",
        durationMin,
      },
      prescription: {
        sport: "run",
        durationMin,
        verdict: "full",
        steps: steps.map((s) => ({
          ...s,
          seconds: Math.max(1, Math.round((s.m * pace) / 1000)),
          endpoint: { type: "distance", meters: s.m },
          target: { type: "open" },
          zone: "z2",
        })),
      },
      profile: {},
      dateLocal: new Date().toISOString().slice(0, 10),
      timezone: "UTC",
    });
    if (session.steps.length !== steps.length) throw Error("Check workout");
    const fit = Buffer.from(buildFitWorkout(session, new Date())).toString(
      "base64",
    );
    const time = (d: number) =>
      "<Time>" +
      new Date(Date.UTC(2000, 0, 1) + (d - offset) * pace).toISOString() +
      "</Time>";
    const position = (d: number) => {
      const p = point(d);
      return `<Position><LatitudeDegrees>${p.lat}</LatitudeDegrees><LongitudeDegrees>${p.lon}</LongitudeDegrees></Position>`;
    };
    const track = [
      offset,
      ...c.profile
        .map((p) => p.distanceM)
        .filter((d) => d > offset && d < offset + total),
      offset + total,
    ]
      .map(
        (d) =>
          `<Trackpoint>${time(d)}${position(d)}<DistanceMeters>${d - offset}</DistanceMeters></Trackpoint>`,
      )
      .join("");
    const cues = [...rows, { at: offset + total, name: "Finish" }]
      .map(
        (r) =>
          `<CoursePoint><Name>${r.name}</Name>${time(r.at)}${position(r.at)}<PointType>Generic</PointType></CoursePoint>`,
      )
      .join("");
    const tcx = `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Courses><Course><Name>JMM Route</Name><Track>${track}</Track>${cues}</Course></Courses></TrainingCenterDatabase>`;
    return { fit, tcx };
  }
  return { preview, files };
}
