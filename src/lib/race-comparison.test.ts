import { replayTraining } from "./race-comparison";
import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RaceComparison } from "../components/race-comparison";
import { advance } from "../components/race-live-progress";
import { freshDraft } from "./race-scenario-draft";
import { parseRaceCourseGpx, courseToScenarioSegments } from "./race-course";
import {
  calculateScenario,
  cyclingSpeed,
  cyclingCrankPower,
  type RaceScenarioInput,
  type ScenarioLeg,
  type ScenarioSport,
} from "./race-scenario";
import { parseRaceWeatherForecast } from "./race-weather";
import {
  axialWind,
  swimSpeed,
  compareCourse,
  comparisonCsv,
  checkpoint,
  medianPaceAtPower,
  paceAtPower,
  observedSplit,
} from "./race-comparison";

const at = "2026-10-20T12:00:00.000Z",
  now = Date.parse(at);
const course = parseRaceCourseGpx(
  '<gpx version="1.1"><trk><trkseg>' +
    [0, 0.01, 0]
      .map((lon) => '<trkpt lat="0" lon="' + lon + '"><ele>1</ele></trkpt>')
      .join("") +
    "</trkseg></trk></gpx>",
);
function leg(sport: ScenarioSport): ScenarioLeg {
  const target = sport === "bike" ? 210 : sport === "swim" ? 100 : 300;
  return {
    id: sport,
    sport,
    target,
    targetConfirmed: true,
    baseline: {
      sport,
      source: "manual",
      sourceId: null,
      context: "Synthetic test",
      protocol: "Test fixture",
      observedAt: "2026-10-10",
      value: target,
      metric:
        sport === "run"
          ? "pace_sec_km"
          : sport === "bike"
            ? "power_w"
            : "pace_sec_100m",
    },
    distanceM: sport === "swim" ? 500 : course.distanceM,
    segments: sport === "swim" ? [] : courseToScenarioSegments(course),
    timeMultiplier: 1,
    bike:
      sport === "bike"
        ? {
            totalMassKg: 80,
            cdaM2: 0.27,
            crr: 0.004,
            airDensityKgM3: 1.2,
            drivetrainEfficiency: 0.97,
            grossEfficiency: null,
          }
        : null,
    hrTargetBpm: null,
  };
}
const weather = parseRaceWeatherForecast(
  {
    properties: {
      meta: {
        updated_at: at,
        units: {
          wind_speed: "m/s",
          wind_from_direction: "degrees",
          air_temperature: "celsius",
        },
      },
      timeseries: [0, 1, 2].map((i) => ({
        time: new Date(now + i * 3600000).toISOString(),
        data: {
          instant: {
            details: {
              wind_speed: 5,
              wind_from_direction: 90,
              air_temperature: 22 + i,
            },
          },
        },
      })),
    },
  },
  { at, timeZone: "UTC", latitude: 0, longitude: 0 },
  at,
);
function race() {
  const input: RaceScenarioInput = {
    name: "Synthetic",
    eventType: "triathlon",
    legs: [leg("swim"), leg("bike"), leg("run")],
    startAt: at,
    transitionSeconds: 120,
    practicedCarbsGph: null,
    sensitivityPercent: 5,
    weather: {
      kind: "forecast",
      source: "Test forecast",
      issuedAt: at,
      validFrom: at,
      validTo: weather.coverageEnd,
      temperatureC: 22,
      humidityPct: null,
      windMps: 5,
    },
  };
  return calculateScenario(input, new Date(now));
}
test("Turf headings survive flat grade merging and wind reverses after turnaround", () => {
  assert.equal(courseToScenarioSegments(course).length, 1);
  assert.deepEqual(
    course.segments.map((s) => s.bearingDeg),
    [90, 270],
  );
  assert.ok(Math.abs(axialWind(0, 90, 5)) < 1e-9);
  const r = race(),
    snapshot = JSON.stringify(r);
  const p = compareCourse(
    r,
    { t1: 40, courses: { bike: course, run: course }, weather, desiredMps: 10 },
    now,
  );
  const bike = p.rows.filter((x) => x.sport === "bike");
  assert.deepEqual(
    bike.map((r) => r.wind),
    [5, -5],
  );
  assert.ok(
    bike[0].speed < bike[1].speed && bike[0].requiredW! > bike[1].requiredW!,
  );
  assert.equal(bike[0].startSec, 540);
  assert.equal(JSON.stringify(r), snapshot);
  assert.equal(comparisonCsv(p).split("\r\n").length, p.rows.length + 1);
});
test("arrival hour, coverage, stale weather, mismatched courses and missing directions", () => {
  const options = { t1: 20, weather, courses: { bike: course, run: course } };
  const r = race();
  r.inputSnapshot.legs[0].distanceM = 2000;
  const p = compareCourse(r, options, now);
  assert.equal(p.rows.find((x) => x.sport === "bike")?.temperature, 23);
  assert.throws(() => compareCourse(r, options, now + 3600001));
  assert.throws(() =>
    compareCourse(
      r,
      { ...options, weather: { ...weather, status: "stale" } },
      now,
    ),
  );
  assert.throws(() => compareCourse(r, { ...options, courses: {} }, now));
  assert.throws(() =>
    compareCourse(
      r,
      {
        ...options,
        weather: {
          ...weather,
          points: weather.points.map((x) => ({ ...x, windFromDeg: null })),
        },
      },
      now,
    ),
  );
  r.inputSnapshot.legs[0].distanceM = 7300;
  assert.throws(() => compareCourse(r, options, now));
});
test("straight swim vector, infeasible current and partial inputs", () => {
  assert.equal(swimSpeed(100, 0.2, 0), 1.2);
  assert.equal(swimSpeed(100, 0, 0.6), 0.8);
  assert.throws(() => swimSpeed(100, 0, 1.1));
  assert.throws(() => swimSpeed(100, -1, 0));
  assert.throws(() => swimSpeed(100, NaN, 0));
});
test("base parity, workload, sensitivity, transitions and checkpoint accounting", () => {
  const r = race(),
    p = compareCourse(r, { t1: 40 });
  assert.ok(Math.abs(p.delta) < 1e-6);
  assert.ok(p.workKj > 0);
  assert.ok(
    compareCourse(r, { t1: 40, wbgt: 30, brickPct: 4 }).seconds > p.seconds,
  );
  assert.ok(
    compareCourse(r, { t1: 40, bikeW: 240, cda: 0.2 }).seconds < p.seconds,
  );
  assert.throws(() => compareCourse(r, { t1: 121 }));
  assert.throws(() =>
    compareCourse({ ...r, durationSeconds: null }, { t1: 50 }),
  );
  assert.equal(checkpoint(p, "bike", 0, 550).delta, 10);
  assert.equal(checkpoint(p, "swim", 200, 200).delta, 0);
  assert.throws(() => checkpoint(p, "run", 1e6, 200));
});
test("bike round trip and speed limit", () => {
  const b = leg("bike"),
    s = b.segments[0];
  for (const w of [100, 200, 315])
    assert.ok(
      Math.abs(
        cyclingCrankPower(cyclingSpeed(w, s, b.bike!)!, s, b.bike!) - w,
      ) < 1e-7,
    );
  assert.equal(cyclingSpeed(NaN, s, b.bike!), null);
});
test("training pairs require support and refuse inconsistent interpolation", () => {
  const x = [
    { watts: 200, secKm: 400 },
    { watts: 250, secKm: 320 },
    { watts: 320, secKm: 250 },
  ];
  assert.equal(medianPaceAtPower(x, 250), 320);
  assert.equal(paceAtPower(x, 250), 320);
  assert.ok(Math.abs(paceAtPower(x, 225) - 80000 / 225) < 1e-8);
  assert.throws(() => paceAtPower(x, 350));
  assert.throws(() => paceAtPower([...x, x[0]], 240));
  assert.throws(() => medianPaceAtPower(x, NaN));
  assert.equal(observedSplit(500, 400).sec100, 80);
});
test("GPS discards jitter, unrealistic jumps and stale fixes", () => {
  const a = { lat: 0, lon: 0, ms: 0, accuracy: 4 };
  assert.equal(advance(a, { ...a, ms: 3000 }), 0);
  assert.equal(advance(a, { ...a, lon: 0.1, ms: 2000 }), null);
  assert.equal(advance(a, { ...a, ms: 31000 }), null);
  assert.ok(
    Math.abs(advance(a, { ...a, ms: 4000, lon: 0.0001 })! - 11.12) < 0.1,
  );
});
test("comparison UI is opt-in and hidden for unavailable previews", () => {
  const html = (es: boolean, result = race()) =>
    renderToStaticMarkup(
      React.createElement(RaceComparison, {
        es,
        result,
        draft: freshDraft(),
        imperial: true,
      }),
    );
  assert.match(html(false), /compare conditions/);
  assert.match(html(true), /Comparar/);
  assert.equal(html(false, { ...race(), durationSeconds: null }), "");
});

