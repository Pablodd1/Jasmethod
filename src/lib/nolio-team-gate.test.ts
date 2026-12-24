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
    process.env.VERCEL_ENV="preview";
    delete process.env.TOKEN_ENCRYPTION_KEY;
    assert.equal(calendarPilot("owner"),false);
  }finally{process.env=initial;}
});