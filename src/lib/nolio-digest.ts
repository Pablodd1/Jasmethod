import { createHash } from "node:crypto";
import { formatInTimeZone } from "date-fns-tz";
import { addDaysKey, dateKey } from "./dates";
import { bridgeDay, type BridgeWorkout } from "./nolio-bridge";
import { prisma } from "./db";

type Channel = "telegram" | "email";
const zone = "America/New_York";
export function bridgeWindow(now:Date, pref:{timezone:string;minuteOfDay:number;eveningPreview?:boolean}) {
  if(pref.timezone!==zone) return null;
  const day = dateKey(now,zone);
  const [h,m] = formatInTimeZone(now,zone,"HH:mm").split(":").map(Number);
  if(m>=15) return null;
  if(h===18 && pref.eveningPreview) return {day:addDaysKey(day,1),slot:"evening"};
  if(h===4 && pref.minuteOfDay===240) return {day,slot:"morning"};
  return null;
}
export function digestContent(rows:BridgeWorkout[],day:string,origin:string,es:boolean) {
  const link = origin + "/today?day=" + day;
  const subject = "JMM · " + day + (es?" · Entrenamiento":" · Training");
  const body = rows.map(w=>[w.name,w.header,w.description,...w.links,
    ...w.steps.map((s,i)=>(i+1)+". "+s.text)].join("\n")).join("\n\n");
  const text = subject+"\n"+link+"\n\n"+body;
  const escape = (s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
  return {subject,text,html:'<a href="'+escape(link)+'">'+escape(subject)+'</a><pre style="white-space:pre-wrap">'+escape(body)+'</pre>',
    short:[subject,link,...rows.map(w=>w.name)].join("\n")};
}
type Receipt = {status:string;receiptId?:string|null};
type Delivery = {
  user:{id:string;timezone:string;language:string}; channel:Channel; window:{day:string;slot:string};
  origin:string; recipient:string; allowed:()=>Promise<boolean>;
  send:(message:ReturnType<typeof digestContent>)=>Promise<Receipt>;
};
const hash = (data:unknown)=>createHash("sha256").update(JSON.stringify(data)).digest("hex");
export async function deliverBridge(input:Delivery, store=prisma.manualWorkoutEmailOutbox, read=bridgeDay) {
  const {day,slot} = input.window;
  const userId = input.user.id;
  const kind = "bridge-"+input.channel+"-"+slot;
  const dedupeKey = hash([userId,day,kind]);
  if(await store.findUnique({where:{dedupeKey}})) return "duplicate";
  const rows = await read(input.user,day);
  if(!rows.length) return "empty";
  const revision = hash(rows);
  const message = digestContent(rows,day,input.origin,input.user.language.startsWith("es"));
  if(hash(await read(input.user,day))!==revision || !await input.allowed()) return "held";
  // Unique insert wins even across overlapping cron runs. An interrupted send is never replayed.
  const row = await store.create({data:{userId,kind,revision,dedupeKey,sessionId:"bridge:"+day,
    recipient:input.channel==="email"?input.recipient:"telegram",status:"sending",attemptedAt:new Date()}});
  const receipt:Receipt = await input.send(message).catch(()=>({status:"unknown"}));
  const status = receipt.status==="sent" ? "accepted" : receipt.status;
  await store.update({where:{id:row.id},data:{status,receiptId:receipt.receiptId,acceptedAt:status==="accepted"?new Date():null}});
  return status;
}