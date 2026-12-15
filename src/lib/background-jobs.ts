import { randomUUID } from 'node:crypto';
import { prisma } from './db';
import { requireStravaConnector } from './capabilities';
import { isStravaPrivacyEvent } from './strava-privacy-event';
export async function enqueueSyncJob(userId: string, kind: 'sync'|'strava'|'whoop'|'intervals', dedupeKey: string, payload: unknown) {
  if((kind==='strava'&&!isStravaPrivacyEvent(payload))||(kind==='sync'&&payload&&typeof payload==='object'&&'provider' in payload&&payload.provider==='strava')) requireStravaConnector();
  return prisma.syncJob.upsert({where:{dedupeKey},update:{},create:{userId,kind,dedupeKey,payload:JSON.stringify(payload)}});
}
export async function processSyncJob(job: { userId:string;kind:string;payload:string }) {
  const payload=JSON.parse(job.payload);
  // Recheck already queued work after a capability is switched off. No provider
  // call may occur just because the job predates the gate. Narrow privacy
  // events remain available without provider fetches, including after disconnect.
  if((job.kind==='strava'&&!isStravaPrivacyEvent(payload))||(job.kind==='sync'&&payload.provider==='strava')) requireStravaConnector();
  if(job.kind==='sync') {
    const {syncUserConnectors}=await import('./sync');
    if(!['oura','whoop','strava','google_cal','intervals'].includes(payload.provider)) throw new Error('Unsupported provider');
    const result=await syncUserConnectors(job.userId,payload.provider);
    if(result.results.some(r=>!r.ok)) throw Object.assign(new Error('Provider reconciliation failed'),{retryAfterMs:Math.max(0,...result.results.filter(r=>!r.ok).map(r=>r.retryAfterMs||0))});
  } else if(job.kind==='nolio_result') {
    const { readNolioResult } = await import("./nolio-results");
    await readNolioResult(job.userId,payload);
  } else if(job.kind==='nolio_revision') {
    const { reconcileNolioRevision } = await import("./nolio-publish");
    await reconcileNolioRevision(job.userId, payload.workoutId, payload.revision);
  } else if(job.kind==='intervals') {
    const {processIntervalsEvent}=await import('./intervals-ingest');
    await processIntervalsEvent(job.userId,payload);
  } else if(job.kind==='whoop'||job.kind==='strava') {
    const worker=job.kind==='whoop'?await import('./worker-whoop'):await import('./worker-strava');
    const response=await worker.processVerifiedEvent(new Request('http://localhost/internal-event',{method:'POST',body:JSON.stringify(payload)}),job.userId);
    if(!response.ok) throw new Error('Provider event failed');
  } else throw new Error('Unsupported job');
}
// Injection is only a test seam; the HTTP endpoint always uses the real processor.
export async function runSyncJobs(limit=4, process=processSyncJob) {
  const now=new Date();
  const kind={in:['sync','strava','whoop','intervals','nolio_revision','nolio_result']};
  await prisma.syncJob.updateMany({where:{kind,status:'running',leasedUntil:{lt:now},attempts:{lt:5}},data:{status:'pending',leaseToken:null,leasedUntil:null}});
  await prisma.syncJob.updateMany({where:{kind,status:'running',leasedUntil:{lt:now},attempts:{gte:5}},data:{status:'failed',leaseToken:null,leasedUntil:null,lastError:'Repeated interrupted processing; operator review required.'}});
  const jobs=await prisma.syncJob.findMany({where:{kind,status:'pending',availableAt:{lte:now}},orderBy:{availableAt:'asc'},take:Math.max(1,Math.min(20,limit))});
  return Promise.all(jobs.map(async job=>{
    const token=randomUUID();
    const claim=await prisma.syncJob.updateMany({where:{id:job.id,status:'pending'},data:{status:'running',leaseToken:token,attempts:{increment:1},leasedUntil:new Date(Date.now()+15*60000)}});
    if(!claim.count)return {id:job.id,status:'claimed_elsewhere'};
    try {
      await process(job);
      const done=await prisma.syncJob.updateMany({where:{id:job.id,status:'running',leaseToken:token},data:{status:'done',leaseToken:null,leasedUntil:null,lastError:null}});
      return {id:job.id,status:done.count?'done':'lease_lost'};
    } catch (error) {
      const status=job.attempts+1>=5?'failed':'pending';
      const directed=error&&typeof error==='object'&&'retryAfterMs' in error&&typeof error.retryAfterMs==='number'&&Number.isFinite(error.retryAfterMs)?Math.min(86400000,Math.max(0,error.retryAfterMs)):0;
      const result=await prisma.syncJob.updateMany({where:{id:job.id,status:'running',leaseToken:token},data:{status,leaseToken:null,leasedUntil:null,availableAt:new Date(Date.now()+Math.max(directed,Math.min(3600000,30000*2**job.attempts))),lastError:'Processing failed; inspect connector status. Reconnect if authorization expired.'}});
      return {id:job.id,status:result.count?(status==='pending'?'retrying':'failed'):'lease_lost'};
    }
  }));
}
