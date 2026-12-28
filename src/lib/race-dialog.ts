import { CARBS_KCAL_PER_G } from "./forecast-constants";
import { actualFuelingRates, readActualFueling } from "./actual-fueling";
import type { Comparison } from "./race-comparison";
import type { ScenarioSport } from "./race-scenario";
import { vaporPressureKPa } from "./race-thermal";

type Fields = Record<string, string>;
// Only explicit settings edit the local comparison. Reject partial matches and
// multi-intent prompts rather than silently dropping a constraint.
export function dialogEdit(
  message: string,
  sports: ScenarioSport[],
  es = false,
) {
  const say = (a: string, b: string) => (es ? b : a);
  const text = message
    .trim()
    .replace(/\?$/, "")
    .replace(
      /^(?:what if (?:i )?|try |set |change |use |prueba |cambia |usa |y si )/i,
      "",
    )
    .trim();
  function edit(patch: Fields, answer: string, sport?: ScenarioSport) {
    if (sport && !sports.includes(sport))
      throw Error(
        say("This event has no such leg.", "Este evento no incluye ese tramo."),
      );
    return { patch, answer };
  }
  const rules: [RegExp, string, number, number, ScenarioSport?][] = [
    [
      /^(?:bike(?: power)?|bici|ride)\s+(?:(?:to|at|a) )?(\d+)\s*(?:w|watts?|vatios)$/i,
      "power",
      1,
      2500,
      "bike",
    ],
    [/^(?:cda)\s+(?:to )?(\d*\.?\d+)(?: m²)?$/i, "cda", 0.05, 2, "bike"],
    [
      /^(?:measured |medido )?crr\s+(?:to )?(\d*\.?\d+)$/i,
      "crr",
      0.0001,
      0.1,
      "bike",
    ],
    [/^(?:wbgt)\s+(?:to )?(-?\d+(?:\.\d+)?)\s*°?c$/i, "heat", -10, 50],
    [/^(?:t1)\s+(\d+)\s*s$/i, "t1", 0, 86400, "swim"],
    [/^(?:brick|fatiga)\s+(\d+(?:\.\d+)?)\s*%$/i, "brick", 0, 100, "run"],
    [
      /^(?:bike|bici)\s+(?:fuel |carbs )?(\d+(?:\.\d+)?)\s*g\/h$/i,
      "bikeFuel",
      0,
      180,
      "bike",
    ],
    [
      /^(?:run|carrera)\s+(?:fuel |carbs )?(\d+(?:\.\d+)?)\s*g\/h$/i,
      "runFuel",
      0,
      180,
      "run",
    ],
    [
      /^(?:run pace|ritmo)\s+(\d+(?:\.\d+)?)\s*s\/km$/i,
      "pace",
      60,
      3600,
      "run",
    ],
    [
      /^(?:experience|experiencia)\s+(\d+)\s*(?:similar races|races|carreras)$/i,
      "experience",
      0,
      10000,
    ],
  ];
  for (const [regex, key, min, max, sport] of rules) {
    const m = text.match(regex);
    if (!m) continue;
    if (+m[1] < min || +m[1] > max)
      throw Error(say("Outside comparison limits.", "Fuera de los límites."));
    if ((key === "brick" || key === "t1") && sports.length !== 3)
      throw Error(say("Triathlon only.", "Solo triatlón."));
    if (key === "heat" && !sports.some((s) => s !== "swim"))
      throw Error("WBGT");
    const answer =
      key === "experience"
        ? say(
            "Race count is context only. Use observed transition times or brick losses.",
            "El número solo aporta contexto. Usa tiempos o pérdidas observados.",
          )
        : key.endsWith("Fuel")
          ? say(
              "Intake scenario only. Compare with a session you tolerated.",
              "Solo ingesta. Compara con una sesión tolerada.",
            )
          : say(
              "Updated the comparison inputs. Select Compare to recalculate.",
              "Ajusté los datos. Pulsa Comparar para recalcular.",
            );
    return edit({ [key]: m[1] }, answer, sport);
  }
  const tire = text.match(
    /^(?:tires?|tyres?|pressure|presión|tire pressure)\s+(?:to )?(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*psi$/i,
  );
  if (tire && [+tire[1], +tire[2]].every((n) => n > 0 && n <= 500))
    return edit(
      { front: tire[1], rear: tire[2], crr: "" },
      say(
        "Recorded front/rear PSI. Cleared the Crr override. Use a measured Crr for this setup to model rolling resistance. No pressure recommendation.",
        "Anoté los PSI y quité el ajuste de Crr. Usa el Crr medido para este montaje. Sin recomendación de presión.",
      ),
      "bike",
    );
  const shoes = text.match(
    /^(?:shoes?|zapatillas)\s+([\p{L}\p{N} .'-]{1,60})$/iu,
  );
  if (shoes)
    return edit(
      { shoes: shoes[1], pace: "", pairs: "", watts: "" },
      say(
        "Shoe noted. Cleared pace and power pairs. Enter a tested pace at equal effort to compare.",
        "Anoté el calzado y quité el ritmo y los pares de potencia. Usa un ritmo medido al mismo esfuerzo.",
      ),
      "run",
    );
  if (/^(?:why|how|help|por qué|ayuda)\b/i.test(text))
    return edit(
      {},
      say(
        "Bike power, measured Crr and CdA affect speed. Use paired runs for shoes. Fuel, PSI and experience alone never award time.",
        "Potencia, Crr y CdA afectan la velocidad. Compara el calzado a igual esfuerzo. Ingesta, PSI y experiencia no cambian el tiempo por sí solos.",
      ),
    );
  throw Error(
    say(
      "Try one setting with units from the examples.",
      "Prueba un solo ajuste con las unidades del ejemplo.",
    ),
  );
}

export function intake(
  plan: Comparison,
  values: Fields,
  practiced: number | null,
) {
  return (["bike", "run"] as const).flatMap((sport) => {
    const seconds = plan.rows
      .filter((r) => r.sport === sport)
      .reduce((s, r) => s + r.seconds, 0);
    if (!seconds) return [];
    const field = values[sport + "Fuel"];
    const rate = field?.trim() ? Number(field) : practiced;
    if (rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 180))
      throw Error("g/h");
    const grams = rate === null ? null : (rate * seconds) / 3600;
    return [
      {
        sport,
        rate,
        grams,
        kcal: grams === null ? null : grams * CARBS_KCAL_PER_G.value,
        above: rate !== null && practiced !== null && rate > practiced,
      },
    ];
  });
}
export function fuelHistory(
  rows: {
    date: Date;
    actualSport: string | null;
    actualDetails: string | null;
    actualDurationMin: number | null;
  }[],
) {
  return rows.flatMap((r) => {
    const actual = readActualFueling(r.actualDetails);
    const rates = actualFuelingRates(actual, r.actualDurationMin);
    if (
      !actual ||
      rates.carbsGPerHour === null ||
      !["bike", "run"].includes(r.actualSport ?? "")
    )
      return [];
    return [
      {
        sport: r.actualSport,
        date: r.date.toISOString().slice(0, 10),
        minutes: rates.durationMin,
        rate: rates.carbsGPerHour,
        gi: actual.giSymptoms,
      },
    ];
  });
}
// Partial pressures in Pa, ideal gas mixture. Never substitute sea-level
// pressure for measured surface pressure. No physiological heat effect here.
export function humidDensity(tempC: number, rh: number, hpa: number) {
  const sat = vaporPressureKPa(tempC);
  if (
    sat === null ||
    !Number.isFinite(rh) ||
    rh < 0 ||
    rh > 100 ||
    !Number.isFinite(hpa) ||
    hpa < 300 ||
    hpa > 1100
  )
    throw Error("°C / RH / hPa");
  const vapor = (sat * 1000 * rh) / 100;
  return ((100 * hpa - vapor) / 287.05 + vapor / 461.5) / (tempC + 273.15);
}
