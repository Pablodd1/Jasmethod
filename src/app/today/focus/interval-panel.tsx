"use client";
import { useState } from "react";
import { reviewOption, summarize, type Observation, type Segment } from "@/lib/interval-review";
import type { Interval } from "@/lib/athlete-focus";

export function IntervalPanel({steps,es,today}:{steps:Interval[];es:boolean;today:string}) {
  const [rows,setRows]=useState<Observation[]>([]);
  const [intent,setIntent]=useState("");
  const tr=(en:string,sp:string)=>es?sp:en;
  const start=steps.findIndex(s=>s.segment?.role==="work");
  const end=steps.map(s=>s.segment?.role).lastIndexOf("work");
  if(start<0 || end<=start) return null;
  const block=steps.slice(start,end+1);
  const parts=block.flatMap(s=>s.segment?[s.segment]:[]);
  const count=parts.filter(s=>s.role==="work").length;
  const sport=parts[0].sport;
  if(parts.length!==block.length || (sport!=="Running" && !sport.startsWith("Cycling"))) return null;
  const unit=sport==="Running"?"s/km":"W";
  const mode=(m:Segment["mode"])=>({
    choice:tr("Easy jog or stand","Trote suave o de pie"), jog:tr("Easy jog","Trote suave"),
    walk:tr("Walk","Caminar"), pedal:tr("Easy pedal","Pedaleo suave"),
    passive:tr("Passive","Pasiva"), float:tr("Controlled float","Flotación controlada"),
    unknown:tr("See coach cue","Ver indicación")
  })[m??"unknown"];
  const breaks=[...new Set(parts.filter(s=>s.role==="recovery").map(s=>[
    mode(s.mode),s.seconds && s.seconds+" s",s.meters && s.meters+" m",s.target || "—"
  ].filter(Boolean).join(" · ")))];
  if(!breaks.length)return null;
  return <details>
    <summary>{tr("Review intervals","Revisar intervalos")} · {count} {tr("work reps","repeticiones")}</summary>
    {breaks.map(b=><p key={b}>{b}</p>)}
    <p>{tr("Compare two completed sessions with the same work, targets and recovery. Use your own observations. Nothing is saved or changed.",
      "Compara dos sesiones completadas con el mismo trabajo, objetivos y pausas. Usa tus propios datos. No se guarda ni se modifica nada.")}</p>
    <form onChange={()=>setRows([])} onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      setIntent(String(data.get("intent")));
      setRows([0,1].map(i=>({
        day:String(data.get("day"+i)),hits:Number(data.get("hits"+i)),rpe:Number(data.get("rpe"+i)),
        feedback:String(data.get("feedback"+i)) as Observation["feedback"],
        values:String(data.get("values"+i)).trim().split(/\s+/).filter(Boolean).map(Number)
      })));
    }}>
      <label>{tr("Goal","Objetivo")} <select required name="intent" defaultValue="">
        <option value="" disabled>—</option>
        <option value="quality">{tr("Repeat quality","Calidad de repeticiones")}</option>
        <option value="density">{tr("Density / conditioning","Densidad / acondicionamiento")}</option>
        <option value="other">{tr("Other / unknown","Otro / sin confirmar")}</option>
      </select></label>
      {[0,1].map(i=><fieldset key={i}>
        <legend>{tr("Completed session","Sesión completada")} {i+1}</legend>
        <label>{tr("Date","Fecha")} <input type="date" required max={today} name={"day"+i}/></label>
        <label>{tr("Reps on target","Repeticiones en objetivo")} / {count} <input type="number" required min={0} max={count} name={"hits"+i}/></label>
        <label>RPE (1–10) <input type="number" required min={1} max={10} name={"rpe"+i}/></label>
        <label>{tr("Recovery felt","Pausa percibida")} <select name={"feedback"+i} required defaultValue="">
          <option value="" disabled>—</option><option value="short">{tr("Too short","Muy corta")}</option>
          <option value="ok">{tr("Enough","Suficiente")}</option><option value="other">{tr("Other","Otra")}</option>
        </select></label>
        <label>{tr("Optional work splits, space separated","Parciales opcionales separados por espacios")} ({unit}) <input maxLength={2000} name={"values"+i}/></label>
      </fieldset>)}
      <button type="submit">{tr("Compare","Comparar")}</button>
    </form>
    {!!rows.length && <div role="status">
      {rows[0].day===rows[1].day ? tr("Choose distinct dates.","Elige fechas distintas.") : rows.map((o,i)=>{
        const summary=summarize(o,count);
        return <p key={i}>{summary ? [o.day,"RPE "+o.rpe,tr("Off target or missed","Fuera del objetivo o sin completar")+" "+summary.missed,
          tr("Range","Rango")+" "+(summary.spread===null?tr("— incomplete splits","— parciales incompletos"):summary.spread.toFixed(1)+" "+unit)].join(" · ")
          : tr("Check dates, counts and positive splits.","Verifica fechas, cantidades y parciales positivos.")}</p>;
      })}
      {reviewOption(parts,intent,rows,today)
        ? tr("Discuss the standing option already allowed with your coach. Keep the full recovery time.","Consulta con tu entrenador la opción ya permitida de parar de pie. Respeta toda la pausa.")
        : tr("No change suggested.","Sin cambios sugeridos.")}
    </div>}
  </details>;
}
