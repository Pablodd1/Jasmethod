"use client";
import { useEffect, useState } from "react";
import type { BridgeWorkout } from "@/lib/nolio-bridge";
import { addDaysKey, dateKey } from "@/lib/dates";

function Movements({text,es}:{text:string;es:boolean}) {
  const poses = [
    [/brazos|arm swing/i,es?"Brazos":"Arms","M5 9 16 14 27 9 M10 31 16 22 22 31"],
    [/balanceo|leg swing/i,es?"Balanceo":"Leg swing","M5 16 16 13 27 16 M16 31 16 22 29 18"],
    [/skipping|\bskip|rodillas altas/i,"Skip","M8 18 16 13 23 8 M16 31 16 22 25 20 25 26"],
    [/strides|progresivos|rectas/i,es?"Progresivos":"Strides","M6 11 10 17 16 13 22 16 26 10 M3 24 10 28 16 22 24 21 29 30"]
  ] as const;
  return <div className="flex flex-wrap gap-4">{poses.map(([pattern,title,path])=>pattern.test(text) &&
    <figure key={title} className="text-xs text-center"><svg aria-hidden width="40" height="40" viewBox="0 0 32 34" className="mx-auto" stroke="#116862" strokeWidth="2.4" strokeLinecap="round" fill="none">
      <circle cx="16" cy="6" r="3"/><path d={"M16 10V22 "+path}/></svg>{title}</figure>)}</div>;
}

export function NolioSchedule({user}:{user:{id:string;language?:string;timezone?:string}}) {
  const es = user.language?.startsWith("es") ?? false;
  const [day,select] = useState("");
  const [data,set] = useState<{day:string;sessions:BridgeWorkout[]}|null>(null);
  const [error,fail] = useState(false);
  const [attempt,retry] = useState(0);
  useEffect(()=>{
    const query = new URLSearchParams(location.search).get("day");
    if(query && /^\d{4}-\d\d-\d\d$/.test(query)) select(query);
  },[]);
  useEffect(()=>{
    let controller: AbortController;
    async function refresh(){
      controller?.abort();
      controller = new AbortController();
      const {signal} = controller;
      try {
        const res = await fetch("/api/nolio/day?day="+encodeURIComponent(day),{signal,cache:"no-store"});
        if(!res.ok) throw Error();
        const value = await res.json();
        if(value.userId!==user.id || (day && value.day!==day)) throw Error();
        if(!signal.aborted){ set(value); fail(false); }
      } catch { if(!signal.aborted){ set(null); fail(true); } }
    }
    set(null); fail(false); void refresh();
    const timer = setInterval(()=>{if(!document.hidden) void refresh();},120000);
    window.addEventListener("focus",refresh);
    return ()=>{controller.abort(); clearInterval(timer); window.removeEventListener("focus",refresh);};
  },[day,user.id,attempt]);
  const current = day || data?.day || dateKey(new Date(),user.timezone);
  const navigate = (value:string)=>{select(value); history.replaceState(null,"",location.pathname+(value?"?day="+value:""));};
  return <main className="jmm-screen space-y-4 max-w-3xl mx-auto p-4">
    <h1 className="text-xl font-bold">Nolio · {es?"Entrenamiento":"Training"}</h1>
    <div className="flex flex-wrap gap-3 items-center">
      <button onClick={()=>navigate(addDaysKey(current,-1))} aria-label={es?"Anterior":"Previous"}>←</button>
      <input aria-label={es?"Fecha":"Date"} type="date" value={current} onChange={e=>navigate(e.target.value)}/>
      <button onClick={()=>navigate(addDaysKey(current,1))} aria-label={es?"Siguiente":"Next"}>→</button>
      <button onClick={()=>navigate("")}>{es?"Hoy":"Today"}</button>
      <button onClick={()=>retry(a=>a+1)}>{es?"Actualizar":"Refresh"}</button>
    </div>
    {error ? <p role="alert">{es?"No se pudo verificar el plan. Revisa Nolio.":"Plan unavailable. Check your Nolio connection."}</p> :
      !data || data.day!==current ? <p role="status">{es?"Cargando…":"Loading…"}</p> :
      !data.sessions.length ? <p>{es?"Sin sesiones en Nolio.":"No Nolio sessions."}</p> :
      data.sessions.map(w=><article key={w.id} className="rounded-xl border bg-white p-4 space-y-3 break-words">
        <h2 className="font-semibold text-lg">{w.name}</h2><p>{w.header}</p>
        {w.actual && <p className="rounded-lg bg-teal-50 p-2">{es?"Realizado":"Completed"} · {w.actual}</p>}
        <div aria-hidden className="flex gap-px h-12 items-end overflow-hidden">{w.steps.filter(s=>s.phase!=="note").map((s,i)=>
          <span key={i} style={{flex: s.seconds || 120,height:/rest|recovery/i.test(s.phase)?"30%":/work/i.test(s.phase)?"100%":"60%",background:s.phase==="work" || /\d (km|m)\b/.test(s.text)?"#116862":s.text.includes("LAP")?"#d68e37":"#7696aa"}}/>)}</div>
        <div className="whitespace-pre-line">{w.description.split(/(Antes:|Después:|Durante:|Before:|After:|During:)/g).map((part,i)=>i%2?<strong className="block mt-2" key={i}>{part}</strong>:part)}</div>
        <Movements text={w.description+" "+w.steps.map(s=>s.text).join(" ")} es={es}/>
        {w.links.map((url,i)=><a className="block underline" href={url} key={url} rel="noreferrer" target="_blank">Video {i+1}</a>)}
        <ol className="list-decimal pl-6">{w.steps.map((s,i)=><li className="py-1 border-b" key={i}>{s.text}</li>)}</ol>
        <small>{es?"— sin objetivo programado":"— no programmed target"}</small>
      </article>)}
  </main>;
}