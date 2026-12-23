import test from "node:test";
import assert from "node:assert/strict";
import type { Workout } from "@prisma/client";
import type { CanonicalSession } from "./canonical-session";
import { buildNolioEveningPreview } from "./nolio-evening-preview";
import { reviewedPlan } from "./nolio-reconciliation";
import { manualWorkoutEmail } from "./manual-workout-email-template";

function fixture() {
  const remote = {id:"ptrn_123",revision:"remote-rev",athletes:["usr_123"],date_start:"2026-12-24",time:"08:00",name:"Private title",description:"PRIVATE medical notes",has_structured_workout:true,duration:{unit:"s",value:1800},workout:[
    {kind:"step",intensity:"warmup",duration:{unit:"s",value:600},targets:[{type:"rpe",rpe:3}],comment:"PRIVATE exercise detail"},
    {kind:"step",intensity:"work",duration:{unit:"s",value:900},targets:[{type:"rpe",rpe:6}],comment:"PRIVATE exercise detail"},
    {kind:"step",intensity:"cooldown",duration:{unit:"s",value:300},targets:[{type:"rpe",rpe:2}],comment:"PRIVATE exercise detail"},
  ]};
  const plan = reviewedPlan(remote,"run","endurance");
  const prescription={...plan,verdict:"planned",planningStatus:"provisional",reviewedImport:true};
  const workout={id:"session-1",userId:"athlete-1",date:new Date("2026-12-24T05:00:00Z"),planned:true,completed:false,approved:false,feedbackStatus:null,source:"nolio-planned",nolioRemoteId:remote.id,nolioReceipt:null,deliveryId:null,sport:"run",type:"endurance",durationMin:30,startTime:"08:00",originalPlan:JSON.stringify({...plan,bindingRevision:remote.revision}),prescription:JSON.stringify(prescription)} as Workout;
  const session={id:workout.id,athleteId:workout.userId,dateLocal:"2026-12-24",timezone:"America/New_York",verdict:"blocked"} as CanonicalSession;
  return {userId:workout.userId,workout,session,now:new Date("2026-12-23T23:00:00Z"),language:"en" as const,owner:"usr_123",identity:{id:"usr_123",timezone:session.timezone},remote,binding:{actorId:"coach-1",after:JSON.stringify({providerRevision:remote.revision,session:prescription})}};
}

test("an individually reviewed, exact Nolio plan produces next-day display blocks and no private prose",()=>{
  for (const language of ["en","es"] as const) {
    const result=buildNolioEveningPreview({...fixture(),language});
    assert.ok(result);
    assert.equal(result.graphic.reduce((total,step)=>total+step.seconds,0),1800);
    assert.match(result.preview.steps![1],/15 min.*RPE 6\/10/);
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE|Private title/);
    const email=manualWorkoutEmail({language,kind:"held",dateLabel:"2026-12-24",revision:"abc",workoutUrl:"https://app.example.invalid/daily",settingsUrl:"https://app.example.invalid/settings",heldPreview:result.preview,eveningPreview:true,nolioPlannedGraphic:true});
    assert.match(email.html,/cid:planned-nolio-profile@jmm/);
    assert.match(email.text,language==="en"?/not cleared to execute/:/no autorizado para ejecutar/);
    assert.doesNotMatch(email.text,/Garmin\/NewFiles|workout FIT file.*attached|PRIVATE/);
  }
});

test("Nolio evening readback fails closed on wrong time, identity, binding revision, structure, approval provenance and completion",()=>{
  const edits:Array<(x:ReturnType<typeof fixture>)=>void>=[
    x=>{x.now=new Date("2026-12-23T22:59:59Z")},x=>{x.now=new Date("2026-12-24T05:00:00Z")},
    x=>{x.remote.athletes=["usr_other"]},x=>{x.identity.id="usr_other"},x=>{x.identity.timezone="UTC"},
    x=>{x.remote.revision="changed"},x=>{x.remote.date_start="2026-12-25"},x=>{x.remote.has_structured_workout=false},
    x=>{x.remote.workout[1].targets[0].rpe=9},x=>{x.binding.after="{}"},x=>{x.binding.actorId=""},
    x=>{x.workout.prescription=JSON.stringify({verdict:"planned",reviewedImport:false})},x=>{x.workout.userId="other"},
    x=>{x.workout.completed=true},x=>{x.workout.actualDurationMin=10},x=>{x.workout.nolioReceipt="{}"},x=>{x.workout.deliveryId="other-bridge"},
  ];
  for(const edit of edits){const x=fixture();edit(x);assert.equal(buildNolioEveningPreview(x),null,edit.toString());}
});
