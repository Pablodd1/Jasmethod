import type { Prisma } from "@prisma/client";
import {createHash,createHmac,timingSafeEqual} from "node:crypto";
import {prisma} from "./db";
import {ApiError} from "./access";
import {encryptSecret,decryptSecret} from "./crypto";
import {dateKey,localDate} from "./dates";
import {nolioAuthorization,nolioRequest} from "./nolio-client";
import {meters,seconds,remoteId} from "./nolio-contract";

const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
const enabled=()=>process.env.ENABLE_NOLIO_RESULTS==="true" && !!process.env.NOLIO_WEBHOOK_SECRET && !!process.env.TOKEN_ENCRYPTION_KEY;
const mayRead=(scope:string|null)=>scope?.split(/\s+/).includes("real:read");
const retention=6*86400000;
const activity=/^trn_[A-Za-z0-9]+$/;
const ownerId=/^usr_[A-Za-z0-9]+$/;

// A result may predate the webhook grant. Look up the exact planned ID only.
// A missing match is never proof of rest or clearance to exercise.
export async function checkNolioCompletion(token:string,owner:string,scope:string|null,id:string) {
  if(!enabled()||!mayRead(scope))return "unknown";
  if(!remoteId.test(id))throw new ApiError("Invalid planned identity.",409);
  const params=new URLSearchParams({planned:id,fields:"planned,user",limit:"1"});
  const page=await nolioRequest(token,"real/trainings/?"+params);
  if(!Array.isArray(page.data)||page.data.some((r:{user?:string;planned?:string})=>r?.user!==owner||r?.planned!==id))
    throw new ApiError("Unable to confirm which session this result belongs to.",409);
  if(page.data.length)
    throw new ApiError("Nolio already links a recorded activity to this plan. Review the result before scheduling more work.",409);
  if(page.has_more!==false)throw new ApiError("Incomplete result check. Review the provider calendar first.",409);
  return "no_linked_result";
}

export async function receiveNolioEvent(req:Request) {
  const secret=process.env.NOLIO_WEBHOOK_SECRET;
  if(!secret||!process.env.TOKEN_ENCRYPTION_KEY)throw new ApiError("Webhook disabled.",503);
  const parts=/^t=(\d{10}),\s*v1=([a-f0-9]{64})$/i.exec(req.headers.get("Webhook-Signature")??"");
  if(!parts || Math.abs(Date.now()/1000-Number(parts[1]))>300)
    throw new ApiError("Invalid notification.",401);
  const reader=req.body?.getReader();
  if(!reader)throw new ApiError("Missing body.");
  const chunks:Buffer[]=[];
  let length=0;
  while(true){
    const chunk=await reader.read();
    if(chunk.done)break;
    length+=chunk.value.byteLength;
    if(length>512*1024){await reader.cancel();throw new ApiError("Notification too large.",413);}
    chunks.push(Buffer.from(chunk.value));
  }
  const raw=Buffer.concat(chunks);
  const signature=createHmac("sha256",secret).update(parts[1]+".").update(raw).digest();
  if(!timingSafeEqual(signature,Buffer.from(parts[2],"hex")))throw new ApiError("Invalid notification.",401);
  let event;
  try{event=JSON.parse(raw.toString("utf8"));}catch{throw new ApiError("Invalid JSON.");}
  if(!event||typeof event.id!=="string"||!/^evt_[\w-]{1,128}$/.test(event.id))throw new ApiError("Invalid event.");
  const object=event.data?.object;
  const ended=event.type==="access.ended";
  const removed=event.type==="real.training.deleted";
  if(!ended&&!removed&&!["real.training.created","real.training.updated"].includes(event.type))return "ignored";
  if(!object||(!removed && (typeof object.user!=="string"||!ownerId.test(object.user)))||(!ended&&(typeof object.id!=="string"||!activity.test(object.id))))
    throw new ApiError("Missing event identity.");
  // Persist a hash only. Never log or retain provider payloads, locations, files or notes.
  const eventId=hash(event.id);
  return prisma.$transaction(async db=>{
    const inserted=await db.webhookEvent.createMany({data:[{provider:"nolio",eventId}],skipDuplicates:true});
    if(!inserted.count)return "duplicate";
    if(removed){
      const key=hash(object.id);
      await db.nolioObservation.deleteMany({where:{key}});
      await db.syncJob.updateMany({where:{kind:"nolio_result",dedupeKey:{startsWith:"nolio-result:"+key+":"}},
        data:{payload:"{}",status:"cancelled",leaseToken:null,leasedUntil:null}});
      return "removed";
    }
    const links=await db.connector.findMany({where:{provider:"nolio",externalRef:object.user,status:"connected"},take:2});
    if(links.length!==1)return "ignored";
    const link=links[0], userId=link.userId;
    if(ended){
      await endNolioAccess(db,userId);
      return "revoked";
    }
    if(!enabled()||!mayRead(link.scope))return "ignored";
    const key=hash(object.id),dedupeKey="nolio-result:"+key+":"+eventId;
    await db.syncJob.create({data:{userId,kind:"nolio_result",dedupeKey,
      payload:JSON.stringify({dedupeKey,ownerHash:hash(object.user),ref:encryptSecret(object.id)})}});
    return "queued";
  },{isolationLevel:"Serializable"});
}

