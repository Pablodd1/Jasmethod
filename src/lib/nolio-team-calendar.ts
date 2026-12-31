import { ApiError } from "./access";
import { encryptSecret } from "./crypto";
import { prisma } from "./db";
import { nolioExchange } from "./nolio-oauth";
import { teamConfig } from "./nolio-team-read";

import { calendarOwner,calendarPilot,calendarScope,teamResults } from "./nolio-team-gate";

export async function connectCalendar(userId:string,state:string,code:string,results=false) {
  const cfg = teamConfig();
  if(!cfg || !calendarPilot(userId) || (results && !teamResults(userId))) throw new ApiError("Calendar unavailable.",403);
  const token = await nolioExchange(cfg,code,state,true,results);
  const owner = token.athlete.id;
  if(owner !== calendarOwner() || !calendarScope(token.scope, results) ||
     !token.refresh_token || !Number.isFinite(token.expires_in) || token.expires_in<=0)
    throw new ApiError("Check the Nolio account, calendar permissions and token expiry.",403);
  const data = {status:"connected",externalRef:owner,scope:token.scope,
    tokenEnc:encryptSecret(token.access_token),refreshEnc:token.refresh_token?encryptSecret(token.refresh_token):null,
    expiresAt:new Date(Date.now()+token.expires_in*1000),lastError:null};
  const provider="nolio";
  await prisma.$transaction(async tx=>{
    const conflict=await tx.connector.findFirst({where:{provider,OR:[
      {externalRef:owner,userId:{not:userId}},
      {userId,externalRef:{not:owner}},{userId,nolioPublishing:{not:null}}
    ]}});
    if(conflict)throw new ApiError("Review existing connection before continuing.",409);
    await tx.connector.upsert({where:{userId_provider:{userId,provider}},create:{userId,provider,...data},update:data});
  },{isolationLevel:"Serializable"});
}