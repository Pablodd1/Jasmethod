import {createHmac} from "node:crypto";
import type {Prisma, Workout} from "@prisma/client";
import {ApiError} from "./access";
import {currentWorkoutWhere,hasWorkoutReport} from "./calendar-workouts";
import {OPEN_TARGET_RPE} from "./zone-factors";
import {canonicalSession} from "./canonical-session";
import {dateKey,localDate,addDaysKey} from "./dates";
import {prisma} from "./db";
import {individual,localSlot,remoteId,seconds,targetOf} from "./nolio-contract";
import {nolioAuthorization,nolioRequest} from "./nolio-client";
import {workoutRevision,validateWorkoutType} from "./workout-update";
import {baseWorkout} from "./prescription";
import {checkNolioCompletion,resultsForReview} from "./nolio-results";

type Person = {id:string;timezone:string};
type RecordData = Record<string,any>;
function parse(value:string|null) {
  try { return JSON.parse(value || "null"); } catch { return null; }
}
function range(day:string,zone:string,days:number) {
  try { return {gte:localDate(day,zone),lt:localDate(addDaysKey(day,days),zone)}; }
  catch { throw new ApiError("Choose a valid calendar date."); }
}
async function localRows(db:Prisma.TransactionClient, athlete:Person, day:string, days:number) {
  const plan=await db.trainingPlan.findFirst({where:{userId:athlete.id,status:"active"},orderBy:{createdAt:"desc"},select:{id:true}});
  const date=range(day,athlete.timezone,days);
  const [current,history,rest]=await Promise.all([
    db.workout.findMany({where:{...currentWorkoutWhere(athlete.id,plan?.id??null),date,planned:true},orderBy:[{date:"asc"},{startTime:"asc"},{id:"asc"}]}),
    db.workout.count({where:{userId:athlete.id,date,source:"superseded-plan"}}),
    plan ? db.planDay.findMany({where:{planId:plan.id,date},select:{date:true,id:true,dayOff:true}}) : [],
  ]);
  return {current,history,rest,plan:plan?.id??null};
}
function localSummary(w:Workout,timezone:string) {
  const receipt=parse(w.nolioReceipt), base=baseWorkout(w), saved=parse(w.prescription);
  const initial=base?.initialPlan ?? base;
  return {id:w.id, day:dateKey(w.date,timezone),slot:w.startTime??base?.moment??null,
    title:w.title,sport:w.sport,minutes:w.durationMin,original:initial?.title,originalMinutes:initial?.durationMin,
    plannedMinutes:saved?.savedPlan?.durationMin??base?.durationMin,approved:w.approved,
    provisional:saved?.planningStatus==="provisional",
    revision:workoutRevision(w),linked:w.nolioRemoteId,
    status:hasWorkoutReport(w)?"recorded":receipt?.status==="sending"?"unknown":
      w.nolioRemoteId ? receipt?.status==="published"?"published":"bound":"unlinked",
    remoteRevision:receipt?.revision??base?.bindingRevision??null};
}
async function connected(athlete:Person) {
  const {token,owner,scope}=await nolioAuthorization(athlete.id);
  const identity=await nolioRequest(token,"me/");
  if (identity.id!==owner || typeof identity.timezone!=="string" || !identity.timezone)
    throw new ApiError("Review the identity and time zone of the connected account.",409);
  return {token,owner,scope,zone:identity.timezone as string};
}
async function list(token:string,kind:string,day:string,days:number) {
  const query=new URLSearchParams({date_from:day,date_to:addDaysKey(day,days-1),limit:"100"});
  if(kind==="trainings") query.set("with_revision","true");
  const response=await nolioRequest(token,"planned/"+kind+"/?"+query);
  if(!Array.isArray(response.data)||response.has_more!==false)
    throw new ApiError("Incomplete provider calendar. Narrow the review before making changes.",409);
  return response.data as RecordData[];
}
export async function compareWeek(athlete:Person,day:string) {
  const {current,history,rest}=await localRows(prisma,athlete,day,7);
  const sessions=current.map(w=>localSummary(w,athlete.timezone));
  const local={day,timezone:athlete.timezone,sessions,history,
    rest:rest.filter(r=>r.dayOff).map(r=>dateKey(r.date,athlete.timezone))};
  const link=await prisma.connector.findUnique({where:{userId_provider:{userId:athlete.id,provider:"nolio"}},select:{status:true}});
  if(link?.status!=="connected") return {...local,connected:false};
  const {token,owner,zone}=await connected(athlete);
  const [rows,notes,races]=await Promise.all(["trainings","notes","competitions"].map(k=>list(token,k,day,7)));
  const remote=rows.filter(r=>Array.isArray(r.athletes)&&r.athletes.includes(owner)).map(r=>{
    const saved=sessions.find(s=>s.linked===r.id);
    const status=!individual(r,owner)?"review":!saved?"unlinked":
      saved.remoteRevision!==r.revision||saved.day!==r.date_start?"conflict":saved.status;
    return {id:r.id,day:r.date_start,slot:r.time??r.moment,title:r.name,
      seconds:seconds(r.total_duration??r.duration),structured:r.has_structured_workout===true,status};
  });
  for(const s of sessions){
    if(s.linked && (!remote.some(r=>r.id===s.linked && r.status===s.status) || !s.remoteRevision))
      s.status="conflict";
  }
  const results=await resultsForReview(athlete.id,owner,day,addDaysKey(day,7));
  return {...local,connected:true,zone,remote,results,
    events:[...notes,...races].map(r=>({day:r.date_start,title:r.name})),
    importEnabled:process.env.ENABLE_NOLIO_RECONCILIATION==="true"};
}

