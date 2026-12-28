import type { RaceCourseResult } from "./race-course";
import type { RaceWeatherResult, RaceWeatherPoint } from "./race-weather";
import {
  cyclingCrankPower,
  cyclingSpeed,
  runningGradeCost,
  type RaceScenarioResult,
  type ScenarioSport,
} from "./race-scenario";
import { bikeHeatPowerFactorFromWbgt, runHeatPaceFactor } from "./weather";

function bounded(n: number, min: number, max: number, label: string) {
  if (!Number.isFinite(n) || n < min || n > max) throw Error(label);
  return n;
}
export function axialWind(from: number, heading: number, speed: number) {
  return (
    bounded(speed, 0, 100, "Wind") *
    Math.cos(
      ((bounded(from, 0, 360, "Direction") -
        bounded(heading, 0, 360, "Heading")) *
        Math.PI) /
        180,
    )
  );
}
// Current is signed along the intended course, positive downstream. Cross-stream
// velocity must be cancelled by the swimmer to stay on the selected line.
export function swimSpeed(pace100: number, along: number, cross: number) {
  const v = 100 / bounded(pace100, 1, 10000, "Swim pace");
  bounded(cross, -10, 10, "Cross current");
  const ground =
    Math.sqrt(v * v - cross * cross) + bounded(along, -10, 10, "Along current");
  return bounded(ground, 0.01, 20, "Current prevents forward progress");
}

