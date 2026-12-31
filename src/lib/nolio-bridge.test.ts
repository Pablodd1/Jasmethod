import { nolioAuthUrl, nolioExchange } from "./nolio-oauth";
import test from "node:test";
import assert from "node:assert/strict";
import { bridgeDay, bridgeSnapshot } from "./nolio-bridge";
import { bridgeWindow, deliverBridge, digestContent } from "./nolio-digest";

const user = {id:"fixture",timezone:"America/New_York",language:"es"};
const day = "2027-01-09";
function fixture(zone=user.timezone) {
  const row = {id:"ptrn_42",group:"fixture-group",athletes:["other","owner"],revision:"one",
    name:"Series <control>",date_start:day,sport:"run",description:"Movilidad y progresivos",
    duration:{value:2580,unit:"s"},distance:{value:3.2,unit:"km"},has_structured_workout:true,
    workout:[{kind:"step",distance:{value:400,unit:"m"},targets:[{type:"raw",value:"4:10",unit:"/km"}]},
      {kind:"step",duration:{value:90,unit:"s"},intensity:"rest",targets:[{type:"no_target"}],lap_advance:true}]};
  const auth = {owner:"owner",scope:"planned:read settings:read",token:"fictional",publishing:null};
  const state = {actualReads:0,restricted:false,rows:[row,row,{...row,id:"ptrn_88",athletes:["other"]}],detail:row,auth,more:false};
  const api = {auth:async()=>auth,read:async(_:string,path:string)=>{
    if(path.startsWith("real/")){
      state.actualReads++;
      return {has_more:false,data:[{id:"trn_1",user:"owner",date_start:state.detail.date_start,planned:row.id,source:"garmin",restriction:state.restricted,duration:{value:120,unit:"s"}}]};
    }
    if(path==="me/") return {id:"owner",timezone:zone};
    if(path.startsWith("settings/")) return {has_more:false,data:[{name:"Carrera",sport:"run"}]};
    if(path.startsWith("planned/trainings/?")) return {has_more:state.more,data:state.rows.filter(r=>path.includes("date_from="+r.date_start))};
    if(path.startsWith("planned/trainings/ptrn_43/")) return state.rows.find(r=>r.id==="ptrn_43")!;
    assert.match(path,/^planned\/trainings\/ptrn_42\//);
    return state.detail;
  }};
  return {state,api,read:(d=day)=>bridgeDay(user,d,api),review:()=>bridgeDay(user,state.detail.date_start,api,true),
    calendar:()=>bridgeDay(user,day,api,true,{calendarView:true})};
}
test("calendar keeps both floating dayparts in order without relaxing delivery checks",async()=>{
  const f=fixture("America/Chicago");
  Object.assign(f.state.detail,{time:null,moment:"evening"});
  const morning = {...f.state.detail,id:"ptrn_43",moment:"morning"};
  f.state.rows.push(morning);
  const cards=await f.calendar();
  assert.deepEqual(cards.map(c=>c.id),["ptrn_43","ptrn_42"]);
  assert.match(cards[0].header,/morning/);
  assert.match(cards[1].header,/evening/);
  await assert.rejects(f.read());
  Object.assign(f.state.detail,{time:"23:30"});
  await assert.rejects(f.calendar());
  Object.assign(f.state.detail,{time:null,moment:"unknown"});
  await assert.rejects(f.calendar());
});
test("floating dates survive a timezone mismatch, timed or ambiguous rows do not",async()=>{
  const f=fixture("America/Chicago");
  await assert.rejects(f.read());
  Object.assign(f.state.detail,{time:null,moment:null});
  assert.ok((await f.read())[0].header.startsWith(day));
  f.state.detail={...f.state.detail};
  Object.assign(f.state.detail,{time:"23:30"});
  await assert.rejects(f.read());
  Object.assign(f.state.detail,{time:null});
  Object.assign(f.state.rows[0],{moment:"morning"});
  await assert.rejects(f.read());
});
test("read-only exchange requires read scopes without a publishing grant",async()=>{
  const cfg={clientId:"fixture",clientSecret:"fixture",redirectUri:"https://example.invalid/callback"};
  const grants=new URL(nolioAuthUrl(cfg,"state",true)).searchParams.get("scope")!;
  assert.ok(!grants.includes(":write") && grants.includes("planned:read"));
  const original=globalThis.fetch;
  let scope="settings:read";
  globalThis.fetch=async url=>Response.json(String(url).endsWith("/me/")?{id:"usr_fixture"}:{access_token:"fixture",scope});
  try{
    await assert.rejects(nolioExchange(cfg,"code","state",true),/permissions/);
    scope=grants;
    assert.equal((await nolioExchange(cfg,"code","state",true)).athlete.id,"usr_fixture");
  }finally{globalThis.fetch=original;}
});
test("only explicit results consent and an unrestricted owner match can show completed work",async()=>{
  const prev=process.env.ENABLE_NOLIO_RESULTS;
  process.env.ENABLE_NOLIO_RESULTS="true";
  try {
    const {state,review}=fixture();
    state.detail.date_start="2020-01-09";
    assert.equal((await review())[0].actual,undefined);
    assert.equal(state.actualReads,0);
    state.auth.scope+=" real:read";
    state.restricted=true;
    assert.equal((await review())[0].actual,undefined);
    state.restricted=false;
    assert.match((await review())[0].actual!,/Garmin/);
  } finally {if(prev===undefined)delete process.env.ENABLE_NOLIO_RESULTS;else process.env.ENABLE_NOLIO_RESULTS=prev;}
});
test("group scoped read, revision, reschedule and deletion never merge a generated plan",async()=>{
  const {state,read}=fixture();
  const rows=await read();
  assert.equal(rows.length,1);
  assert.doesNotMatch(JSON.stringify(rows),/other|owner/);
  assert.match(rows[0].header,/43:00 min · 3.2 km/);
  assert.match(rows[0].steps[1].text,/1:30 min · — · LAP/);
  state.detail.revision="two";
  state.detail.name="Revised";
  assert.equal((await read())[0].name,"Revised");
  state.detail.date_start="2027-01-10";
  assert.deepEqual(await read(),[]);
  assert.equal((await read("2027-01-10")).length,1);
  state.rows=[];
  assert.deepEqual(await read("2027-01-10"),[]);
});
test("fail closed on partial access, conflicting list or detail and wrong member",async()=>{
  for(const change of ["scope","revision","conflict","member","page","step"]) {
    const {state,read}=fixture();
    if(change==="scope") state.auth.scope="settings:read";
    if(change==="revision") state.detail={...state.detail,revision:"two"};
    if(change==="conflict") state.rows.push({...state.detail,revision:"two"});
    if(change==="member") state.detail={...state.detail,athletes:["other"]};
    if(change==="page") state.more=true;
    if(change==="step") state.detail.workout=[];
    await assert.rejects(read());
  }
});
test("Miami 18:00 and 04:00 opt-ins, winter and daylight time",()=>{
  const pref={...user,minuteOfDay:240,eveningPreview:true};
  for(const [stamp,expected] of [["2027-01-08T23:00Z",day],["2027-01-09T09:00Z",day],
    ["2027-06-11T22:00Z","2027-06-12"],["2027-06-12T08:00Z","2027-06-12"]]){
    const at=new Date(stamp);
    assert.equal(bridgeWindow(at,pref)?.day,expected);
    assert.equal(bridgeWindow(at,{...pref,minuteOfDay:300,eveningPreview:false}),null);
    assert.equal(bridgeWindow(new Date(+at-1),pref),null);
    assert.equal(bridgeWindow(new Date(+at+900000),pref),null);
  }
});
test("synthetic calendar to email, escaped steps, doubles, ambiguous send and changed revision",async()=>{
  const {read}=fixture();
  const rows=await read();
  const origin="https://example.invalid";
  const msg=digestContent([...rows,{...rows[0],id:"second",name:"PM"}],day,origin,true);
  assert.match(msg.html,/&lt;control&gt;/);
  assert.match(msg.text,/400 m · 4:10 \/km/);
  assert.match(msg.text,/PM/);
  assert.ok(msg.text.includes(origin+"/today?day="+day));
  let key="",calls=0;
  const store={findUnique:async()=>key||null,create:async({data}:any)=>({id:key=data.dedupeKey}),update:async()=>({})} as any;
  const input={user,origin,channel:"email" as const,recipient:"test@example.invalid",window:{day,slot:"evening"},
    allowed:async()=>true, send:async()=>{calls++;throw Error("timeout");}};
  let pass=0;
  assert.equal(await deliverBridge(input,store,async()=>++pass===1?rows:[]),"held");
  assert.equal(await deliverBridge(input,store,()=>read()),"unknown");
  assert.equal(await deliverBridge(input,store,()=>read()),"duplicate");
  assert.equal(calls,1);
});

test("team results require owner consent, preserve unmatched runs and reject duplicate evidence",async()=>{
  const prev=process.env;
  try {
    process.env={...prev,VERCEL_ENV:"preview",TOKEN_ENCRYPTION_KEY:"fixture",JMM_NOLIO_PREVIEW_OWNER:"usr_fixture",
      JMM_NOLIO_BRIDGE_IDS:user.id,NOLIO_CLIENT_ID:"",ENABLE_NOLIO_RESULTS:"false",JMM_NOLIO_TEAM_RESULTS:"true"};
    const {state,api}=fixture();
    const date=state.detail.date_start="2020-01-09";
    const snapshot=()=>bridgeSnapshot(user,date,api,true);
    assert.equal((await snapshot()).review.status,"consent");
    assert.equal(state.actualReads,0);
    state.auth.scope+=" real:read";
    const read=api.read;
    let duplicate=false;
    api.read=async(token,path)=>{
      const page=await read(token,path);
      if(!("data" in page) || !Array.isArray(page.data))return page;
      if(path.startsWith("real/")){
        Object.assign(page.data[0],{planned:null});
        if(duplicate)Object.assign(page,{data:[...page.data,...page.data]});
      }
      return page;
    };
    const check=await snapshot();
    assert.equal(check.sessions[0].actual,undefined);
    assert.deepEqual(check.review.separate,["Garmin · 2:00 min"]);
    state.rows=[];
    assert.equal((await snapshot()).review.separate.length,1);
    duplicate=true;
    assert.deepEqual((await snapshot()).review,{status:"unavailable",separate:[]});
    process.env.JMM_NOLIO_BRIDGE_IDS="other";
    assert.equal((await snapshot()).review.status,"off");
  } finally {process.env=prev;}
});

test("calendar results use an exact read-only grant distinct from the original calendar", async()=>{
  const cfg={clientId:"fixture",clientSecret:"fixture",redirectUri:"https://example.invalid/callback"};
  const scopes=(results:boolean)=>new URL(nolioAuthUrl(cfg,"state",true,results)).searchParams.get("scope");
  assert.equal(scopes(false),"planned:read settings:read");
  assert.equal(scopes(true),"planned:read real:read settings:read");
  const original=globalThis.fetch;
  try {
    for(const scope of [scopes(false),scopes(true)+" planned:write",scopes(true)+" metrics:read",scopes(true)]){
      globalThis.fetch=async url=>Response.json(String(url).endsWith("/me/")?{id:"usr_fixture"}:{access_token:"fixture",scope});
      const exchange=nolioExchange(cfg,"code","state",true,true);
      if(scope===scopes(true)) assert.equal((await exchange).athlete.id,"usr_fixture");
      else await assert.rejects(exchange,/permissions/);
    }
  } finally {globalThis.fetch=original;}
});

test("recovery metadata preserves distances, zones, explicit movement and LAP without rewriting the step",async()=>{
  const {state,read}=fixture();
  Object.assign(state.detail.workout[0],{intensity:"work",distance:{value:0.8,unit:"km"}});
  Object.assign(state.detail.workout[1],{comment:"easy jog or standing rest",targets:[{type:"zone",stream:"heartrate",zone:1,resolved:{high:130,unit:"bpm"}}]});
  const original=JSON.stringify(state.detail);
  const [card]=await read();
  assert.equal(card.steps[0].segment?.meters,800);
  assert.equal(card.steps[1].segment?.role,"recovery");
  assert.equal(card.steps[1].segment?.seconds,90);
  assert.match(card.steps[1].segment?.target??"",/130 bpm/);
  assert.equal(card.steps[1].timed,false);
  assert.equal(JSON.stringify(state.detail),original);
});