// Import only a lossless subset. RPE values must round-trip through JMM's own effort scale.
// The coach selects and reviews the sport, session type and effort bands before saving.
export function reviewedPlan(r:RecordData,sport:string,type:string) {
  if (!["bike","run","strength","mobility","swim"].includes(sport) ||
      !Array.isArray(r.workout)||!r.workout.length||r.workout.length>100 ||
      !r.has_structured_workout || typeof r.name!=="string" || !r.name.trim() || r.name.length>200 ||
      (r.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)) ||
      (r.moment && (!localSlot.test(r.moment)||r.time)) || r.distance!=null)
    throw new ApiError("Review the source structure, sport, totals and time before importing.",422);
  if(!r.name.replace(/^(?:#JASMM\s+)+/i,"").trim())throw new ApiError("A workout title is required.",422);
  const phase:Record<string,string>={warmup:"warmup",work:"active",rest:"recovery",cooldown:"cooldown"};
  const steps=r.workout.map((n:RecordData)=>{
    const duration=seconds(n?.duration), t=targetOf(n);
    // Band is only for load limits. Never round the prescribed effort on display or export.
    const band=t?.type==="rpe"?OPEN_TARGET_RPE.findIndex(v=>v>=t.low):-1;
    if(!Number.isSafeInteger(duration)||!duration||n.kind!=="step"||n.distance!=null||!Object.hasOwn(phase,n.intensity)||band<1||
       typeof n.comment!=="string"||!n.comment.trim()||n.comment.length>1000)
      throw new ApiError("This step needs manual coaching review. Only timed steps with supported RPE and instructions can be imported.",422);
    return {name:n.comment,seconds:duration,phase:phase[n.intensity],zone:"z"+band,target:{type:"open",rpe:t!.low}};
  });
  const total=steps.reduce((s:number,x:{seconds:number})=>s+x.seconds,0);
  if(total%60||total>36000||seconds(r.duration)!==total||seconds(r.total_duration??r.duration)!==total)
    throw new ApiError("The step durations and full workout header must agree in whole minutes.",422);
  if(!["endurance","interval","tempo","threshold","recovery","strength","skill","mobility"].includes(type))
    throw new ApiError("Review the session purpose.",422);
  const videos = Array.from(new Set(Array.from(String(r.description_html??"").matchAll(
    /<iframe\s+src="(https:\/\/(?:player\.vimeo\.com\/video\/\d+|www\.youtube\.com\/embed\/[\w-]+))"/gi
  ),m=>m[1])));
  const instructions=[typeof r.description==="string"?r.description:"",...videos].filter(Boolean).join("\n");
  return {instructions,sport,type:validateWorkoutType(type),title:r.name.replace(/^(?:#JASMM\s+)+/i,"").trim(),
    intensity:"z"+Math.max(...steps.map((s:{zone:string})=>Number(s.zone.slice(1)))),
    startTime:r.time??null,moment:r.moment??null,durationMin:total/60,steps};
}
export async function reconcilePlan(actorId:string,athlete:Person,input:RecordData) {
  if(process.env.ENABLE_NOLIO_RECONCILIATION!=="true")
    throw new ApiError("Calendar imports are disabled pending partner review.",403);
  const {day,id,sessionId,sport,type,indoor}=input;
  if(typeof id!=="string"||!remoteId.test(id)||typeof day!=="string"||typeof sessionId!=="string"||
     typeof sport!=="string"||typeof type!=="string"||typeof indoor!=="boolean"||
     day<dateKey(new Date(),athlete.timezone)) throw new ApiError("Select one upcoming session.");
  const dates=range(day,athlete.timezone,1);
  const {token,owner,scope,zone}=await connected(athlete);
  const [r,rows,notes,races,sports]=await Promise.all([
    nolioRequest(token,"planned/trainings/"+id+"/"),list(token,"trainings",day,1),
    list(token,"notes",day,1),list(token,"competitions",day,1),
    nolioRequest(token,"settings/sports/?is_active=true&limit=100")]);
  const sportName=sports.data?.find((s:RecordData)=>s.sport===r.sport && s.is_active && s.is_structured_workout_enabled)?.name;
  if(!individual(r,owner)||r.id!==id||r.date_start!==day||!rows.some(s=>s.id===id&&s.revision===r.revision)||
     (zone!==athlete.timezone&&r.time)||typeof sportName!=="string"||sports.has_more!==false)
    throw new ApiError("Check the provider, sport, time zone and exact session again.",409);
  const plan=reviewedPlan(r,sport,type);
  const completion=await checkNolioCompletion(token,owner,scope,id);
  const now=new Date();
  const reviewOnly=completion==="unknown" && (day<=dateKey(now,athlete.timezone)||day<=dateKey(now,zone));
  if(input.action==="bind" && reviewOnly)
    throw new ApiError("Same-day import needs a fresh authorized check for linked results.",409);
  const prescription={...plan,verdict:"planned",planningStatus:"provisional",reviewedImport:true};
  const validate=canonicalSession({athleteId:athlete.id,workout:{...plan,id:sessionId||"preview",userId:athlete.id},
    prescription,dateLocal:day,timezone:athlete.timezone});
  if(validate.verdict!=="ready")throw new ApiError(validate.reason,422);
  const key=process.env.TOKEN_ENCRYPTION_KEY;
  if(!key) throw new ApiError("Review verification unavailable.",503);
  return prisma.$transaction(async db=>{
    const {current,rest,plan:active}=await localRows(db,athlete,day,1);
    const row=current.find(w=>w.id===sessionId);
    const link=await db.connector.findFirst({where:{userId:athlete.id,provider:"nolio",externalRef:owner,status:"connected"}});
    const assignment=actorId===athlete.id || await db.coachAssignment.findFirst({where:{coachId:actorId,athleteId:athlete.id,status:"active",consent:"granted"}});
    if(await db.workout.findFirst({where:{nolioRemoteId:id,...(row&&{id:{not:row.id}})},select:{id:true}}))
      throw new ApiError("This provider session is already linked. Check the original date and plan.",409);
    if(!link||!assignment||rest.some(d=>d.dayOff)|| (active&&!rest.length) ||
       (sessionId&&!row) || row && (row.approved||hasWorkoutReport(row)||row.nolioReceipt||(row.nolioRemoteId && (row.nolioRemoteId!==id || row.source!=="nolio-planned"))||row.deliveryId||
        baseWorkout(row)?.doubleDay||baseWorkout(row)?.protocol||row.source==="starter"||
        (row.sport!==sport && parse(row.prescription)?.planningStatus!=="provisional")))
      throw new ApiError("Check consent, existing history, approval, pairing, and the active plan day.",409);
    if(current.some(w=>w.id!==sessionId && (!w.nolioRemoteId || w.nolioRemoteId===id ||
      !(w.startTime||baseWorkout(w)?.moment) || !!w.startTime!==!!plan.startTime || !(plan.startTime||plan.moment) || (w.startTime??baseWorkout(w)?.moment)===(plan.startTime??plan.moment))))
      throw new ApiError("Resolve the other local session first. A double needs distinct times or slots.",409);
    const before=row?localSummary(row,athlete.timezone):null;
    const preview={before,plan,indoor,day,zone,timezone:athlete.timezone,sportName,completion,reviewOnly,
      description:plan.instructions,events:[...notes,...races].map(e=>e.name),
      other:current.filter(w=>w.id!==sessionId).map(w=>localSummary(w,athlete.timezone))};
    const expires=input.action==="preview"?Date.now()+600000:input.expires;
    const digest=createHmac("sha256",key).update(JSON.stringify(["nolio-bind-v1",actorId,athlete.id,owner,id,
      r.revision,active,rows.map(x=>[x.id,x.revision]),preview,expires])).digest("hex");
    if(input.action==="preview")return {status:"preview",preview,expires,confirm:reviewOnly?null:digest};
    if(input.action!=="bind"||input.confirm!==digest||!Number.isSafeInteger(expires)||expires<Date.now()||expires>Date.now()+600000)
      throw new ApiError("Preview expired or changed. Review the fresh comparison.",409);
    if(row) {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`garmin-delivery:${athlete.id}:${row.id}`}))`;
      const prior=await db.auditLog.findFirst({where:{subjectId:athlete.id,entityId:row.id,action:"garmin.delivery.v1"},orderBy:{createdAt:"desc"}});
      if(prior && parse(prior.after)?.status!=="cancelled")throw new ApiError("Resolve direct delivery first.",409);
    }
    const {steps,...base}=plan;
    const previous=row?baseWorkout(row):null;
    const data={userId:athlete.id,date:dates.gte,planDayId:rest[0]?.id??null,sport:plan.sport,title:plan.title,
      type:plan.type,startTime:plan.startTime,durationMin:plan.durationMin,intensity:plan.intensity,indoor,
      source:"nolio-planned",planned:true,completed:false,approved:false,notes:null,tss:null,
      originalPlan:JSON.stringify({...base,indoor,bindingRevision:r.revision,initialPlan:previous?.initialPlan??previous??base}),
      prescription:JSON.stringify(prescription),nolioRemoteId:r.id,nolioReceipt:null};
    const saved=row?await db.workout.update({where:{id:row.id},data}):await db.workout.create({data});
    await db.calendarEvent.upsert({where:{userId_workoutId:{userId:athlete.id,workoutId:saved.id}},
      create:{userId:athlete.id,workoutId:saved.id,type:"workout",date:saved.date,title:saved.title,startTime:saved.startTime},
      // The Google Calendar adapter stores its event pointer in notes.
      update:{date:saved.date,title:saved.title,startTime:saved.startTime,endTime:null}});
    await db.auditLog.create({data:{actorId,subjectId:athlete.id,entityId:saved.id,action:"workout.nolio_bound",
      before:row?JSON.stringify(row):null,after:JSON.stringify({revision:workoutRevision(saved),providerRevision:r.revision,session:prescription}),
      note:"Coach reviewed provider plan. No publication or readiness approval."}});
    return {status:"bound",sessionId:saved.id,revision:workoutRevision(saved)};
  },{isolationLevel:"Serializable"});
}
