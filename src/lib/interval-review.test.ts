import test from "node:test";
import assert from "node:assert/strict";
import { recoveryMode, reviewOption, summarize, type Segment, type Observation } from "./interval-review";

const work:Segment={sport:"Running",role:"work",meters:800,seconds:null,target:"150–155 bpm"};
const recovery:Segment={sport:"Running",role:"recovery",meters:null,seconds:90,target:"Z1",mode:"choice"};
const reps=[work,recovery,work];
const observation:Observation={day:"2026-01-01",hits:1,rpe:7,feedback:"short",values:[205,210]};
const history=[observation,{...observation,day:"2026-01-08"}];

test("recovery movement needs a compatible sport and an explicit cue",()=>{
  assert.equal(recoveryMode("Running","Trote muy suave o descanso de pie"),"choice");
  assert.equal(recoveryMode("Running","easy jog"),"jog");
  assert.equal(recoveryMode("Running","walk"),"walk");
  assert.equal(recoveryMode("Running","controlled float"),"float");
  assert.equal(recoveryMode("Running","standing rest"),"passive");
  assert.equal(recoveryMode("Cycling - Road","easy spin"),"pedal");
  for(const sport of ["Swimming","Strength","Brick","Cycling - Road",""])assert.equal(recoveryMode(sport,"easy jog"),"unknown");
  for(const cue of ["","Z1","rest","no easy jog","walk or easy jog","easy spin"])assert.equal(recoveryMode("Running",cue),"unknown");
});
test("manual observations preserve missing splits and exclude invalid evidence",()=>{
  assert.deepEqual(summarize(observation,2),{missed:1,spread:5});
  assert.deepEqual(summarize({...observation,values:[]},2),{missed:1,spread:null});
  for(const change of [{values:[0,10]},{values:[NaN]},{day:"2026-02-30"},{hits:3},{rpe:0}])
    assert.equal(summarize({...observation,...change},2),null);
});
test("only repeated quality misses permit discussion of an already approved choice",()=>{
  const check=(rows=history,intent="quality",plan=reps)=>reviewOption(plan,intent,rows,"2026-01-10");
  const original=JSON.stringify(reps);
  assert.equal(check(),"discuss-approved-standing-option");
  assert.equal(JSON.stringify(reps),original);
  for(const intent of ["density","unknown","threshold"])assert.equal(check(history,intent),null);
  for(const rows of [[],[observation],[observation,observation],history.map(x=>({...x,hits:2})),
    history.map(x=>({...x,feedback:"ok" as const})),[observation,{...observation,day:"2027-01-01"}]])assert.equal(check(rows),null);
  for(const change of [{seconds:null},{mode:"jog" as const},{sport:"Swimming"},{target:null}])
    assert.equal(check(history,"quality",[work,{...recovery,...change},work]),null);
});
