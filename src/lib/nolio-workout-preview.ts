import type { CanonicalStep } from "./canonical-session";
import type { UniversalWorkoutCard } from "./universal-workout-card";
import { ApiError } from "./access";

function pace(seconds: number) {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function target(step: CanonicalStep) {
  const { type, low, high, label } = step.target;
  if (type === "open") {
    const effort = /\bRPE (10|[1-9])\/10\b/.exec(label);
    if (effort) return { type: "rpe", rpe: Number(effort[1]) };
  }
  if (low !== undefined && high !== undefined && low > 0) {
    const unit = { power: "W", heartRate: "bpm", pace: "/km" }[type as "power" | "heartRate" | "pace"];
    if (unit) {
      const value = (n: number) => type === "pace" ? pace(n) : n;
      return { type: "raw", value: value(low), ...(high !== low && { value_max: value(high) }), unit };
    }
  }
  throw new ApiError("This workout has a target that requires manual mapping in Nolio.", 422);
}

/** A review artifact. The publisher must resolve the athlete, sport and existing remote session first. */
export function nolioWorkoutPreview(card: UniversalWorkoutCard, startTime: string | null) {
  const { session, content, breathing } = card;
  if (session.verdict !== "ready" || !session.steps.length)
    throw new ApiError("Only a ready structured session can be exported.", 409);
  if (session.sport === "brick" || session.steps.some(step => step.componentSport))
    throw new ApiError("Review each multisport leg before exporting it to Nolio.", 422);
  const workout = session.steps.map((step, index) => {
    const { endpoint } = step;
    if (endpoint.type !== "time" && endpoint.type !== "distance")
      throw new ApiError("Rep and manual-lap endpoints require manual mapping in Nolio.", 422);
    return {
      kind: "step",
      intensity: { warmup: "warmup", active: "work", recovery: "rest", cooldown: "cooldown" }[step.phase],
      ...(endpoint.type === "time" ? { duration: { value: endpoint.seconds, unit: "s" } } : { distance: { value: endpoint.meters, unit: "m" } }),
      targets: [target(step)],
      comment: [step.group, content.steps[index], step.note].filter(Boolean).join(" · "),
    };
  });
  const es = card.language === "es";
  const distanceSteps = session.steps.filter(s => s.endpoint.type === "distance");
  if (distanceSteps.length && distanceSteps.length !== session.steps.length)
    throw new ApiError("Mixed endpoints need a reviewed total distance. Partial distance cannot be used as the workout header.",422);
  const distance = distanceSteps.reduce((sum,s) => sum + (s.endpoint.type === "distance" ? s.endpoint.meters : 0),0);
  const sections = [
    [es ? "Preparación" : "Preparation", ...content.preparation],
    [es ? "Antes" : "Before", ...content.before],
    [es ? "Durante" : "During", ...content.during],
    [es ? "Después" : "After", ...content.after, breathing.instructions],
  ];
  return {
    source: { sessionId: session.id, revision: session.revision, sport: session.sport, timezone: session.timezone },
    preview: {
      dry_run: true,
      name: "#JASMM " + session.title.replace(/#JASMM\b/gi, "").trim(),
      date_start: session.dateLocal,
      ...(startTime && { time: startTime }),
      duration: { value: session.exactTimeSeconds ?? session.durationMin * 60, unit: "s" },
      ...(distance && {distance:{value:distance,unit:"m"}}),
      description: sections.map(section => section.join("\n")).join("\n\n"),
      workout,
    },
  };
}
