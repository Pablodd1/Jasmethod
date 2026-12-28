"use client";
import { RaceDialog } from "./race-dialog";
import { intake, humidDensity } from "../lib/race-dialog";
import React, { useState } from "react";
import { RaceLiveProgress } from "./race-live-progress";
import {
  checkpoint,
  compareCourse,
  comparisonCsv,
  observedSplit,
  paceAtPower,
  medianPaceAtPower,
  type Comparison,
  type ComparisonOptions,
} from "../lib/race-comparison";
import type { RaceScenarioResult, ScenarioSport } from "../lib/race-scenario";
import type { Draft } from "../lib/race-scenario-draft";

const clock = (seconds: number) => {
  const n = Math.round(Math.abs(seconds));
  return (
    (seconds < 0 ? "−" : "") +
    Math.floor(n / 60) +
    ":" +
    String(n % 60).padStart(2, "0")
  );
};
const control =
  "block w-full min-h-11 rounded-lg border border-slate-400 bg-white p-2 text-slate-900 focus-visible:ring-2";
const btn =
  "min-h-11 rounded-lg bg-ocean-900 px-4 text-white focus-visible:ring-2";

export function RaceComparison({
  result,
  draft,
  es,
  imperial,
}: {
  result: RaceScenarioResult;
  draft: Draft;
  es: boolean;
  imperial: boolean;
}) {
  const [expanded, expand] = useState(false);
  const [ranking, rank] = useState<
    { power: number; slowdown: number; total: number }[]
  >([]);
  const [v, set] = useState<Record<string, string>>({});
  const [plan, show] = useState<Comparison | null>(null);
  const [error, report] = useState("");
  const [leg, select] = useState<ScenarioSport>(result.legs[0].sport);
  const [at, move] = useState(""),
    [time, tick] = useState("");
  const say = (en: string, sp: string) => (es ? sp : en);
  const name = (s: ScenarioSport) =>
    s === "bike"
      ? say("Bike", "Bici")
      : s === "swim"
        ? say("Swim", "Natación")
        : say("Run", "Carrera");
  const input = result.inputSnapshot;
  const has = (s: ScenarioSport) => input.legs.some((l) => l.sport === s);
  const tri = input.eventType === "triathlon";
  const unit = imperial ? "mph" : "km/h",
    scale = imperial ? 3600 / 1609.344 : 3.6;
  const pace = (s: ScenarioSport, speed: number) =>
    s === "bike"
      ? (speed * scale).toFixed(1) + " " + unit
      : clock((s === "swim" ? 100 : imperial ? 1609.344 : 1000) / speed) +
        (s === "swim" ? "/100 m" : imperial ? "/mi" : "/km");
  function update(k: string, value: string) {
    patch({
      [k]: value,
      ...(k === "front" || k === "rear"
        ? { crr: "" }
        : k === "shoes"
          ? { pace: "", pairs: "", watts: "" }
          : {}),
    });
  }
  function patch(changes: Record<string, string>) {
    set({ ...v, ...changes });
    show(null);
    report("");
  }
  function field(k: string, label: string) {
    return (
      <label className="block text-sm">
        {label}
        <input
          className={control}
          type="text"
          inputMode="decimal"
          value={v[k] ?? ""}
          onChange={(e) => update(k, e.target.value)}
        />
      </label>
    );
  }
  function compute() {
    show(null);
    report("");
    try {
      const n = (k: string) => (v[k]?.trim() ? Number(v[k]) : undefined);
      for (const key of ["front", "rear", "experience"])
        if (
          n(key) !== undefined &&
          (!Number.isFinite(n(key)) ||
            n(key)! < 0 ||
            (key === "experience" ? !Number.isInteger(n(key)) : n(key) === 0))
        )
          throw Error(key);
      const options: ComparisonOptions = {
        t1: n("t1"),
        bikeW: n("power"),
        cda: n("cda"),
        crr: n("crr"),
        runPace: n("pace"),
        brickPct: n("brick"),
        wbgt: n("heat"),
      };
      if ([n("temp"), n("rh"), n("pressure")].some((x) => x !== undefined))
        options.density = humidDensity(n("temp")!, n("rh")!, n("pressure")!);
      if (
        n("pace") !== undefined &&
        (v.pairs?.trim() || n("watts") !== undefined)
      )
        throw Error(
          say(
            "Choose either tested pace or power pairs.",
            "Elige ritmo o pares de potencia.",
          ),
        );
      if (n("along") !== undefined || n("cross") !== undefined)
        options.current = {
          along: n("along") ?? NaN,
          cross: n("cross") ?? NaN,
        };
      if (n("speed") !== undefined) options.desiredMps = n("speed")! / scale;
      if (v.route) {
        if (!draft.weather)
          throw Error(
            say(
              "Apply the event-time forecast first.",
              "Aplica el pronóstico primero.",
            ),
          );
        options.weather = draft.weather;
        options.courses = Object.fromEntries(
          draft.legs
            .filter((l) => l.courseMode === "gpx" && l.course)
            .map((l) => [l.sport, l.course]),
        );
      }
      if (v.pairs?.trim() || n("watts") !== undefined) {
        const samples = (v.pairs ?? "")
          .trim()
          .split(/\r?\n/)
          .map((x) => {
            const [w, p, ...extra] = x.split(",");
            if (extra.length) throw Error("W, s/km");
            return { watts: Number(w), secKm: Number(p) };
          });
        options.runPace = (v.median ? medianPaceAtPower : paceAtPower)(
          samples,
          n("watts") ?? NaN,
        );
      }
      const current = compareCourse(result, options);
      intake(current, v, null);
      const alternatives =
        v.strategies?.trim().split(/\r?\n/).filter(Boolean) ?? [];
      if (alternatives.length > 5)
        throw Error(say("Up to five strategies", "Máximo cinco estrategias"));
      rank(
        alternatives
          .map((row) => {
            const pair = row.split(",");
            if (pair.length !== 2 || pair.some((x) => !x.trim()))
              throw Error("W, %");
            const [power, slowdown] = pair.map(Number);
            const total = compareCourse(result, {
              ...options,
              bikeW: power,
              brickPct: slowdown,
            }).seconds;
            return { power, slowdown, total };
          })
          .sort((a, b) => a.total - b.total),
      );
      show(current);
    } catch (e) {
      report(
        say("Check inputs", "Revisa las entradas") +
          " · " +
          (e instanceof Error ? e.message : "—"),
      );
    }
  }
  if (
    result.durationSeconds === null ||
    new Set(input.legs.map((l) => l.sport)).size !== input.legs.length
  )
    return null;
  const rows = plan?.rows ?? [];
  let status = "";
  if (plan && at && time) {
    try {
      const pos = checkpoint(plan, leg, Number(at), Number(time));
      status =
        say(
          "Finish if remaining splits hold",
          "Final si mantienes los parciales",
        ) +
        " " +
        clock(pos.finish) +
        " · Δ " +
        clock(pos.delta);
      if (Number(at) > 0 && Number(time) > 0 && !tri)
        status +=
          " · " +
          say("Recorded", "Registrado") +
          " " +
          pace(leg, observedSplit(Number(at), Number(time)).speed);
    } catch {
      status = say(
        "Check elapsed seconds and leg distance.",
        "Revisa segundos y distancia.",
      );
    }
  }
  return (
    <details
      onToggle={(event) => expand(event.currentTarget.open)}
      className="rounded-2xl border border-ocean-200 bg-white p-5 text-slate-900"
    >
      <summary className="cursor-pointer font-semibold">
        {say(
          "Training & race • compare conditions",
          "Entrenamiento y carrera • comparar condiciones",
        )}
      </summary>
      <div className="mt-4 space-y-4 text-sm">
        <p>
          {say(
            "Experimental comparison only. Save keeps the original scenario. Blank fields leave the original plan unchanged. Times in minutes:seconds.",
            "Comparación experimental. Guardar conserva el escenario original. Campos vacíos mantienen el plan. Tiempos en minutos:segundos.",
          )}
        </p>
        <RaceDialog
          sports={input.legs.map((l) => l.sport)}
          es={es}
          apply={patch}
          compare={compute}
          delta={plan?.delta}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field(
            "experience",
            say("Similar races completed", "Carreras similares completadas"),
          )}
          {has("bike") && (
            <>
              {field("front", say("Front PSI • note", "PSI delantero • nota"))}
              {field("rear", say("Rear PSI • note", "PSI trasero • nota"))}
              {field(
                "crr",
                say(
                  "Measured rolling coefficient (Crr)",
                  "Coeficiente medido (Crr)",
                ),
              )}
              {field(
                "bikeFuel",
                say("Bike carbs g/h", "Carbohidratos bici g/h"),
              )}
              {field("temp", say("Air temperature °C", "Temperatura °C"))}
              {field("rh", say("Relative humidity %", "Humedad relativa %"))}
              {field(
                "pressure",
                say("Surface pressure hPa", "Presión en superficie hPa"),
              )}
            </>
          )}
          {has("run") && (
            <>
              <label>
                {say("Shoes • note", "Calzado • nota")}
                <input
                  className={control}
                  value={v.shoes ?? ""}
                  maxLength={60}
                  onChange={(e) => update("shoes", e.target.value)}
                />
              </label>
              {field(
                "pace",
                say("Tested flat pace s/km", "Ritmo medido en llano s/km"),
              )}
              {field(
                "runFuel",
                say("Run carbs g/h", "Carbohidratos carrera g/h"),
              )}
            </>
          )}
        </div>
        <p>
          {say(
            "Notes and experience do not change time. Use measured values for this setup. Temperature, humidity and surface pressure together replace bike air density for the whole ride. Heat uses the separate WBGT field.",
            "Notas y experiencia no cambian el tiempo. Usa valores medidos. Temperatura, humedad y presión juntas sustituyen la densidad del aire durante toda la bici. El calor usa el campo WBGT.",
          )}
        </p>
        {(has("bike") || has("run")) && (
          <>
            <label className="block">
              <input
                type="checkbox"
                checked={!!v.route}
                onChange={(e) => update("route", e.target.checked ? "1" : "")}
              />{" "}
              {say(
                "Use applied venue forecast and GPX directions",
                "Usar pronóstico aplicado y direcciones GPX",
              )}
            </label>
            <p>
              {say(
                "Requires a continuous GPX for each land leg. Venue wind replaces manual wind on the bike. Running wind is context only. No local shelter or yaw model.",
                "Requiere GPX continuo por tramo terrestre. El viento sustituye al manual en bici. En carrera es informativo. Sin protección local ni ángulo de guiñada.",
              )}
            </p>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {tri &&
            input.transitionSeconds > 0 &&
            field("t1", "T1 (s) · T1 + T2 = " + input.transitionSeconds + " s")}
          {has("swim") && (
            <>
              {field(
                "along",
                say(
                  "Current along course (+ assists), m/s",
                  "Corriente a favor (+), m/s",
                ),
              )}
              {field(
                "cross",
                say("Cross current, m/s", "Corriente transversal, m/s"),
              )}
            </>
          )}
          {has("bike") && (
            <>
              {field(
                "power",
                say("Alternative bike W", "Potencia alternativa W"),
              )}
              {field(
                "speed",
                say("Desired speed", "Velocidad deseada") + " (" + unit + ")",
              )}
              {field("cda", say("Tested CdA (m²)", "CdA medido (m²)"))}
            </>
          )}
          {tri &&
            field(
              "brick",
              say(
                "Observed off-bike run slowdown (%)",
                "Pérdida observada tras la bici (%)",
              ),
            )}
          {(has("bike") || has("run")) &&
            field(
              "heat",
              say(
                "Measured WBGT °C • generic heat curve",
                "WBGT medido °C • curva genérica",
              ),
            )}
        </div>
        <p>
          {say(
            "Use unadjusted targets to avoid double counting. Enter both current components for a straight swim. Bike fatigue is only applied through your entered run slowdown.",
            "Usa objetivos sin ajustar. Introduce ambas corrientes para natación recta. Solo se aplica la pérdida que indiques tras la bici.",
          )}
        </p>
        {has("run") && (
          <details>
            <summary className="cursor-pointer">
              {say(
                "Test running power against training pairs",
                "Probar potencia con datos de entrenamiento",
              )}
            </summary>
            <label>
              {say(
                "Comparable flat efforts on one device. One pair per line, watts,seconds/km",
                "Esfuerzos comparables en llano con el mismo dispositivo. Una línea por par, vatios,segundos/km",
              )}
              <textarea
                className={control}
                value={v.pairs ?? ""}
                maxLength={4000}
                onChange={(e) => update("pairs", e.target.value)}
              />
            </label>
            {field(
              "watts",
              say(
                "Test W within observed range • replaces flat pace",
                "W dentro del rango • sustituye ritmo llano",
              ),
            )}
            <label>
              <input
                type="checkbox"
                checked={!!v.median}
                onChange={(e) => update("median", e.target.checked ? "1" : "")}
              />{" "}
              {say(
                "Median power/speed ratio (3+ efforts) instead of interpolation",
                "Mediana potencia/velocidad (3+ esfuerzos) en vez de interpolar",
              )}
            </label>
          </details>
        )}
        {tri && (
          <label className="block">
            {say(
              "Rank up to five brick strategies by total time. Enter bike watts before heat adjustment,observed run slowdown % per line.",
              "Compara hasta cinco estrategias por tiempo total. Una por línea, vatios antes del ajuste por calor,pérdida observada en carrera %.",
            )}
            <textarea
              className={control}
              value={v.strategies ?? ""}
              maxLength={160}
              onChange={(e) => update("strategies", e.target.value)}
            />
          </label>
        )}
        <button type="button" className={btn} onClick={compute}>
          {say("Compare", "Comparar")}
        </button>
        {error && <p role="alert">{error}</p>}
        {plan && (
          <>
            <p
              role="status"
              className="rounded-xl bg-ocean-50 p-4 font-semibold"
            >
              {clock(result.durationSeconds)} → {clock(plan.seconds)} · Δ{" "}
              {clock(plan.delta)}{" "}
              {has("bike") && " · " + Math.round(plan.workKj) + " kJ"}
            </p>
            {intake(
              plan,
              v,
              result.carbohydrateGrams === null
                ? null
                : input.practicedCarbsGph,
            ).map((f) => (
              <p key={f.sport}>
                {name(f.sport)} ·{" "}
                {f.rate === null
                  ? say("Intake unknown", "Ingesta desconocida")
                  : f.rate +
                    " g/h · " +
                    f.grams?.toFixed(1) +
                    " g · " +
                    f.kcal?.toFixed(0) +
                    " kcal"}{" "}
                {f.above &&
                  say(
                    "Above the practiced reference",
                    "Supera la referencia practicada",
                  )}
              </p>
            ))}
            {(has("run") || has("bike")) && (
              <p>
                {say(
                  "Carbohydrate intake only. Bike kJ show mechanical work. No calorie deficit or time penalty inferred.",
                  "Solo ingesta de carbohidratos. Los kJ indican trabajo mecánico. Sin inferir déficit ni penalización.",
                )}
              </p>
            )}
            {ranking.length > 0 && (
              <div>
                <h4>
                  {say(
                    "Scenarios by elapsed time • sustainability unknown",
                    "Escenarios por tiempo • sostenibilidad desconocida",
                  )}
                </h4>
                <ol className="list-decimal pl-5">
                  {ranking.map((item, i) => (
                    <li key={i}>
                      {item.power} W · +{item.slowdown}% · {clock(item.total)}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {input.legs.map((l) => {
              const parts = rows.filter((r) => r.sport === l.sport);
              const duration = parts.reduce((s, r) => s + r.seconds, 0);
              return (
                <p key={l.id}>
                  {name(l.sport)} · {clock(duration)} ·{" "}
                  {pace(l.sport, l.distanceM / duration)}{" "}
                  {l.sport === "bike" &&
                    " · " + Math.round((plan.workKj * 1000) / duration) + " W"}
                </p>
              );
            })}
            {v.route && (
              <p>
                {say(
                  "Venue samples from MET Norway, matched by elapsed time. Positive wind is headwind.",
                  "Datos de MET Norway por tiempo transcurrido. Viento positivo en contra.",
                )}
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <caption>
                  {say(
                    "First 20 sections • full detail in CSV",
                    "Primeras 20 secciones • detalle en CSV",
                  )}
                </caption>
                <thead>
                  <tr>
                    {[
                      "m",
                      say("Split", "Parcial"),
                      say("Pace / speed", "Ritmo"),
                      "W",
                      say("W needed", "W necesarios"),
                      "± m/s",
                      "°C",
                    ].map((h) => (
                      <th className="p-2" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 20).map((r, i) => (
                    <tr key={i} className="border-t">
                      {[
                        name(r.sport) + " " + r.endM.toFixed(0),
                        clock(r.seconds),
                        pace(r.sport, r.speed),
                        r.watts?.toFixed(),
                        r.requiredW?.toFixed(),
                        r.wind?.toFixed(1),
                        r.temperature?.toFixed(1),
                      ].map((x, j) => (
                        <td className="p-2" key={j}>
                          {x ?? "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              className={btn}
              onClick={() => {
                const a = document.createElement("a");
                const url = URL.createObjectURL(
                  new Blob([comparisonCsv(plan)], { type: "text/csv" }),
                );
                a.href = url;
                a.download = "jmm-course.csv";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              {say("Download CSV", "Descargar CSV")}
            </button>
            <h4 className="font-semibold">
              {say(
                "Manual checkpoint • no sensor feed",
                "Control manual • sin sensores",
              )}
            </h4>
            <div className="grid gap-2 sm:grid-cols-3">
              <label>
                {say("Leg", "Tramo")}
                <select
                  className={control}
                  value={leg}
                  onChange={(e) => {
                    select(e.target.value as ScenarioSport);
                    move("");
                    tick("");
                  }}
                >
                  {input.legs.map((l) => (
                    <option value={l.sport} key={l.id}>
                      {name(l.sport)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {say("Meters in leg", "Metros del tramo")}
                <input
                  type="number"
                  className={control}
                  value={at}
                  onChange={(e) => move(e.target.value)}
                />
              </label>
              <label>
                {say("Total elapsed (s)", "Total transcurrido (s)")}
                <input
                  type="number"
                  className={control}
                  value={time}
                  onChange={(e) => tick(e.target.value)}
                />
              </label>
            </div>
            <p role="status">{status}</p>
            {expanded && !tri && leg !== "swim" && (
              <RaceLiveProgress
                plan={plan}
                sport={leg}
                es={es}
                imperial={imperial}
              />
            )}
          </>
        )}
      </div>
    </details>
  );
}