function atTime(points: RaceWeatherPoint[], ms: number) {
  let a = 0,
    b = points.length - 1;
  if (
    !points.length ||
    ms < Date.parse(points[0].at) ||
    ms > Date.parse(points[b].at)
  )
    throw Error("Forecast coverage");
  while (b - a > 1) {
    const mid = (a + b) >> 1;
    if (Date.parse(points[mid].at) <= ms) a = mid;
    else b = mid;
  }
  const p =
    ms - Date.parse(points[a].at) <= Date.parse(points[b].at) - ms
      ? points[a]
      : points[b];
  if (!(Math.abs(Date.parse(p.at) - ms) <= 3600000))
    throw Error("Hourly forecast gap");
  return p;
}
export interface ComparisonOptions {
  courses?: Partial<Record<ScenarioSport, RaceCourseResult>>;
  weather?: RaceWeatherResult;
  t1?: number;
  current?: { along: number; cross: number };
  bikeW?: number;
  cda?: number;
  crr?: number;
  density?: number;
  wbgt?: number;
  brickPct?: number;
  desiredMps?: number;
  runPace?: number;
}
export interface ComparisonRow {
  sport: ScenarioSport;
  endM: number;
  startSec: number;
  seconds: number;
  speed: number;
  wind: number | null;
  temperature: number | null;
  sample: string | null;
  watts: number | null;
  requiredW: number | null;
}
// A separate sensitivity calculation on an already eligible, server-calculated
// preview. Never mutate the immutable scenario or infer a target from fitness.
export function compareCourse(
  result: RaceScenarioResult,
  opt: ComparisonOptions,
  now = Date.now(),
) {
  const input = result.inputSnapshot,
    forecast = opt.weather;
  if (result.durationSeconds == null) throw Error("Incomplete scenario");
  const start = Date.parse(input.startAt ?? "");
  if (forecast) {
    const age = now - Date.parse(forecast.fetchedAt ?? "");
    if (
      input.weather.kind !== "forecast" ||
      forecast.status !== "fresh" ||
      forecast.kind !== "forecast" ||
      !(age >= 0 && age <= 3600000) ||
      !Number.isFinite(start) ||
      Date.parse(forecast.requestedAt) !== start
    )
      throw Error("Refresh venue forecast");
  }
  if (opt.desiredMps !== undefined) bounded(opt.desiredMps, 0.1, 40, "Speed");
  const tri = input.eventType === "triathlon",
    trans = input.transitionSeconds;
  const t1 = tri
    ? bounded(opt.t1 ?? (trans === 0 ? 0 : NaN), 0, trans, "T1 seconds")
    : 0;
  const rows: ComparisonRow[] = [];
  let time = tri ? 0 : trans,
    workKj = 0;
  const heat =
    opt.wbgt === undefined ? null : bounded(opt.wbgt, -10, 50, "WBGT");
  for (const leg of input.legs) {
    if (!leg.targetConfirmed || !leg.target) throw Error("Target");
    if (tri)
      time += leg.sport === "bike" ? t1 : leg.sport === "run" ? trans - t1 : 0;
    const course = opt.courses?.[leg.sport];
    const windRoute = forecast && leg.sport !== "swim";
    const fallback = {
      distanceM: leg.distanceM,
      grade: 0,
      headwindMps: 0,
      speedCapMps: null,
    };
    const base = leg.segments.length ? leg.segments : [fallback];
    if (
      windRoute &&
      (!course || course.gapCount || course.segments.length > 10000)
    )
      throw Error("Use one continuous GPX per road leg, up to 10,000 sections");
    const sections = windRoute
      ? course!.segments.map((s) => {
          if (s.elevationChangeM == null || s.bearingDeg == null)
            throw Error("GPX elevation or bearing");
          return {
            ...fallback,
            distanceM: Math.hypot(s.distanceM, s.elevationChangeM),
            grade: s.elevationChangeM / s.distanceM,
            bearing: s.bearingDeg,
            speedCapMps: base[0].speedCapMps,
          };
        })
      : base.map((s) => ({ ...s, bearing: null }));
    if (
      Math.abs(
        sections.reduce((sum, s) => sum + s.distanceM, 0) - leg.distanceM,
      ) > 0.01
    )
      throw Error("GPX distance mismatch");
    let endM = 0;
    for (const s of sections) {
      bounded(s.distanceM, Number.MIN_VALUE, 1e6, "Distance");
      bounded(
        s.grade,
        leg.sport === "run" ? -0.15 : -0.45,
        leg.sport === "run" ? 0.15 : 0.45,
        "Grade",
      );
      let remaining = s.distanceM;
      while (remaining > 0) {
        const p = forecast
          ? atTime(forecast.points, start + time * 1000)
          : null;
        if (p && s.bearing !== null) {
          if (p.windMs === null || (p.windMs !== 0 && p.windFromDeg === null))
            throw Error("Forecast wind missing");
          s.headwindMps = axialWind(p.windFromDeg ?? 0, s.bearing, p.windMs);
        }
        let speed: number,
          watts: number | null = null,
          requiredW: number | null = null;
        if (leg.sport === "swim") {
          speed = swimSpeed(
            leg.target * leg.timeMultiplier,
            opt.current?.along ?? 0,
            opt.current?.cross ?? 0,
          );
        } else if (leg.sport === "bike") {
          if (!leg.bike || leg.timeMultiplier !== 1) throw Error("Bike setup");
          const bike = {
            ...leg.bike,
            crr: bounded(opt.crr ?? leg.bike.crr, 0.0001, 0.1, "Crr"),
            airDensityKgM3: bounded(
              opt.density ?? leg.bike.airDensityKgM3,
              0.3,
              1.6,
              "Air density",
            ),
            cdaM2: bounded(opt.cda ?? leg.bike.cdaM2, 0.05, 2, "CdA"),
          };
          const target =
            bounded(opt.bikeW ?? leg.target, 1, 2500, "Bike W") *
            (heat === null ? 1 : bikeHeatPowerFactorFromWbgt(heat));
          const solved = cyclingSpeed(target, s, bike);
          if (solved === null) throw Error("Bike speed range");
          speed = Math.min(solved, s.speedCapMps ?? Infinity);
          watts = Math.max(0, cyclingCrankPower(speed, s, bike));
          if (
            opt.desiredMps !== undefined &&
            opt.desiredMps <= (s.speedCapMps ?? Infinity)
          )
            requiredW = Math.max(
              0,
              cyclingCrankPower(
                bounded(opt.desiredMps, 0.1, 40, "Speed"),
                s,
                bike,
              ),
            );
        } else {
          const factor =
            (heat === null ? 1 : runHeatPaceFactor(heat)) *
            (1 + bounded(opt.brickPct ?? 0, 0, 100, "Brick %") / 100);
          const flat =
            1000 /
            bounded(opt.runPace ?? leg.target, 10, 3600, "Run pace") /
            leg.timeMultiplier /
            factor;
          speed = Math.min(
            (flat * 3.6) / runningGradeCost(s.grade),
            s.speedCapMps ?? (s.grade < 0 ? flat : Infinity),
          );
        }
        bounded(speed, 0.001, 120, "Speed");
        const distance = forecast
          ? Math.min(remaining, 300 * speed)
          : remaining;
        const seconds = distance / speed;
        endM += distance;
        rows.push({
          sport: leg.sport,
          endM,
          startSec: time,
          seconds,
          speed,
          wind: leg.sport === "swim" ? null : s.headwindMps,
          temperature: p?.temperatureC ?? null,
          sample: p?.at ?? null,
          watts,
          requiredW,
        });
        time += seconds;
        remaining -= distance;
        workKj += ((watts ?? 0) * seconds) / 1000;
        if (rows.length > 25000) throw Error("Simplify route");
      }
    }
  }
  if (forecast) atTime(forecast.points, start + time * 1000);
  return { rows, seconds: time, workKj, delta: time - result.durationSeconds };
}
export type Comparison = ReturnType<typeof compareCourse>;
export function checkpoint(
  plan: Comparison,
  sport: ScenarioSport,
  meters: number,
  elapsed: number,
) {
  bounded(elapsed, 0, 604800, "Elapsed");
  const row = plan.rows.find((r) => r.sport === sport && r.endM >= meters);
  if (!row || meters < 0) throw Error("Distance outside leg");
  const expected = row.startSec + row.seconds - (row.endM - meters) / row.speed;
  return {
    delta: elapsed - expected,
    finish: elapsed + plan.seconds - expected,
  };
}

