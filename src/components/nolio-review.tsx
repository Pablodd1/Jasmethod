"use client";
import {OPEN_TARGET_RPE} from "@/lib/zone-factors";
import React, {useState} from "react";


type Session={id:string;day:string;title:string;slot?:string;sport:string;minutes:number;original:string;originalMinutes:number;provisional:boolean;approved:boolean;linked:string|null;status:string};
type Remote={id:string;day:string;slot?:string;title:string;seconds:number|null;status:string;structured:boolean};
type Week={day:string;timezone:string;zone?:string;connected:boolean;canReview:boolean;importEnabled?:boolean;
  results?:{day:string;source:string|null;sessionId:string|null;observedAt:string;seconds:number|null;meters:number|null;restricted:boolean;rpe:number|null}[];
  sessions:Session[];remote?:Remote[];history:number;rest:string[];events?:{day:string;title:string}[]};
type Review={expires:number;confirm:string|null;preview:{before:Session|null;sportName:string;description:string;events:string[];reviewOnly:boolean;completion:"unknown"|"no_linked_result";
  plan:{title:string;durationMin:number;steps:{name:string;zone:string;target:{rpe:number};seconds:number}[]}}};

export function NolioReview({athleteId,es,onRefresh}:{athleteId?:string;es:boolean;onRefresh?:()=>void}) {
  const t=(en:string,sp:string)=>es?sp:en;
  const [week,setWeek]=useState<Week>(),[day,setDay]=useState(""),[busy,setBusy]=useState(false);
  const [message,setMessage]=useState(""),[remote,setRemote]=useState<Remote>(),[preview,setPreview]=useState<Review>();
  const [sessionId,setSession]=useState(""),[sport,setSport]=useState(""),[type,setType]=useState(""),[indoor,setIndoor]=useState(false);
  const status=(s:string)=>({
    unknown:t("Check delivery","Revisar envío"),published:t("Previously verified in Nolio","Verificado anteriormente en Nolio"),bound:t("Imported · no delivery receipt","Importado · sin comprobante"),
    unlinked:t("Unlinked","Sin vincular"),recorded:t("Recorded","Registrado"),review:t("Review","Revisar"),conflict:t("Provider record changed or missing","Registro externo modificado o ausente"),
  } as Record<string,string>)[s]??"—";
  function choose(row?:Remote) {
    setRemote(row);setSession(row?week?.sessions.find(s=>s.linked===row.id)?.id??"":"");setSport("");setType("");setIndoor(false);setPreview(undefined);setMessage("");
  }
  async function request(action:"load"|"preview"|"bind") {
    if(busy)return;
    setBusy(true);setMessage("");
    if(action==="load"){choose();setWeek(undefined);}
    const query=new URLSearchParams();
    if(day)query.set("day",day);
    if(athleteId)query.set("athleteId",athleteId);
    try {
      const response=await fetch("/api/workout/nolio/reconcile?"+query,action==="load"?{cache:"no-store"}:{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,day:remote?.day,id:remote?.id,sessionId,sport,type,indoor,
          ...(action==="bind"&&{confirm:preview?.confirm,expires:preview?.expires})}),
      });
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||t("Review unavailable.","Revisión no disponible."));
      if(action==="load"){setDay(data.day);setWeek(data);}
      else if(data.status==="preview") setPreview(data);
      else if(data.status==="bound"){
        choose();setWeek(undefined);onRefresh?.();
        setMessage(t("Saved in JMM for review. Nolio was unchanged. Compare again to verify the link.",
          "Guardado en JMM para revisión. Nolio no cambió. Compara de nuevo para verificar el vínculo."));
      }
    }catch(error){setPreview(undefined);setMessage(error instanceof Error?error.message:"—");}
    finally{setBusy(false);}
  }
  return <details className="card space-y-3">
    <summary className="cursor-pointer font-bold">{t("Compare JMM and Nolio","Comparar JMM y Nolio")}</summary>
    <div className="flex flex-wrap gap-3 items-end">
      <label>{t("Week starting","Semana desde")}<input className="input" type="date" disabled={busy} value={day}
        onChange={e=>{setDay(e.target.value);setWeek(undefined);choose();}}/></label>
      <button type="button" className="btn-secondary" disabled={busy} onClick={()=>request("load")}>{t("Compare 7 days","Comparar 7 días")}</button>
    </div>
    {week&&<>
      <p className="text-sm">JMM · {week.timezone} · {week.history} {t("archived sessions excluded","sesiones archivadas excluidas")}</p>
      {!week.connected?<p>{t("Nolio is disconnected. Provider schedule unknown.","Nolio sin conectar. Calendario externo desconocido.")}</p>:
      <p className="text-sm">Nolio · {week.zone} {week.timezone!==week.zone&&t("· Check the time difference","· Revisa la diferencia horaria")}</p>}
      {Array.from({length:7},(_,i)=>{
        const date=new Date(week.day+"T12:00Z");date.setUTCDate(date.getUTCDate()+i);
        const key=date.toISOString().slice(0,10);
        const local=week.sessions.filter(w=>w.day===key),other=week.remote?.filter(w=>w.day===key);
        return <section key={key} className="border-t border-slate-300 pt-3 text-sm break-words">
          <h4 className="font-bold">{date.toLocaleDateString(es?"es":"en",{weekday:"long",month:"short",day:"numeric",timeZone:"UTC"})}</h4>
          <div className="grid gap-3 sm:grid-cols-2 mt-2">
            <div className="min-w-0"><strong>JMM</strong>
              {local.map(w=><div key={w.id} className="mb-2">{w.slot} {w.title} · {w.minutes} min
                {(w.original!==w.title||w.originalMinutes!==w.minutes)&&<p>{t("Original","Original")} · {w.original} · {w.originalMinutes} min</p>}
                <p>{status(w.status)} · {w.approved?t("Approved","Aprobado"):w.provisional?t("Provisional","Provisional"):t("Pending review","Pendiente")}</p>
              </div>)}
              {!local.length&&<p>{week.rest.includes(key)?t("Rest","Descanso"):t("No scheduled workout","Sin entrenamiento programado")}</p>}</div>
            <div className="min-w-0"><strong>Nolio</strong>
              {other?.map(w=><div key={w.id} className="mb-2">
                <p>{w.slot} {w.title} · {w.seconds==null?"—":Math.round(w.seconds/60)+" min"}</p>
                <p>{status(w.status)}</p>
                {week.canReview&&week.importEnabled&&w.structured&&(w.status==="unlinked"||w.status==="conflict"&&local.some(s=>s.linked===w.id&&!s.approved))&&
                  <button type="button" disabled={busy} className="underline" onClick={()=>choose(w)}>{t("Review import","Revisar importación")}</button>}
              </div>)}
              {!other?.length&&<p>{week.connected?t("No visible workout","Sin entrenamiento visible"):"—"}</p>}
              {week.results?.filter(r=>r.day===key).map((r,j)=><div className="mt-2 rounded border p-2" key={j}>
                <strong>{t("Recorded","Registrado")} · {r.source??"Nolio"}</strong>
                <p>{local.find(s=>s.id===r.sessionId)?.title??t("Unmatched activity","Actividad sin vincular")}</p>
                <p>{r.restricted?t("Measurements available in Nolio only","Datos disponibles solo en Nolio"):
                  [r.seconds==null?"—":Math.round(r.seconds/60)+" min",r.meters==null?"—":r.meters+" m"].join(" · ")} · RPE {r.rpe??"—"}</p>
                <time dateTime={r.observedAt}>{t("Read","Leído")} · {new Date(r.observedAt).toLocaleString(es?"es":"en",{timeZone:week.timezone})}</time>
              </div>)}
              {week.events?.filter(e=>e.day===key).map((e,j)=><p key={j}>{t("Calendar notice","Aviso")} · {e.title}</p>)}
            </div>
          </div>
        </section>;
      })}
      {remote&&<fieldset disabled={busy} className="border-t pt-3 space-y-3" onChange={()=>setPreview(undefined)}>
        <legend className="font-bold">{remote.day} · {remote.slot} {remote.title}</legend>
        <label>{t("Local session","Sesión local")}<select className="input" value={sessionId} onChange={e=>setSession(e.target.value)}>
          {remote.status==="unlinked"&&<option value="">{t("Add an unapproved session","Agregar sesión pendiente")}</option>}
          {week.sessions.filter(s=>s.day===remote.day&&!s.approved&&(remote.status==="conflict"?s.linked===remote.id:!s.linked&&s.status==="unlinked")).map(s=>
            <option key={s.id} value={s.id}>{s.slot} {s.title} · {s.minutes} min</option>)}</select></label>
        <label>{t("Sport","Deporte")}<select className="input" value={sport} onChange={e=>setSport(e.target.value)}>
          <option value="">—</option>{["run","bike","swim","strength","mobility"].map(s=><option key={s}>{s}</option>)}</select></label>
        <label>{t("Purpose","Objetivo")}<select className="input" value={type} onChange={e=>setType(e.target.value)}>
          <option value="">—</option>{["endurance","interval","tempo","threshold","recovery","strength","skill","mobility"].map(s=><option key={s}>{s}</option>)}</select></label>
        <label className="block"><input type="checkbox" checked={indoor} onChange={e=>setIndoor(e.target.checked)}/> {t("Indoor","Interior")}</label>
        <button className="btn-secondary" type="button" disabled={!sport||!type} onClick={()=>request("preview")}>{t("Preview only","Vista previa")}</button>
        {preview&&<div className="space-y-2">
          <p>{preview.preview.before?.title??t("New session","Nueva sesión")} → {preview.preview.plan.title} · {preview.preview.sportName} → {sport} ({type}) · {indoor?t("Indoor","Interior"):t("Outdoor","Exterior")} · {preview.preview.plan.durationMin} min</p>
          <ol className="list-decimal pl-5">{preview.preview.plan.steps.map((s,i)=><li key={i}>{s.name} · {s.seconds} s · RPE {s.target?.rpe ?? OPEN_TARGET_RPE[Number(s.zone.slice(1))]}</li>)}</ol>
          {preview.preview.events.map((name,i)=><p key={i}>{t("Calendar notice","Aviso")} · {name}</p>)}
          <p className="whitespace-pre-wrap">{preview.preview.description}</p>
          <p>{preview.preview.completion==="unknown"
            ? t("Recorded activity unknown. Review the actual calendar.","Actividad realizada desconocida. Revisa el calendario de actividad.")
            : t("No linked result found. Review unmatched activities separately.","Sin resultado vinculado. Revisa por separado las actividades sin vincular.")}</p>
          {preview.preview.reviewOnly
            ? <p role="status">{t("Preview only. A same-day import requires permission to check for linked results.","Solo vista previa. Para importar hoy se necesita permiso para consultar resultados vinculados.")}</p>
            : <>
              <p>{t("This saves a pending plan in JMM only. No provider change, training clearance or device delivery.","Solo se guardará en JMM para revisión. Sin cambios externos, autorización ni envío al reloj.")}</p>
              <button type="button" className="btn-primary" onClick={()=>request("bind")}>{t("Confirm import into JMM","Confirmar importación a JMM")}</button>
            </>}
        </div>}
      </fieldset>}
    </>}
    <p role="status">{busy?t("Checking…","Revisando…"):message}</p>
  </details>;
}
