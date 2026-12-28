"use client";
import React, { useState } from "react";
import { replayTraining } from "../lib/race-comparison";
export function RaceTrainingReplay({ es }: { es: boolean }) {
  const [data, set] = useState("");
  const [report, show] = useState<ReturnType<typeof replayTraining> | null>(
    null,
  );
  const [invalid, fail] = useState(false);
  const say = (en: string, sp: string) => (es ? sp : en);
  const pct = (n: number | null) => (n === null ? "—" : n.toFixed(1) + "%");
  function run() {
    try {
      const rows = data
        .trim()
        .split(/\r?\n/)
        .map((line) => {
          const fields = line.split(",").map((v) => v.trim());
          if (fields.length !== 4) throw Error();
          const [date, w, m, s] = fields;
          return {
            date,
            watts: Number(w),
            meters: Number(m),
            seconds: Number(s),
          };
        });
      show(replayTraining(rows));
      fail(false);
    } catch {
      fail(true);
      show(null);
    }
  }
  return (
    <details className="rounded-xl border bg-white p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        {say(
          "Check training accuracy with past runs",
          "Evaluar precisión con carreras anteriores",
        )}
      </summary>
      <p className="my-2">
        {say(
          "Use comparable runs from one power source. Each test uses only earlier dates and the recorded watts. This checks pace conversion. It cannot predict sustainable power. Data stays in this browser tab.",
          "Usa sesiones comparables de la misma fuente. Cada prueba usa solo fechas anteriores y vatios registrados. Evalúa la conversión del ritmo. Los datos quedan en la pestaña.",
        )}
      </p>
      <label>
        {say(
          "One line per run, up to 200. YYYY-MM-DD,average watts,meters,elapsed seconds",
          "Una línea por sesión, máximo 200. AAAA-MM-DD,vatios medios,metros,segundos transcurridos",
        )}
        <textarea
          className="block my-2 w-full rounded-lg border p-2"
          rows={5}
          maxLength={12000}
          value={data}
          onChange={(e) => {
            set(e.target.value);
            show(null);
            fail(false);
          }}
        />
      </label>
      <button
        className="min-h-11 rounded-lg bg-ocean-900 px-4 text-white"
        type="button"
        onClick={run}
      >
        {say("Replay runs", "Evaluar sesiones")}
      </button>
      {invalid && (
        <p role="alert">
          {say(
            "Check dates, columns and units.",
            "Revisa fechas, columnas y unidades.",
          )}
        </p>
      )}
      {report && (
        <div role="status">
          <p>
            {say(
              "Mean absolute percentage error • matched sessions",
              "Error porcentual absoluto medio • sesiones comunes",
            )}{" "}
            {report.paired}/{report.rows.length}
          </p>
          {(["linear", "median"] as const).map((key) => (
            <p key={key}>
              {key === "linear"
                ? say("Interpolation", "Interpolación")
                : say("Median", "Mediana")}{" "}
              · {report[key].count}/{report.rows.length} ·{" "}
              {pct(report[key].mape)} · {say("matched", "comunes")}{" "}
              {pct(report[key].pairedMape)}
            </p>
          ))}
          <p>
            {say(
              "A dash means insufficient support. Errors in seconds, interpolation then median. Positive means slower than recorded.",
              "Un guion indica datos insuficientes. Error en segundos, interpolación y mediana. Positivo indica más lento.",
            )}
          </p>
          <div className="max-h-48 overflow-auto">
            {report.rows.map((r, i) => (
              <p key={i}>
                {r.date} · {r.linear?.toFixed(0) ?? "—"} ·{" "}
                {r.median?.toFixed(0) ?? "—"}
              </p>
            ))}
          </div>
        </div>
      )}
    </details>
  );
}
