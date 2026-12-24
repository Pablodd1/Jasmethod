import test from "node:test";
import assert from "node:assert/strict";
import {calendarPilot,calendarScope} from "./nolio-team-gate";

test("Team calendar requires exact read grants and isolated preview enrollment",()=>{
  assert.ok(calendarScope("settings:read planned:read"));
  for(const scope of ["planned:read","planned:read settings:read planned:write","settings:read planned:read real:read",null])
    assert.equal(calendarScope(scope),false);
  const initial=process.env;
  try {
    process.env={...initial,VERCEL_ENV:"preview",TOKEN_ENCRYPTION_KEY:"fixture",
      JMM_NOLIO_BRIDGE_IDS:"owner",JMM_NOLIO_PREVIEW_OWNER:"usr_fixture",NOLIO_CLIENT_ID:"",ENABLE_NOLIO_RESULTS:"false"};
    assert.ok(calendarPilot("owner"));
    assert.equal(calendarPilot("other"),false);
    process.env.VERCEL_ENV="production";
    assert.equal(calendarPilot("owner"),false);
    Object.assign(process.env,{NEXT_PUBLIC_APP_URL:"https://jasmiamimethod.fit",NOLIO_TEAM_CLIENT_ID:"fixture",
      NOLIO_TEAM_CLIENT_SECRET:"fixture",JMM_NOLIO_PRODUCTION_OWNER:"usr_owner"});
    assert.equal(calendarPilot("owner"),false);
    delete process.env.JMM_NOLIO_PREVIEW_OWNER;
    assert.ok(calendarPilot("owner"));
    assert.equal(calendarPilot("other"),false);
    process.env.NEXT_PUBLIC_APP_URL="https://example.invalid";
    assert.equal(calendarPilot("owner"),false);
    process.env.VERCEL_ENV="preview";
    process.env.JMM_NOLIO_PREVIEW_OWNER="usr_fixture";
    delete process.env.TOKEN_ENCRYPTION_KEY;
    assert.equal(calendarPilot("owner"),false);
  }finally{process.env=initial;}
});