export async function readNolioResult(userId:string,payload:{ref?:string;ownerHash?:string;dedupeKey?:string}){
  if(!enabled()||!payload.ref||!payload.dedupeKey)return;
  const link=await prisma.connector.findUnique({where:{userId_provider:{userId,provider:"nolio"}}});
  if(link?.status!=="connected"||!mayRead(link.scope)||!link.externalRef||hash(link.externalRef)!==payload.ownerHash)return;
  const id=decryptSecret(payload.ref);
  if(!activity.test(id))throw new ApiError("Invalid provider result.");
  const {token,owner,scope}=await nolioAuthorization(userId);
  if(owner!==link.externalRef||!mayRead(scope))return;
  const row=await nolioRequest(token,"real/trainings/"+id+"/");
  if(row.user!==owner||row.id!==id||typeof row.date_start!=="string")throw new ApiError("Result identity mismatch.",409);
  const day=row.date_start;
  localDate(day,"UTC");
  // Keep third-party data outside the workout/AI pipeline. Restricted fields stay unknown.
  const restricted=!!row.restriction || typeof row.source!=="string" || !row.source || /strava/i.test(row.source);
  const result={day,source:restricted?null:row.source,restricted,
    seconds:restricted?null:seconds(row.total_duration??row.duration),
    meters:restricted?null:meters(row.total_distance??row.distance),
    rpe:!restricted&&Number.isInteger(row.debrief?.rpe)&&row.debrief.rpe>=1&&row.debrief.rpe<=10?row.debrief.rpe:null};
  await prisma.$transaction(async db=>{
    const job=await db.syncJob.findFirst({where:{userId,dedupeKey:payload.dedupeKey,kind:"nolio_result",status:"running"}});
    const active=await db.connector.findFirst({where:{id:link.id,userId,externalRef:owner,status:"connected"}});
    if(!job||!active||!mayRead(active.scope)||job.createdAt.getTime()+retention<=Date.now())return;
    const match=remoteId.test(row.planned)?await db.workout.findFirst({where:{userId,nolioRemoteId:row.planned},
      select:{id:true,date:true,user:{select:{timezone:true}}}}):null;
    const sessionId=match&&dateKey(match.date,match.user.timezone)===day?match.id:null;
    const key=hash(id);
    const data={userId,ownerHash:hash(owner),day,sessionId,observedAt:new Date(),
      expiresAt:new Date(job.createdAt.getTime()+retention),encrypted:encryptSecret(JSON.stringify(result))};
    const prior=await db.nolioObservation.findUnique({where:{key}});
    if(prior&&(prior.userId!==userId||prior.ownerHash!==data.ownerHash))throw new ApiError("Review provider identity.",409);
    if(!prior||prior.expiresAt<=data.expiresAt)
      await db.nolioObservation.upsert({where:{key},create:{key,...data},update:data});
    await db.syncJob.update({where:{id:job.id},data:{payload:"{}"}});
  },{isolationLevel:"Serializable"});
}

export async function resultsForReview(userId:string,owner:string,day:string,end:string){
  if(!enabled())return [];
  const link=await prisma.connector.findFirst({where:{userId,provider:"nolio",externalRef:owner,status:"connected"}});
  if(!link||!mayRead(link.scope))return [];
  const rows=await prisma.nolioObservation.findMany({where:{userId,ownerHash:hash(owner),day:{gte:day,lt:end},
    expiresAt:{gt:new Date()}},orderBy:{day:"asc"}});
  return rows.map(r=>({...JSON.parse(decryptSecret(r.encrypted)),sessionId:r.sessionId,observedAt:r.observedAt}));
}
export async function expireNolioResults() {
  const now=new Date();
  await prisma.nolioObservation.deleteMany({where:{expiresAt:{lte:now}}});
  await prisma.syncJob.updateMany({where:{kind:"nolio_result",createdAt:{lte:new Date(now.getTime()-retention)},payload:{not:"{}"}},
    data:{payload:"{}",status:"expired",leaseToken:null,leasedUntil:null}});
}

export async function endNolioAccess(db:Prisma.TransactionClient,userId:string){
  await db.connector.updateMany({where:{provider:"nolio",userId},data:{status:"disconnected",tokenEnc:null,refreshEnc:null,
    externalRef:null,scope:null,lastError:null,syncStartedAt:null,nolioPublishing:null,expiresAt:null,lastSyncCount:null,lastSyncAt:null}});
  await db.syncJob.updateMany({where:{userId,kind:{in:["nolio_revision","nolio_result"]}},
    data:{status:"cancelled",payload:"{}",leaseToken:null,leasedUntil:null}});
  await db.nolioObservation.deleteMany({where:{userId}});
  await db.auditLog.create({data:{actorId:userId,subjectId:userId,action:"nolio.access_ended",
    note:"Access ended. Provider-derived plan history requires retention review."}});
}
