import { getCurrentUser } from "@/lib/auth";
import { bridgeSnapshot, onBridge } from "@/lib/nolio-bridge";
import { dateKey } from "@/lib/dates";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !onBridge(user.id)) return new Response(null,{status:403});
  const day = new URL(req.url).searchParams.get("day") || dateKey(new Date(),user.timezone);
  try {
    const snapshot = await bridgeSnapshot(user,day,undefined,true,{calendarView:true});
    return Response.json({day,...snapshot, userId:user.id},{headers:{"Cache-Control":"private, no-store"}});
  } catch {
    return new Response(null,{status:503});
  }
}
