// Read-only interpretation. Never feed this view back to the plan or device exporters.
export type Mode = "passive" | "walk" | "jog" | "pedal" | "float" | "choice" | "unknown";
export type Segment = {
  role: "work" | "recovery";
  sport: string;
  seconds: number | null;
  meters: number | null;
  target: string | null;
  mode?: Mode;
};

export function recoveryMode(sport: string, cue: string): Mode {
  const bike = /^Cycling(?: - .+)?$/.test(sport);
  if (!bike && sport !== "Running") return "unknown";
  // Only explicit step cues. Z1 or the word "rest" alone cannot identify movement.
  const words = cue.toLowerCase().trim();
  if (/\b(no|not|avoid|sin|evita|don't)\b/.test(words)) return "unknown";
  const standing = /\b(standing rest|stand still|passive rest|descanso de pie|pausa pasiva)\b/.test(words);
  const jog = /\b(easy jog|jog easy|trote (muy )?suave)\b/.test(words);
  if (!bike && jog && standing && /\b(or|o)\b/.test(words)) return "choice";
  if (/\b(or|o)\b/.test(words)) return "unknown";
  const modes: Mode[] = [];
  if (standing) modes.push("passive");
  if (jog && !bike) modes.push("jog");
  if (!bike && /\b(walk|camina|caminata)\b/.test(words)) modes.push("walk");
  if (bike && /\b(easy pedal|easy spin|pedaleo suave)\b/.test(words)) modes.push("pedal");
  if (/\b(controlled float|flotaci[oó]n controlada)\b/.test(words)) modes.push("float");
  return modes.length === 1 ? modes[0] : "unknown";
}

export type Observation = {
  day: string;
  hits: number;
  rpe: number;
  feedback: "short" | "ok" | "other";
  values: number[]; // optional measured work splits, seconds/km or watts
};

export function summarize(row: Observation, planned: number) {
  if (!Number.isSafeInteger(planned) || planned < 2 || !Number.isSafeInteger(row.hits) ||
    row.hits < 0 || row.hits > planned || !Number.isFinite(row.rpe) || row.rpe < 1 || row.rpe > 10 ||
    !/^\d{4}-\d\d-\d\d$/.test(row.day) || !Number.isFinite(Date.parse(row.day)) ||
    new Date(row.day).toISOString().slice(0,10) !== row.day) return null;
  const v = row.values;
  if (v.length > planned || v.some(x=>!Number.isFinite(x) || x<=0)) return null;
  return { missed: planned-row.hits, spread: v.length === planned ? Math.max(...v)-Math.min(...v) : null };
}

// A discussion prompt only. Two observations are a conservative product gate,
// not a validated physiological cutoff or a reason to change training load.
export function reviewOption(segments: Segment[], intent: string, observations: Observation[], today: string) {
  if (intent !== "quality" || observations.length !== 2 || observations[0].day === observations[1].day) return null;
  const work = segments.filter(s=>s.role==="work");
  const rest = segments.filter(s=>s.role==="recovery");
  const sport = work[0]?.sport;
  if (!sport || (sport !== "Running" && !/^Cycling(?: - .+)?$/.test(sport)) ||
    work.length < 2 || rest.length !== work.length-1 ||
    segments.some((s,i)=>s.sport !== sport || s.role !== (i%2 ? "recovery" : "work") ||
      !s.target || s.target === "—" || !(s.seconds || s.meters)) ||
    !rest.every(s=>s.seconds && !s.meters && s.mode === "choice")) return null;
  if (!observations.every(o=>o.day<=today && o.feedback==="short" &&
      (summarize(o,work.length)?.missed ?? 0)>0)) return null;
  return "discuss-approved-standing-option";
}
