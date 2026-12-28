"use client";
import React, { useEffect, useState } from "react";
import { checkpoint, type Comparison } from "../lib/race-comparison";
import type { ScenarioSport } from "../lib/race-scenario";
import { distance } from "@turf/distance";

type Fix = { lon: number; lat: number; accuracy: number; ms: number };
export function advance(previous: Fix, next: Fix) {
  const seconds = (next.ms - previous.ms) / 1000;
  if (!(seconds > 0 && seconds <= 30)) return null;
  const meters = distance([previous.lon, previous.lat], [next.lon, next.lat], {
    units: "meters",
  });
  if (!Number.isFinite(meters) || meters > seconds * 40) return null;
  return meters < Math.max(3, previous.accuracy, next.accuracy) ? 0 : meters;
}
export function RaceLiveProgress({
  plan,
  sport,
  es,
  imperial,
}: {
  plan: Comparison;
  sport: ScenarioSport;
  es: boolean;
  imperial: boolean;
}) {
  const [on, enable] = useState(false);
  const [reading, display] = useState("");
  const say = (en: string, sp: string) => (es ? sp : en);
  const preferences = React.useRef({ es, imperial });
  useEffect(() => {
    preferences.current = { es, imperial };
  }, [es, imperial]);
  useEffect(() => {
    if (!on) return;
    let active = true,
      previous: Fix | undefined,
      total = 0;
    let start = Date.now();
    const stop = () => {
      const { es } = preferences.current;
      if (active) {
        display(
          es
            ? "GPS interrumpido. Reinicia desde el principio."
            : "GPS interrupted. Restart from the beginning.",
        );
        enable(false);
      }
    };
    if (!navigator.geolocation) {
      stop();
      return;
    }
    const watch = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        const { es, imperial } = preferences.current;
        if (!active || timestamp < start) return;
        if (!(coords.accuracy > 0 && coords.accuracy <= 20)) {
          display(es ? "GPS impreciso" : "Poor GPS accuracy");
          return;
        }
        const fix = {
          lon: coords.longitude,
          lat: coords.latitude,
          accuracy: coords.accuracy,
          ms: timestamp,
        };
        if (!previous) {
          start = timestamp;
          previous = fix;
          display(es ? "GPS listo • 0 m" : "GPS ready • 0 m");
          return;
        }
        const delta = advance(previous, fix);
        if (delta === null) {
          stop();
          return;
        }
        if (delta > 0 || timestamp - previous.ms >= 15000) previous = fix;
        total += delta;
        const seconds = (timestamp - start) / 1000;
        if (total >= plan.rows[plan.rows.length - 1].endM) {
          display(
            (es ? "Distancia alcanzada • " : "Distance reached • ") +
              Math.round(seconds) +
              " s",
          );
          enable(false);
          return;
        }
        const pos = checkpoint(plan, sport, total, seconds);
        const speed =
          coords.speed != null && coords.speed >= 0
            ? (coords.speed * (imperial ? 3600 / 1609.344 : 3.6)).toFixed(1) +
              (imperial ? " mph" : " km/h")
            : "—";
        display(
          Math.round(total) +
            " m · " +
            speed +
            " · Δ " +
            Math.round(pos.delta) +
            " s · " +
            (es ? "Final " : "Finish ") +
            Math.round(pos.finish) +
            " s",
        );
      },
      stop,
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
    );
    const hide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      active = false;
      navigator.geolocation.clearWatch(watch);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [on, plan, sport]);
  return (
    <div className="space-y-2">
      <p>
        {say(
          "Outdoor training only. Start at zero. Keep this screen visible. Phone GPS stays local. Distance can drift, especially near turns. Finish assumes remaining planned splits.",
          "Solo entrenamiento al aire libre. Empieza en cero con la pantalla visible. GPS local con posible error en curvas. El final supone mantener los parciales.",
        )}
      </p>
      <button
        className="min-h-11 rounded-lg border px-4"
        type="button"
        onClick={() => {
          display(on ? "" : say("Waiting for GPS", "Esperando GPS"));
          enable(!on);
        }}
      >
        {on
          ? say("Stop GPS", "Detener GPS")
          : say("Start phone GPS", "Iniciar GPS")}
      </button>
      <p role="status">{reading}</p>
    </div>
  );
}