test("earlier days only, matched replay and invalid dates", () => {
  const inputs = [200, 250, 320, 240, 400].map((watts, i) => ({
    watts,
    date: "2026-10-0" + (i + 1),
    meters: 1000,
    seconds: 80000 / watts,
  }));
  const r = replayTraining(inputs);
  assert.equal(r.paired, 1);
  assert.ok(r.linear.pairedMape! < 1e-9);
  assert.equal(r.rows[4].median, null);
  assert.equal(r.rows[0].linear, null);
  assert.equal(
    replayTraining(inputs.map((x) => ({ ...x, date: "2026-10-01" }))).paired,
    0,
  );
  assert.throws(() => replayTraining([{ ...inputs[0], date: "2026-02-30" }]));
});

import { dialogEdit, fuelHistory, humidDensity, intake } from "./race-dialog";
test("intake follows leg time, keeps missing separate from zero and omits transitions", () => {
  const p = compareCourse(race(), { t1: 20 });
  const fuel = intake(p, { bikeFuel: "90", runFuel: "0" }, 60);
  assert.equal(fuel.length, 2);
  assert.equal(fuel[0].above, true);
  assert.equal(fuel[1].grams, 0);
  assert.equal(
    fuel[0].kcal,
    ((p.rows.find((r) => r.sport === "bike")!.seconds * 90) / 3600) * 4,
  );
  assert.equal(intake(p, {}, null)[0].grams, null);
  assert.throws(() => intake(p, { runFuel: "-1" }, null));
  const record = {
    date: new Date(now),
    actualSport: "run",
    actualDurationMin: 120,
    actualDetails: JSON.stringify({
      schemaVersion: 1,
      fueling: { schemaVersion: 1, carbsG: 80, giSymptoms: "mild" },
    }),
  };
  assert.deepEqual(
    fuelHistory([
      record,
      { ...record, actualSport: null },
      { ...record, actualDurationMin: null },
    ]),
    [
      {
        date: at.slice(0, 10),
        sport: "run",
        rate: 40,
        minutes: 120,
        gi: "mild",
      },
    ],
  );
});
test("local edits reject unsupported units, conflicting edits and unrelated legs", () => {
  const sports: ScenarioSport[] = ["swim", "bike", "run"];
  assert.deepEqual(dialogEdit("What if I ride at 235 watts?", sports).patch, {
    power: "235",
  });
  assert.deepEqual(dialogEdit("Tires 70/75 psi", sports).patch, {
    front: "70",
    rear: "75",
    crr: "",
  });
  assert.deepEqual(dialogEdit("Zapatillas A", sports, true).patch, {
    shoes: "A",
    pairs: "",
    watts: "",
    pace: "",
  });
  assert.equal(dialogEdit("Run 50 g/h", sports).patch.runFuel, "50");
  assert.throws(() => dialogEdit("Bike 200 W and run 90 g/h", sports));
  assert.throws(() => dialogEdit("Bike 235 W", ["run"]));
  assert.throws(() => dialogEdit("Bike 235 km/h", sports));
});
test("humidity changes density only with complete pressure and temperature; measured Crr affects the bike", () => {
  assert.ok(Math.abs(humidDensity(15, 0, 1013.25) - 1.225) < 0.001);
  assert.ok(humidDensity(25, 90, 1010) < humidDensity(25, 10, 1010));
  assert.throws(() => humidDensity(25, 75, NaN));
  assert.throws(() => humidDensity(25, 110, 1013));
  assert.ok(
    compareCourse(race(), { t1: 30, crr: 0.008 }).seconds >
      compareCourse(race(), { t1: 30, crr: 0.003 }).seconds,
  );
});

test("replay prioritizes the most recent exact match on an earlier day", () => {
  const rows = [320, 317, 319, 310].map((seconds, i) => ({
    watts: 250,
    meters: 1000,
    seconds,
    date: "2026-10-0" + (i + 1),
  }));
  const r = replayTraining(rows);
  assert.deepEqual(
    r.rows.map((x) => x.linear),
    [null, 3, -2, 9],
  );
  assert.equal(r.paired, 1);
});
