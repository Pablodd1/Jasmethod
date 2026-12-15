import {ApiError, canCoach, errorResponse, trainingAccess} from "@/lib/access";
import {appMutationOriginAllowed} from "@/lib/request-origin";
import {requireNolioAssignment} from "@/lib/nolio-contract";
import {compareWeek, reconcilePlan} from "@/lib/nolio-reconciliation";
import {dateKey} from "@/lib/dates";
import {readStructureEditBody} from "@/lib/sport-structure-edit";

export const dynamic="force-dynamic";
const response=(body:unknown)=>Response.json(body,{headers:{"Cache-Control":"private, no-store"}});
export async function GET(req:Request) {
  try {
    const {actor,athlete}=await trainingAccess(req);
    await requireNolioAssignment(actor.id,athlete.id);
    const day=new URL(req.url).searchParams.get("day")??dateKey(new Date(),athlete.timezone);
    const result=await compareWeek(athlete,day);
    return response({...result,canReview:canCoach(actor)});
  } catch(error){return errorResponse(error);}
}
export async function POST(req:Request) {
  try {
    if(!appMutationOriginAllowed(req))throw new ApiError("Same-origin request required.",403);
    const {actor,athlete}=await trainingAccess(req);
    if(!canCoach(actor))throw new ApiError("A coach must review this change.",403);
    await requireNolioAssignment(actor.id,athlete.id);
    let input;
    try {input=JSON.parse(await readStructureEditBody(req));} catch {throw new ApiError("Invalid review.");}
    if(!input||!["preview","bind"].includes(input.action))throw new ApiError("Preview the change first.");
    return response(await reconcilePlan(actor.id,athlete,input));
  } catch(error) {
    if(["P2034","P2002"].includes((error as {code?:string}).code??""))
      return errorResponse(new ApiError("This calendar or link changed. Compare again.",409));
    return errorResponse(error);
  }
}
