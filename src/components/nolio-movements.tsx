import React from "react";

const standing = "M49 57L45 79L41 99H53";
const drive = "M52 32L73 46L87 30M52 32L29 46L38 62";
const running = "M62 32L73 46L87 30M62 32L29 46L38 62";
const knee = standing + " M49 57L75 55L73 78H84";

// Match only cues in the prescription. A drawing never adds a step or dose.
export function Movements({text, es}: {text: string; es: boolean}) {
  const a = /\bA(?:\s*\/\s*B)?[-‑– ]?skips?\b/i.test(text);
  const b = /\bB[-‑– ]?skips?\b/i.test(text);
  const poses = [
    [/\btrote fácil|easy jog/i.test(text), es?"Trote fácil":"Easy jog", running,
      "M49 57L76 61L68 86H79M49 57L30 80L9 66L14 59", "M7 30H30M7 38H19", 62],
    [/brazos|arm swing/i.test(text), es?"Brazos":"Arms", "M52 32L25 41L15 24M52 32L79 41L91 24",
      "M49 57L32 98H44M49 57L70 98H82", "M11 48Q2 35 7 22L11 30M7 22L2 28",52],
    [/tobillos?|ankle/i.test(text), es?"Tobillos":"Ankles", "M55 32L67 52L76 63M55 32L43 52L58 59",
      "M49 57L79 74L71 99H84M49 57L33 76L18 99H32", "M76 54Q87 56 92 67L84 64M92 67L93 59",55],
    [/balanceo|leg swing/i.test(text), es?"Balanceos":"Leg swings", "M52 32L31 49L45 57M52 32L71 49L57 57",
      standing+" M49 57L73 48L96 37L95 28", "M66 89Q94 83 99 59L91 65M99 59L102 69",52],
    [a, "A-skip", drive, knee, "M92 75V52L86 60M92 52L98 60",52],
    [b, "B-skip", drive, standing+" M49 57L73 55L96 71L101 64", "M93 80Q89 94 67 95L73 89M67 95L75 101",52],
    [!a && !b && /\bskip|rodillas altas|high knees/i.test(text), es?"Skipping":"Skip", drive, knee, "",52],
    [/\bstrides?\b|progresivos|\brectas?\b/i.test(text), es?"Rectas":"Strides", running,
      "M49 57L75 62L94 91H104M49 57L29 79L7 89L5 80", "M5 26H30M8 35H23M2 44H16",62],
  ] as const;
  const shown = poses.filter(([match])=>match);
  if (!shown.length) return null;
  return <section aria-label={es?"Guía de movimiento":"Movement guide"} className="flex flex-wrap gap-2">
    {shown.map(([,title,arms,legs,arrow,x])=>
      <figure key={title} className="rounded-lg bg-teal-50 p-2 text-xs text-center font-semibold text-slate-900">
        <svg aria-hidden="true" width="60" height="60" viewBox="0 0 112 110" className="mx-auto"
          stroke="#153856" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M10 104H102" stroke="#8ba4aa" strokeWidth="2"/>
          <path d={legs} strokeWidth="7"/>
          <path d={"M"+x+" 32L49 57"} stroke="#007569" strokeWidth="13"/>
          <path d={arms} strokeWidth="6"/>
          <circle cx={x+2} cy="17" r="9" fill="#153856"/>
          {arrow && <path d={arrow} stroke="#ad4110" strokeWidth="4"/>}
        </svg>
        <figcaption>{title}</figcaption>
      </figure>)}
  </section>;
}
