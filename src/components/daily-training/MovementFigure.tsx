import React from "react";
import type { CanonicalStep } from "@/lib/canonical-session";

// Only illustrate named, unloaded sets. The reviewed endpoint owns the dose.
type Caption = [string,string];
type Pose = {
  head:[number,number]; body:string; arms:string; legs:string; support?:string;
  name:Caption; muscles:Caption; cue:Caption;
};
const poses = new Map<string,Pose>([
  ["Wall slide", {
    name:["Wall slide","Deslizamiento en pared"], muscles:["Shoulders and upper back","Hombros y espalda alta"],
    cue:["Slide your arms only through a comfortable range.","Desliza los brazos solo hasta donde resulte cómodo."],
    head:[67,25],body:"M65 38L65 61",arms:"M65 38L86 36L91 10",legs:"M65 61L69 80L65 99H77",support:"M96 5V102"
  }],
  ["Prone scapular retraction", {
    name:["Prone scapular retraction","Retracción escapular boca abajo"], muscles:["Upper back","Espalda alta"],
    cue:["Draw your shoulder blades together gently. Keep your neck relaxed.","Acerca suavemente los omóplatos y relaja el cuello."],
    head:[95,92],body:"M82 92L53 94",arms:"M81 90L64 87L48 90",legs:"M53 94L32 97L13 98L6 101"
  }],
  ["Side-lying hip raise", {
    name:["Side-lying hip raise · setup","Elevación de cadera de lado · inicio"], muscles:["Hips and trunk","Cadera y tronco"],
    cue:["Start on your side. Use the support and range reviewed with your coach.","Empieza de lado. Usa el apoyo y el recorrido acordados con tu entrenador."],
    head:[91,81],body:"M79 87L51 96",arms:"M78 86L91 99L102 88M76 83L62 80L53 87",legs:"M51 96L31 98L11 99M51 91L31 92L10 93"
  }],
  ["Standing calf raise", {
    name:["Standing calf raise","Elevación de talones"], muscles:["Calves","Pantorrillas"],
    cue:["Rise slowly, then lower your heels with control.","Sube despacio y baja los talones con control."],
    head:[55,13],body:"M54 26L54 49",arms:"M54 28L69 36L87 29",legs:"M54 49L54 71L52 93L63 101",support:"M91 10V102"
  }],
  ["Controlled sit-to-stand", {
    name:["Controlled sit-to-stand","Sentarse y levantarse"],muscles:["Quads and glutes","Cuádriceps y glúteos"],
    cue:["Keep your feet planted as you stand and sit.","Mantén los pies apoyados al levantarte y sentarte."],
    head:[56,25],body:"M51 38L39 65",arms:"M51 39L69 45L87 44",legs:"M39 65L68 68L66 99H80",support:"M15 43V102M15 71H48V102"
  }],
  ["Supported hip hinge", {
    name:["Supported hip hinge","Bisagra de cadera con apoyo"],muscles:["Glutes and hamstrings","Glúteos e isquiotibiales"],
    cue:["Move your hips back, keeping your spine long.","Lleva la cadera hacia atrás y mantén la espalda larga."],
    head:[70,26],body:"M60 36L34 54",arms:"M60 36L69 52L88 53",legs:"M34 54L51 74L49 99H61",support:"M81 57H106M96 57V102"
  }],
  ["Wall push-up", {
    name:["Wall push-up","Flexión en pared"],muscles:["Chest and triceps","Pecho y tríceps"],
    cue:["Bend your elbows and keep your trunk in line.","Flexiona los codos y mantén el tronco alineado."],
    head:[75,19],body:"M68 31L51 57",arms:"M68 31L81 43L95 29",legs:"M51 57L39 78L26 99H40",support:"M99 8V102"
  }],
  ["Glute bridge", {
    name:["Glute bridge","Puente de glúteos"],muscles:["Glutes and hamstrings","Glúteos e isquiotibiales"],
    cue:["Press through your feet. Keep your ribs relaxed.","Empuja con los pies y relaja las costillas."],
    head:[18,92],body:"M31 94L60 75",arms:"M31 94L47 99H66",legs:"M60 75L81 61L91 99H103"
  }],
  ["Bird dog", {
    name:["Bird dog","Extensión alterna en cuadrupedia"],muscles:["Trunk and glutes","Tronco y glúteos"],
    cue:["Reach with opposite limbs. Keep your hips level.","Extiende el brazo y la pierna opuestos sin girar la cadera."],
    head:[82,49],body:"M69 57L43 57",arms:"M69 57L72 98H81M69 57L108 57",legs:"M43 57L43 98H21M43 57L7 57"
  }],
  ["Supported split squat", {
    name:["Supported split squat","Sentadilla dividida con apoyo"],muscles:["Quads and glutes","Cuádriceps y glúteos"],
    cue:["Keep your stance fixed and the front foot planted.","Mantén la posición y apoya el pie delantero."],
    head:[53,23],body:"M53 36L50 64",arms:"M53 36L71 44L89 36",legs:"M50 64L77 73L74 99H86M50 64L37 87L15 93L20 101",support:"M94 10V102"
  }],
  ["Supported reverse lunge", {
    name:["Supported reverse lunge","Zancada atrás con apoyo"],muscles:["Glutes and quads","Glúteos y cuádriceps"],
    cue:["Use stable support as you step back and return.","Usa un apoyo estable al dar el paso atrás y volver."],
    head:[60,20],body:"M57 33L52 61",arms:"M57 34L73 42L92 36",legs:"M52 61L77 72L72 99H85M52 61L36 82L12 94L18 101",support:"M96 10V102"
  }]
]);

export function MovementFigure({step,es}:{step:CanonicalStep;es:boolean}) {
  const set=step.sportDetail;
  if(set?.kind!=="set"||set.load||step.endpoint.type!=="reps")return null;
  const pose=poses.get(set.exerciseName);
  if(!pose)return null;
  const i=es?1:0;
  return <figure className="my-3 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3 text-slate-900">
    <svg viewBox="0 0 116 112" width="108" height="104" role="img" aria-label={pose.name[i]}>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={"M7 104H109 "+(pose.support??"")} stroke="#64748b" strokeWidth="3"/>
        <path d={pose.legs} stroke="#1e3a5f" strokeWidth="7"/>
        <path d={pose.body} stroke="#06766b" strokeWidth="13"/>
        <path d={pose.arms} stroke="#b45309" strokeWidth="6"/>
        <circle cx={pose.head[0]} cy={pose.head[1]} r="8.5" fill="#1e3a5f"/>
      </g>
    </svg>
    <figcaption className="min-w-0 flex-1 basis-40 text-sm">
      <strong>{pose.name[i]} · {step.endpoint.reps} {es?"repeticiones":"reps"}</strong>
      <div>{pose.muscles[i]}</div><div>{pose.cue[i]}</div>
      <small>{es?"Si molesta, omite la serie. Usa solo una alternativa aprobada.":"If uncomfortable, skip the set. Use only a coach-approved alternative."}</small>
    </figcaption>
  </figure>;
}
