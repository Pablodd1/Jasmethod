"use client";
import React, { useState } from "react";
import { dialogEdit } from "../lib/race-dialog";
import type { ScenarioSport } from "../lib/race-scenario";
export function RaceDialog({
  sports,
  es,
  apply,
  compare,
  delta,
}: {
  compare: () => void;
  delta?: number;
  sports: ScenarioSport[];
  es: boolean;
  apply: (patch: Record<string, string>) => void;
}) {
  const [messages, show] = useState<{ q: string; a: string }[]>([]);
  const [query, set] = useState("");
  const t = (en: string, sp: string) => (es ? sp : en);
  const examples = [
    ...(sports.includes("bike")
      ? [
          t("Bike 235 W", "Bici 235 W"),
          t("Tires 70/75 psi", "Presión 70/75 psi"),
          "Crr 0.004",
          t("Bike 90 g/h", "Bici 90 g/h"),
        ]
      : []),
    ...(sports.includes("run")
      ? [
          t("Shoes A", "Zapatillas A"),
          t("Run pace 250 s/km", "Ritmo 250 s/km"),
          t("Run 50 g/h", "Carrera 50 g/h"),
        ]
      : []),
    ...(sports.length === 3 ? ["Brick 4%", "T1 100 s"] : []),
    t("Experience 3 races", "Experiencia 3 carreras"),
    t("Recalculate", "Recalcular"),
    t("What changed?", "¿Qué cambió?"),
    t("Help", "Ayuda"),
  ];
  function send() {
    const q = query.trim().replace(/^¿/, "");
    if (!q) return;
    let a: string;
    try {
      if (/^(compare|recalculate|comparar|recalcular)$/i.test(q)) {
        compare();
        a = t(
          "See the comparison or missing inputs below.",
          "Consulta el resultado o los datos pendientes abajo.",
        );
      } else if (
        /^(what changed|difference|qué cambió|diferencia)\??$/i.test(q)
      ) {
        a =
          delta === undefined
            ? t("Compare first.", "Primero compara.")
            : t(
                "Change vs original in seconds (+ slower) ",
                "Cambio en segundos (+ más lento) ",
              ) + delta.toFixed(1);
      } else {
        const answer = dialogEdit(q, sports, es);
        a = answer.answer;
        if (Object.keys(answer.patch).length) apply(answer.patch);
      }
    } catch (e) {
      a = e instanceof Error ? e.message : "—";
    }
    show([...messages.slice(-7), { q, a }]);
    set("");
  }
  return (
    <section className="rounded-xl bg-ocean-50 p-4 space-y-3">
      <h3 className="font-semibold">
        {t("Race coach • local commands", "Entrenador • comandos locales")}
      </h3>
      <p>
        {t(
          "Try one change at a time. Examples are editable, not recommendations. Only this comparison changes.",
          "Prueba un cambio por mensaje. Los ejemplos son editables y solo cambian esta comparación.",
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {examples.map((x) => (
          <button
            key={x}
            type="button"
            className="rounded-lg bg-white border px-2 min-h-11"
            onClick={() => set(x)}
          >
            {x}
          </button>
        ))}
      </div>
      <div role="log" className="space-y-2 break-words">
        {messages.map((m, i) => (
          <p key={i}>
            <strong>{m.q}</strong>
            <br />
            {m.a}
          </p>
        ))}
      </div>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          value={query}
          maxLength={120}
          onChange={(e) => set(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border p-2 min-h-11"
          aria-label={t("Race coach message", "Mensaje al entrenador")}
        />
        <button
          className="rounded-lg bg-ocean-900 text-white px-3 min-h-11"
          type="submit"
        >
          {t("Send", "Enviar")}
        </button>
      </form>
    </section>
  );
}

type Evidence = {
  date: string;
  kind?: string;
  seconds?: number | null;
  meters?: number | null;
  sport?: string;
  rate?: number;
  minutes?: number;
  gi?: string | null;
};
export function RaceEvidence({ es }: { es: boolean }) {
  const [end, set] = useState(""),
    [busy, wait] = useState(false);
  const [rows, show] = useState<Evidence[] | null>(null),
    [error, report] = useState("");
  const t = (en: string, sp: string) => (es ? sp : en);
  async function load(source: "fuel" | "nolio") {
    wait(true);
    show(null);
    report("");
    try {
      const response = await fetch(
        "/api/race-scenarios/evidence?source=" +
          source +
          (source === "nolio" ? "&end=" + encodeURIComponent(end) : ""),
        { cache: "no-store" },
      );
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.rows))
        throw Error(
          typeof data.error === "string"
            ? data.error
            : t("Unavailable", "No disponible"),
        );
      show(data.rows);
    } catch (e) {
      report(e instanceof Error ? e.message : "—");
    } finally {
      wait(false);
    }
  }
  const btn =
    "min-h-11 rounded-lg bg-ocean-900 px-3 text-white disabled:opacity-50";
  return (
    <details className="rounded-xl border bg-white p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        {t(
          "Training evidence • fueling and Garmin via Nolio",
          "Datos de entrenamiento • nutrición y Garmin vía Nolio",
        )}
      </summary>
      <p className="my-3">
        {t(
          "Review your own reported intake and gut symptoms before choosing a rate. Nolio reads an inclusive seven-day window of unrestricted Garmin totals. Training and races are separate. No automatic matching or edits.",
          "Revisa ingesta y síntomas digestivos antes de elegir una tasa. Nolio consulta siete días de totales Garmin sin restricciones. Entrenamientos y carreras separados, sin cambios automáticos.",
        )}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <button
          className={btn}
          disabled={busy}
          type="button"
          onClick={() => load("fuel")}
        >
          {t("My JMM intake • 90 days", "Mi ingesta JMM • 90 días")}
        </button>
        <label>
          {t("Nolio week ending", "Semana hasta")}
          <input
            className="block rounded border p-2 min-h-11"
            type="date"
            value={end}
            disabled={busy}
            onChange={(e) => {
              set(e.target.value);
              show(null);
              report("");
            }}
          />
        </label>
        <button
          className={btn}
          disabled={busy || !end}
          type="button"
          onClick={() => load("nolio")}
        >
          {t("Read Garmin totals", "Consultar totales Garmin")}
        </button>
      </div>
      <p role="status">
        {busy
          ? t("Checking…", "Consultando…")
          : error ||
            (rows?.length === 0
              ? t(
                  "No eligible records. This does not establish rest.",
                  "Sin registros aptos. No confirma descanso.",
                )
              : "")}
      </p>
      <ul className="max-h-60 overflow-auto">
        {rows?.map((r, i) => (
          <li className="py-2 border-b" key={i}>
            {r.date} ·{" "}
            {r.kind
              ? "Garmin · " +
                r.kind +
                " · " +
                (r.seconds ?? "—") +
                " s · " +
                (r.meters ?? "—") +
                " m"
              : r.sport +
                " · " +
                r.minutes +
                " min · " +
                r.rate?.toFixed(1) +
                " g/h · GI " +
                (r.gi ?? "—")}
          </li>
        ))}
      </ul>
    </details>
  );
}
