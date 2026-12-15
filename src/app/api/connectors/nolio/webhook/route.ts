import {ApiError} from "@/lib/access";
import {receiveNolioEvent} from "@/lib/nolio-results";
export const dynamic="force-dynamic";
export async function POST(req:Request) {
  try {
    const status=await receiveNolioEvent(req);
    return Response.json({status},{status:status==="queued"?202:200});
  } catch(error) {
    return Response.json({error:"Notification unavailable."},{status:error instanceof ApiError?error.status:503});
  }
}
