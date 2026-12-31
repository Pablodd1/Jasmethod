import type { Segment } from "./interval-review";
import type { BridgeWorkout } from "./nolio-bridge";
import { isTodayTrainingResponse } from "../components/daily-training/training-read";

export type Interval = { segment?: Segment; label: string; seconds: number; phase: string };
export type FocusSession = {
  id: string;
  revision: string;
  title: string;
  summary: string;
  result?: string;
  steps: Interval[];
  canTime: boolean;
  done: boolean;
  note?: string;
};
export function clock(s: number) {
  const h = Math.floor(s / 3600);
  return (
    (h ? h + ":" : "") +
    [Math.floor(s / 60) % 60, Math.floor(s % 60)]
      .map((n) => String(n).padStart(2, "0"))
      .join(":")
  );
}
export function timed(steps: Interval[]) {
  return (
    steps.length > 0 &&
    steps.every((s) => Number.isSafeInteger(s.seconds) && s.seconds > 0)
  );
}
export function cursor(steps: Interval[], elapsed: number) {
  for (const [index, step] of steps.entries()) {
    if (elapsed < step.seconds)
      return { index, label: step.label, left: step.seconds - elapsed };
    elapsed -= step.seconds;
  }
  return null;
}
export function bridgeView(
  value: unknown,
  id: string,
  day: string,
): FocusSession[] {
  const data = value as {
    userId: string;
    day: string;
    sessions: BridgeWorkout[];
  };
  if (data?.userId !== id || data.day !== day || !Array.isArray(data.sessions))
    throw Error("Unverified day");
  return data.sessions.map((w) => {
    if (
      !w.id ||
      !w.name ||
      !w.revision ||
      typeof w.header !== "string" ||
      !Array.isArray(w.steps)
    )
      throw Error("Invalid session");
    const steps = w.steps.map((s) => {
      if (typeof s.text !== "string" || typeof s.phase !== "string")
        throw Error("Invalid step");
      return {
        segment: s.segment,
        label: s.text,
        seconds: s.timed === true ? s.seconds : 0,
        phase: s.phase,
      };
    });
    return {
      id: w.id,
      revision: w.revision,
      title: w.name,
      summary: w.header,
      result: w.actual,
      steps,
      done: !!w.actual,
      note: w.description,
      canTime: !w.actual && timed(steps),
    };
  });
}
export function nativeView(
  value: unknown,
  id: string,
  day: string,
  es: boolean,
) {
  if (
    !isTodayTrainingResponse(value) ||
    value.userId !== id ||
    value.date !== day
  )
    throw Error("Unverified day");
  const recovery = value.recovery;
  const scoped =
    recovery?.safetyStatus === "unknown" &&
    typeof recovery.reviewedSessionId === "string" &&
    value.sessions.some(
      (w: { id: string; verdict: string }) =>
        w.id === recovery.reviewedSessionId && w.verdict === "ready",
    );
  const hold =
    !!value.eventToday ||
    !["training", "easy-day"].includes(recovery?.mode) ||
    (recovery?.safetyStatus !== "clear" && !scoped);
  const sessions: FocusSession[] = value.sessions.map(
    (w: Record<string, any>) => {
      const steps: Interval[] = w.prescription.steps.map(
        (s: Record<string, any>) => {
          const ep = s.endpoint;
          const time = ep?.type === "time" ? ep.seconds : 0;
          const amount = time
            ? clock(time)
            : ep?.type === "distance"
              ? ep.meters + " m"
              : ep?.type === "reps"
                ? ep.reps + " reps"
                : ep?.type === "lap"
                  ? "LAP"
                  : "";
          return {
            label: [s.name, amount, s.target?.label, s.note]
              .filter(Boolean)
              .join(" · "),
            seconds: time,
            phase: s.phase || "",
          };
        },
      );
      const done = !!(w.completed || w.feedbackStatus || w.matchedPlanId);
      const review =
        hold ||
        (scoped && recovery.reviewedSessionId !== w.id) ||
        w.verdict !== "ready" ||
        !w.revision ||
        !!recovery?.recoveryNeedsReview;
      return {
        id: w.id,
        revision: w.revision || "",
        title: w.title,
        summary: [
          w.sport,
          w.startTime,
          w.durationMin > 0
            ? (w.durationIsEstimate ? "≈ " : "") + w.durationMin + " min"
            : "",
          w.intensity,
        ]
          .filter(Boolean)
          .join(" · "),
        done,
        result: done
          ? w.feedbackStatus === "skipped"
            ? es
              ? "Omitido"
              : "Skipped"
            : w.completed
              ? es
                ? "Completado"
                : "Completed"
              : es
                ? "Revisar registro"
                : "Review result"
          : undefined,
        steps: review && !done ? [] : steps,
        canTime: !review && !done && timed(steps),
      };
    },
  );
  const notice =
    value.eventToday?.name ||
    (recovery?.mode === "planned-rest"
      ? es
        ? "Día de descanso"
        : "Rest day"
      : hold
        ? es
          ? "Revisa el estado de hoy antes de entrenar."
          : "Review today’s status before training."
        : "");
  return { sessions, notice };
}