// Same-device interpolation only. Paired power and pace are selected by the
// athlete for comparable terrain, effort duration and measurement method.
export function paceAtPower(
  samples: { watts: number; secKm: number }[],
  watts: number,
) {
  if (samples.length < 2 || samples.length > 200)
    throw Error("2–200 paired observations");
  const sorted = samples.slice().sort((a, b) => a.watts - b.watts);
  for (const [i, p] of sorted.entries()) {
    bounded(p.watts, 1, 2500, "Watts");
    bounded(p.secKm, 60, 3600, "Seconds per km");
    if (
      i &&
      (p.watts === sorted[i - 1].watts || p.secKm >= sorted[i - 1].secKm)
    )
      throw Error("Check paired efforts");
  }
  bounded(
    watts,
    sorted[0].watts,
    sorted[sorted.length - 1].watts,
    "Outside observed power",
  );
  const i = sorted.findIndex((p) => p.watts >= watts);
  if (!i) return sorted[0].secKm;
  const a = sorted[i - 1],
    b = sorted[i],
    f = (watts - a.watts) / (b.watts - a.watts);
  return 1 / ((1 - f) / a.secKm + f / b.secKm);
}

export function observedSplit(meters: number, seconds: number) {
  const speed =
    bounded(meters, 0.01, 1e6, "Distance") /
    bounded(seconds, 0.01, 604800, "Elapsed");
  return { speed, secKm: 1000 / speed, sec100: 100 / speed };
}
export function comparisonCsv(plan: Comparison) {
  return [
    "leg,end_m,start_elapsed_s,duration_s,speed_mps,axial_wind_mps,temperature_C,weather_utc,crank_W,required_W",
    ...plan.rows.map((r) =>
      [
        r.sport,
        r.endM,
        r.startSec,
        r.seconds,
        r.speed,
        r.wind,
        r.temperature,
        r.sample ? new Date(r.sample).toISOString() : null,
        r.watts,
        r.requiredW,
      ].join(","),
    ),
  ].join("\r\n");
}

// Alternative sensitivity estimate under an explicit proportional-speed
// assumption. Median limits influence from individual stops and outliers.
export function medianPaceAtPower(
  samples: { watts: number; secKm: number }[],
  watts: number,
) {
  if (samples.length < 3 || samples.length > 200)
    throw Error("3–200 paired observations");
  const ratios = samples
    .map(
      (p) =>
        bounded(p.watts, 1, 2500, "Watts") *
        bounded(p.secKm, 60, 3600, "Seconds per km"),
    )
    .sort((a, b) => a - b);
  const powers = samples.map((p) => p.watts);
  bounded(
    watts,
    Math.min(...powers),
    Math.max(...powers),
    "Outside observed power",
  );
  const mid = Math.floor(ratios.length / 2);
  return (ratios[mid] + ratios[ratios.length - 1 - mid]) / 2 / watts;
}

// Chronological, single-device diagnostic. Only measurements on earlier days
// can support a row. Actual watts are known here, so this tests the pace
// conversion, not the athlete's ability to sustain the effort.
export function replayTraining(
  history: { date: string; watts: number; meters: number; seconds: number }[],
) {
  if (history.length > 200) throw Error("Up to 200 sessions");
  const data = history.map((x) => {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(x.date) ||
      !Number.isFinite(Date.parse(x.date)) ||
      new Date(x.date).toISOString().slice(0, 10) !== x.date
    )
      throw Error("YYYY-MM-DD");
    const secKm = observedSplit(x.meters, x.seconds).secKm;
    return {
      ...x,
      watts: bounded(x.watts, 1, 2500, "W"),
      secKm: bounded(secKm, 60, 3600, "s/km"),
    };
  });
  const rows = data.map((x) => {
    const older = data
      .filter((y) => y.date < x.date)
      .sort((a, b) => b.date.localeCompare(a.date));
    const exact = older.find((y) => y.watts === x.watts);
    const lower = older
      .filter((y) => y.watts < x.watts)
      .sort((a, b) => b.watts - a.watts)[0];
    const upper = older
      .filter((y) => y.watts > x.watts)
      .sort((a, b) => a.watts - b.watts)[0];
    const delta = (pace: number) => (pace * x.meters) / 1000 - x.seconds;
    const linear = exact
      ? delta(exact.secKm)
      : lower && upper && lower.secKm > upper.secKm
        ? delta(paceAtPower([lower, upper], x.watts))
        : null;
    const median =
      older.length >= 3 &&
      older.some((y) => y.watts <= x.watts) &&
      older.some((y) => y.watts >= x.watts)
        ? delta(medianPaceAtPower(older, x.watts))
        : null;
    return { date: x.date, seconds: x.seconds, linear, median };
  });
  const paired = rows.filter((r) => r.linear !== null && r.median !== null);
  function summary(key: "linear" | "median") {
    const errors = rows.filter((r) => r[key] !== null);
    const mape = (set: typeof rows) =>
      set.length
        ? (100 * set.reduce((s, r) => s + Math.abs(r[key]!) / r.seconds, 0)) /
          set.length
        : null;
    return {
      count: errors.length,
      mape: mape(errors),
      pairedMape: mape(paired),
    };
  }
  return {
    rows,
    paired: paired.length,
    linear: summary("linear"),
    median: summary("median"),
  };
}
