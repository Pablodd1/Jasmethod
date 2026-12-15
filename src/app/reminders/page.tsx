"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ProtectedPage } from "@/components/gate";
import { useAuth } from "@/components/auth";
import type { ReplyCandidate, MissingQuestion } from "@/lib/coaching-communication";
import { reminderBlockers } from "@/lib/reminder-readiness";
import {WorkoutEmailReadiness,isWorkoutEmailHealth,type WorkoutEmailHealth} from "@/components/workout-email-readiness";

type Preferences = { primaryChannel: string; paused: boolean; dailyPlan: boolean; sessionFeedback: boolean; feedbackAfterTraining?: boolean; missingData: boolean;
  timezone: string; minuteOfDay: number; quietStart: number; quietEnd: number; declinedOptional: string[]; consentVersion?: string | null;
  verifiedChatId?: string | null; verifiedActorId?: string | null; verifiedEmail?: string | null; verifiedAt?: string | null; verificationTransport?: string | null };
type Prompt = { transport: string; id: string; sessionId: string; purpose: string; observationDate: string; timezone: string; sourceRevision: string;
  status: string; replyStatus: string; error?: string | null; attempts: number; nextAttemptAt?: string | null; message: string;
  candidate: ReplyCandidate | null; questions: MissingQuestion[] };
const blank: Preferences = { primaryChannel: "app", paused: true, dailyPlan: false, sessionFeedback: false, missingData: false,
  timezone: "UTC", minuteOfDay: 1020, quietStart: 1260, quietEnd: 420, declinedOptional: [] };
const clockText = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const clockNumber = (value: string) => { const [h, m] = value.split(":").map(Number); return h * 60 + m; };
async function api(path: string, method = "GET", body?: unknown, signal?: AbortSignal) {
  const response = await fetch(path, { method, signal, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error || "Request failed"); return data;
}
function ReplyEditor({ prompt, es, disabled, onSubmit }: { prompt: Prompt; es: boolean; disabled: boolean; onSubmit: (prompt: Prompt, action: string, candidate?: ReplyCandidate) => void }) {
  const [answer, setAnswer] = useState<ReplyCandidate>(prompt.candidate!);
  const label = (en: string, spanish: string) => es ? spanish : en;
  return <section className="space-y-3 border-t pt-3" aria-label={label("Review answer", "Revisar respuesta")}>
    <p className="font-semibold">{label("Review and edit before saving", "Revisa y edita antes de guardar")}</p>
    <p>{label("Observation date", "Fecha observada")}: {prompt.observationDate} ({prompt.timezone}). {label("No training data changed yet.", "Todavía no se cambió ningún dato de entrenamiento.")}</p>
    <label className="block">{label("Outcome", "Resultado")}<select className="input" value={answer.status} onChange={e => setAnswer({ ...answer, status: e.target.value as ReplyCandidate["status"], ...(e.target.value === "skipped" ? { minutes: null, rpe: null, sport: null } : {}) })}>
      {[["completed", "Completed", "Completado"], ["partial", "Partial", "Parcial"], ["substituted", "Substituted", "Sustituido"], ["skipped", "Skipped", "Omitido"], ["unknown", "Unknown", "Desconocido"]].map(([value,en,sp]) => <option key={value} value={value}>{label(en,sp)}</option>)}
    </select></label>
    <div className="grid sm:grid-cols-2 gap-3">
      <label>{label("Actual minutes (blank = unknown)", "Minutos reales (vacío = desconocido)")}<input className="input" type="number" min={0} max={1440} value={answer.minutes ?? ""} onChange={e => setAnswer({ ...answer, minutes: e.target.value === "" ? null : Number(e.target.value) })}/></label>
      <label>{label("Session RPE (blank = unknown)", "RPE de la sesión (vacío = desconocido)")}<input className="input" type="number" min={1} max={10} value={answer.rpe ?? ""} onChange={e => setAnswer({ ...answer, rpe: e.target.value === "" ? null : Number(e.target.value) })}/></label>
    </div>
    <p className="text-sm">1 {label("very easy", "muy fácil")}, 3 {label("easy", "fácil")}, 5 {label("moderate", "moderado")}, 7 {label("hard", "duro")}, 9 {label("very hard", "muy duro")}, 10 {label("maximal", "máximo")}.</p>
    <label className="block">{label("Actual sport", "Deporte real")}<select className="input" value={answer.sport ?? ""} onChange={e => setAnswer({ ...answer, sport: e.target.value || null })}>
      <option value="">{label("Unknown", "Desconocido")}</option>{["run", "bike", "swim", "strength", "mobility", "recovery", "brick", "hyrox", "other"].map(s => <option key={s}>{s}</option>)}
    </select></label>
    {prompt.questions.filter(q => q.optional).map(q => <label key={q.key} className="flex gap-2"><input type="checkbox" checked={answer.declinedOptional.includes(q.key)} onChange={e => setAnswer({ ...answer, declinedOptional: e.target.checked ? [...answer.declinedOptional, q.key] : answer.declinedOptional.filter(k => k !== q.key) })}/>{label("Do not ask again for optional", "No volver a pedir este dato opcional")}: {q.key}</label>)}
    <p className="text-sm">{label("Symptoms and safety answers stay in the private check-in. Confirmed actuals require a new check-in before further training.", "Los síntomas y las respuestas de seguridad se registran en el chequeo privado. Después de confirmar, actualiza el chequeo antes de seguir entrenando.")}</p>
    <div className="flex gap-3"><button className="btn-primary" disabled={disabled} onClick={() => onSubmit(prompt, "confirm", answer)}>{label("Confirm these actuals", "Confirmar datos reales")}</button><button className="btn-secondary" disabled={disabled} onClick={() => onSubmit(prompt, "dismiss")}>{label("Dismiss", "Descartar")}</button></div>
  </section>;
}
export default function RemindersPage() {
  const {user}=useAuth();return <RemindersPageContent key={user?.id||"signed-out"}/>;
}
function RemindersPageContent() {
  const { user } = useAuth(); const es = user?.language === "es";
  const label = (en: string, spanish: string) => es ? spanish : en;
  const [prefs, setPrefs] = useState<Preferences>(blank), [enabled, setEnabled] = useState(false), [prompts, setPrompts] = useState<Prompt[]>([]);
  const [transport, setTransport] = useState("mock"), [consentVersion, setConsentVersion] = useState("mock-coaching-v1"), [pairingUrl, setPairingUrl] = useState<string | null>(null);
  const [workouts, setWorkouts] = useState<Array<{ id: string; title: string; date: string }>>([]);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false);
  const [reviewedConsent, setReviewedConsent] = useState(false);
  const [sessionId, setSessionId] = useState(""), [purpose, setPurpose] = useState("sessionFeedback"), [syntheticId, setSyntheticId] = useState("");
  const [outgoing, setOutgoing] = useState<{ prompt: Prompt; replyToken: string | null } | null>(null), [reply, setReply] = useState("");
  const [emailHealth,setEmailHealth]=useState<WorkoutEmailHealth|null>(null),[emailHealthUnavailable,setEmailHealthUnavailable]=useState(false);
  const loadEmailHealth=useCallback(async(signal?:AbortSignal)=>{
    try{const response=await api("/api/reminders/health","GET",undefined,signal);if(signal?.aborted)return;if(!isWorkoutEmailHealth(response.workoutEmail))throw Error("Invalid email health");setEmailHealth(response.workoutEmail);setEmailHealthUnavailable(false);}
    catch{if(!signal?.aborted){setEmailHealth(null);setEmailHealthUnavailable(true);}}
  },[]);
  const load = useCallback(async (signal?: AbortSignal) => {
    const [p, q, w] = await Promise.all([api("/api/coaching/preferences", "GET", undefined, signal), api("/api/coaching/prompts", "GET", undefined, signal), api("/api/workouts?days=14", "GET", undefined, signal)]);
    setPrefs(p.preferences); setEnabled(p.enabled); setTransport(p.transport); setConsentVersion(p.consentVersion); setPrompts(q.prompts); setWorkouts(w.workouts); setLoaded(true);
  }, []);
  useEffect(() => { if (!user) return; const controller = new AbortController(); load(controller.signal).catch(e => { if (!controller.signal.aborted) setError(e.message); }); return () => controller.abort(); }, [user, load]);
  useEffect(()=>{if(!user)return;const controller=new AbortController();void loadEmailHealth(controller.signal);return()=>controller.abort();},[user,loadEmailHealth]);
  async function action(work: () => Promise<void>) { setBusy(true); setError(""); setNotice(""); try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  async function save(pause = prefs.paused) {
    if (!pause && transport === "telegram" && prefs.consentVersion !== consentVersion && !reviewedConsent) throw new Error(label("Review and accept the Telegram contents below first.", "Revisa y acepta primero el contenido de Telegram."));
    const { primaryChannel, dailyPlan, sessionFeedback, missingData, timezone, minuteOfDay, quietStart, quietEnd, declinedOptional } = prefs;
    await api("/api/coaching/preferences", "PUT", { primaryChannel, paused: pause, dailyPlan, sessionFeedback, feedbackAfterTraining: sessionFeedback && !!prefs.feedbackAfterTraining, missingData, timezone, minuteOfDay, quietStart, quietEnd, declinedOptional, consentVersion });
    setOutgoing(null); await load(); setNotice(transport === "telegram" ? label("Preferences saved for verified Telegram. Pause stops future attempts.", "Preferencias guardadas para Telegram verificado. Pausar detiene futuros intentos.") : label("Preferences saved. No external delivery is enabled.", "Preferencias guardadas. No se activó ningún envío externo."));
  }
  async function pair() {
    const challenge = await api("/api/coaching/pairing", "POST");
    if (challenge.transport === "telegram") { setPairingUrl(challenge.pairingUrl); setNotice(label("Open your Telegram bot with this short-lived link, send the pairing message, then refresh. Linking does not opt you in.", "Abre el bot con este enlace temporal, envía el mensaje y actualiza. Vincular no activa ningún fin.")); return; }
    await api("/api/coaching/pairing", "PUT", prefs.primaryChannel === "telegram" ? { token: challenge.token, channel: "telegram", actorId: syntheticId, chatId: syntheticId, chatType: "private" } : { token: challenge.token, channel: "email", email: user?.email });
    await load(); setNotice(label("Synthetic binding verified. No real account was contacted. Choose purposes and save to opt in.", "Vínculo de prueba verificado. No se contactó ninguna cuenta real. Elige los fines y guarda para aceptar."));
  }
  async function submitReply() {
    if (!outgoing?.replyToken || !user) return;
    const p = outgoing.prompt;
    await api("/api/coaching/replies", "POST", { promptId: p.id, sessionId: p.sessionId, observationDate: p.observationDate, timezone: p.timezone,
      sourceRevision: p.sourceRevision, token: outgoing.replyToken, text: reply,
      actorId: prefs.primaryChannel === "telegram" ? prefs.verifiedActorId : user.id,
      chatId: prefs.primaryChannel === "telegram" ? prefs.verifiedChatId : prefs.primaryChannel === "email" ? prefs.verifiedEmail : user.id });
    setOutgoing(null); setReply(""); await load(); setNotice(label("Answer parsed. Review and confirm below; nothing has affected training yet.", "Respuesta interpretada. Revisa y confirma abajo; aún no afecta al entrenamiento."));
  }
  async function confirm(prompt: Prompt, type: string, candidate?: ReplyCandidate) {
    const result = await api("/api/coaching/replies", "PUT", { promptId: prompt.id, action: type, expectedRevision: prompt.sourceRevision, candidate });
    await load(); setNotice(result.applied ? label("Confirmed. Update today's check-in to reassess training.", "Confirmado. Actualiza el chequeo de hoy para reevaluar el entrenamiento.") : label("Draft dismissed.", "Borrador descartado."));
  }
  const blockers = reminderBlockers(prefs, enabled && transport === "telegram",
    !!prefs.verifiedAt && !!prefs.verifiedChatId && prefs.verifiedChatId === prefs.verifiedActorId && prefs.verificationTransport === "telegram");
  if (prefs.consentVersion !== consentVersion) blockers.push("consent_required");
  const blockerCopy: Record<string, string> = {
    transport_disabled: label("Telegram delivery is disabled or unconfigured on the server. The administrator must complete transport setup.", "El envío Telegram está desactivado o sin configurar en el servidor. El administrador debe completar la configuración."),
    paused: label("Reminders are paused.", "Los avisos están pausados."),
    consent_required: label("Review and accept the selected communication contents before unpausing delivery.", "Revisa y acepta el contenido de las comunicaciones elegidas antes de activar el envío."),
    no_purposes: label("No communication purposes are selected.", "No se seleccionó ningún fin de comunicación."),
    unsupported_channel: label("This communication flow supports verified Telegram only. Workout email has separate verification, consent and server configuration at the email preferences link above.", "Este flujo de comunicación solo admite Telegram verificado. El correo de entrenamientos tiene verificación, consentimiento y configuración del servidor separados en el enlace de correo de arriba."),
    telegram_unverified: label("Link and verify your own private Telegram chat.", "Vincula y verifica tu chat privado Telegram."),
    quiet_hours: label("Your daily time falls within quiet hours. Delivery will be postponed until quiet hours end.", "La hora diaria cae dentro del horario de silencio. El envío se pospondrá hasta que termine."),
  };
  return <ProtectedPage><div className="space-y-6 max-w-3xl">
    <h1 className="font-display text-2xl font-bold">{label("Coaching communications", "Comunicaciones de entrenamiento")}</h1>
    <p><Link className="underline" href="/workout-email/settings">{label("Manual Garmin email preferences (separate opt-in)", "Preferencias de correo Garmin manual (consentimiento separado)")}</Link></p>
    <p className="rounded-xl border border-amber-300 bg-amber-50 p-4">{transport === "telegram" && enabled ? label("Telegram delivery is enabled only for your verified private chat and selected purposes. Provider acceptance does not establish reading. Workout email has separate verification and consent settings.", "Telegram solo está activo para tu chat privado verificado y los fines elegidos. La aceptación del proveedor no prueba lectura. El correo de entrenamientos tiene sus propios ajustes de verificación y consentimiento.") : label("Telegram delivery is disabled or unconfigured here. The isolated test mode below simulates acceptance only; it never sends Telegram or email, or claims a read receipt. Workout email has separate settings.", "Telegram está desactivado o sin configurar aquí. El modo de prueba solo simula aceptación; no envía Telegram ni correo ni confirma lectura. El correo de entrenamientos tiene ajustes separados.")}</p>
    <p><a href="/workout-email/settings" className="underline">{label("Verify and schedule my workout email", "Verificar y programar mi correo de entrenamientos")}</a></p>
    <WorkoutEmailReadiness health={emailHealth} unavailable={emailHealthUnavailable} es={es} onRetry={()=>void loadEmailHealth()}/>
    {error && <p role="alert" className="text-red-700">{error}</p>}{notice && <p role="status" className="text-emerald-800">{notice}</p>}
    {!loaded ? <p role="status">{label("Loading preferences…", "Cargando preferencias…")}</p> : <>
    <section className="card space-y-2" aria-label={label("Morning delivery readiness", "Estado del envío matutino")}>
      <h2 className="font-bold">{label("Telegram reminder readiness", "Estado de los avisos de Telegram")}</h2>
      <p>{clockText(prefs.minuteOfDay)} · {prefs.timezone}</p>
      {blockers.length ? <ul className="list-disc pl-5">{blockers.map(k => <li key={k}>{blockerCopy[k]}</li>)}</ul> : <p>{label("Settings allow an attempt. Check the receipts below; this does not confirm delivery.", "La configuración permite un intento. Revisa los recibos abajo; esto no confirma la entrega.")}</p>}
      <button className="btn-secondary" disabled={busy} onClick={() => setPrefs({ ...prefs, minuteOfDay: 300, quietStart: 1260, quietEnd: 300 })}>{label("Use 5 a.m. with quiet hours ending at 5 a.m.", "Usar las 5 a. m. y terminar el silencio a esa hora")}</button>
      <p className="text-sm">{label("Save these choices below. This changes the schedule only; it does not link a chat or enable consent. The scheduler runs every five minutes and attempts delivery after refreshing connected data; provider delays can move the attempt beyond the chosen time.", "Guarda estas preferencias abajo. Esto solo cambia el horario; no vincula un chat ni activa consentimiento. El programador se ejecuta cada cinco minutos e intenta enviar después de actualizar los datos conectados; retrasos del proveedor pueden posponer el intento.")}</p>
      <Link className="underline" href="/checkin">{label("Quick private check-in: sleep, energy, soreness, stress, symptoms and time today", "Chequeo privado: sueño, energía, dolor muscular, estrés, síntomas y tiempo hoy")}</Link>
    </section>
    <section className="card space-y-4"><h2 className="font-bold text-lg">{label("Your choices", "Tus preferencias")}</h2>
      <label className="block">{label("One primary channel", "Un canal principal")}<select className="input" value={prefs.primaryChannel} onChange={e => setPrefs({ ...prefs, primaryChannel: e.target.value, paused: true })}>
        <option value="app">{label("App", "Aplicación")}</option><option value="telegram">Telegram ({transport === "telegram" ? label("verified chat", "chat verificado") : label("available, disabled / mock only", "disponible, desactivado / solo prueba")})</option><option value="email">{label("Email (mock only)", "Correo (solo prueba)")}</option>
      </select></label>
      {([ ["dailyPlan", "Selected-session guidance", "Guía de la sesión seleccionada"], ["sessionFeedback", "Session outcome / actual minutes / RPE questions", "Preguntas de resultado, minutos reales y RPE"], ["missingData", "Missing-input questions with their decision consequences", "Preguntas de datos que faltan y sus consecuencias"] ] as const).map(([key,en,sp]) => <label key={key} className="flex gap-3 items-start"><input type="checkbox" checked={prefs[key]} onChange={e => setPrefs({ ...prefs, [key]: e.target.checked })}/>{label(en,sp)}</label>)}
      <p className="text-sm">{label("Each purpose is optional and off until you choose it. One channel, at most three prompts per local day. Symptoms, history and body measurements stay in the app. Unconfirmed answers expire after seven days and are cleared on the next app visit or scheduler run; raw audio and incoming text are not stored by this flow. Confirmed edits preserve an audit history.", "Cada fin es opcional y está desactivado hasta que lo elijas. Un canal, máximo tres avisos por día local. Síntomas, historial y medidas corporales quedan en la aplicación. Las respuestas sin confirmar vencen en siete días y se borran en la próxima visita o ejecución programada. Este flujo no guarda audio ni el texto recibido. Las ediciones confirmadas conservan historial de auditoría.")}</p>
      {prefs.sessionFeedback && <label className="flex gap-3 items-start"><input type="checkbox" checked={!!prefs.feedbackAfterTraining} onChange={e => setPrefs({...prefs, feedbackAfterTraining:e.target.checked})}/>{label("Ask for missing feedback the same day after JMM records my session. Respect my daily start time and quiet hours.", "Preguntar por datos pendientes el mismo día cuando JMM registre mi sesión. Respetar mi hora de inicio y las horas de silencio.")}</label>}
      {transport === "telegram" && <div className="space-y-2 rounded border p-3">
        <p>{label("Daily-plan consent includes sending your approved workout steps, prescribed exercise/station names, targets, date, revision, a FIT file and a time-based workout graphic to Telegram in your verified private chat. Free-text notes, symptoms, health history and body measurements are excluded. Unsupported or uncleared sessions have no attachments. Files need manual transfer to a compatible device; Telegram acceptance does not verify reading or watch delivery.", "El consentimiento del plan diario incluye enviar a Telegram, en tu chat privado verificado, los pasos, los nombres de ejercicios y estaciones y los objetivos aprobados, la fecha, la revisión, un archivo FIT y un gráfico basado en el tiempo. Se excluyen notas libres, síntomas, historial de salud y medidas corporales. Las sesiones no compatibles o no autorizadas no llevan archivos. Debes transferirlos manualmente a un dispositivo compatible; la aceptación de Telegram no confirma lectura ni entrega al reloj.")}</p>
        {prefs.consentVersion !== consentVersion && <label className="flex gap-3"><input type="checkbox" checked={reviewedConsent} onChange={e => setReviewedConsent(e.target.checked)}/>{label("I reviewed these contents and agree to send them to Telegram for my selected purposes when I save. Previous consent must be renewed before delivery resumes.", "He revisado este contenido y acepto enviarlo a Telegram para los fines seleccionados al guardar. Debes renovar el consentimiento anterior antes de reanudar los envíos.")}</label>}
      </div>}
      <label className="flex gap-3"><input type="checkbox" checked={prefs.paused} onChange={e => setPrefs({ ...prefs, paused: e.target.checked })}/>{label("Pause all purposes", "Pausar todos los fines")}</label>
      <label className="block">{label("Schedule timezone (must match Profile)", "Zona horaria (debe coincidir con Perfil)")}<input className="input" value={prefs.timezone} onChange={e => setPrefs({ ...prefs, timezone: e.target.value })}/></label>
      <p className="text-sm">{label("When a check-in is pending, your daily message includes only a saved schedule preview and private questions link. It does not clear exercise or contain a FIT. A separately approved current revision can be delivered once afterward, within the three-prompt daily limit. Daily guidance already includes the check-in link; no duplicate missing-data prompt is scheduled with it.", "Si falta el check-in, el aviso diario solo incluye una vista previa del horario guardado y el enlace a preguntas privadas. No autoriza ejercicio ni contiene un FIT. Una revisión actual aprobada puede enviarse una vez después, dentro del límite de tres avisos diarios. La guía diaria ya incluye el enlace al check-in; no se programa otro aviso duplicado de datos faltantes.")}</p>
      <div className="grid sm:grid-cols-3 gap-3">{([ ["minuteOfDay", "Daily time", "Hora diaria"], ["quietStart", "Quiet hours start", "Inicio de silencio"], ["quietEnd", "Quiet hours end", "Fin de silencio"] ] as const).map(([key,en,sp]) => <label key={key}>{label(en,sp)}<input className="input" type="time" value={clockText(prefs[key])} onChange={e => setPrefs({ ...prefs, [key]: clockNumber(e.target.value) })}/></label>)}</div>
      <p className="text-sm">{label("Quiet hours postpone the attempt. A daylight-saving repeated hour is used once; a skipped time moves to the next available local minute.", "El horario de silencio pospone el intento. Una hora repetida se usa una vez; una hora inexistente pasa al próximo minuto local disponible.")}</p>
      {prefs.declinedOptional.length > 0 && <div><p>{label("Optional inputs you declined", "Datos opcionales rechazados")}: {prefs.declinedOptional.join(", ")}</p><button className="btn-secondary" disabled={busy} onClick={() => setPrefs({ ...prefs, declinedOptional: [] })}>{label("Allow those questions again (save required)", "Permitir esas preguntas (debes guardar)")}</button></div>}
      <div className="flex flex-wrap gap-3"><button className="btn-secondary" disabled={busy} onClick={() => action(async () => { await api("/api/coaching/pairing", "DELETE"); setOutgoing(null); setPairingUrl(null); await load(); setNotice(label("Disconnected. Outstanding linking challenges and answers are revoked.", "Desconectado. Se revocaron los enlaces y respuestas pendientes.")); })}>{label("Disconnect and revoke", "Desconectar y revocar")}</button><button className="btn-primary" disabled={busy} onClick={() => action(() => save())}>{label("Save these choices", "Guardar preferencias")}</button><button className="btn-secondary" disabled={busy} onClick={() => action(() => save(true))}>{label("Pause / unsubscribe", "Pausar / cancelar suscripción")}</button></div>
    </section>
    {enabled && <section className="card space-y-4"><h2 className="font-bold text-lg">{transport === "telegram" ? label("Telegram linking and selected-session delivery", "Vinculación y envío de sesión por Telegram") : label("Isolated mock test", "Prueba aislada")}</h2>
      {prefs.primaryChannel !== "app" && <div className="space-y-2"><p>{label("Verification status", "Verificación")}: {prefs.verificationTransport === "telegram" ? label("private chat verified", "chat privado verificado") : prefs.verificationTransport === "mock" ? label("synthetic only", "solo sintética") : label("unverified", "sin verificar")}</p>
        {transport === "mock" && prefs.primaryChannel === "telegram" && <label className="block">{label("Synthetic private chat / sender ID (digits)", "ID de chat privado y remitente de prueba (dígitos)")}<input className="input" inputMode="numeric" value={syntheticId} onChange={e => setSyntheticId(e.target.value)}/></label>}
        <button className="btn-secondary" disabled={busy || (transport === "mock" && prefs.primaryChannel === "telegram" && !syntheticId)} onClick={() => action(pair)}>{transport === "telegram" ? label("Link my private Telegram chat", "Vincular mi chat privado") : label("Verify synthetic binding", "Verificar vínculo de prueba")}</button>
        {pairingUrl && <a className="underline" href={pairingUrl} target="_blank" rel="noopener noreferrer">{label("Open pairing link in Telegram", "Abrir enlace en Telegram")}</a>}
        {transport === "telegram" && <button className="btn-secondary" disabled={busy} onClick={() => action(() => load())}>{label("Refresh verification", "Actualizar verificación")}</button>}
      </div>}
      <label className="block">{label("Select the exact session", "Selecciona la sesión exacta")}<select className="input" value={sessionId} onChange={e => { setSessionId(e.target.value); setOutgoing(null); }}><option value="">{label("Choose a session", "Elige una sesión")}</option>{workouts.map(w => <option key={w.id} value={w.id}>{w.date.slice(0,10)} · {w.title}</option>)}</select></label>
      <label className="block">{label("Purpose", "Fin")}<select className="input" value={purpose} onChange={e => setPurpose(e.target.value)}><option value="sessionFeedback">{label("Session feedback", "Respuesta de sesión")}</option><option value="missingData">{label("Missing inputs", "Datos que faltan")}</option><option value="dailyPlan">{label("Session guidance", "Guía de sesión")}</option></select></label>
      <button className="btn-secondary" disabled={busy || !sessionId} onClick={() => action(async () => { const result = await api("/api/coaching/prompts", "POST", { sessionId, purpose }); setOutgoing(result); setReply(""); await load(); setNotice(result.duplicate ? label("Existing prompt reused; no duplicate attempt.", "Aviso existente; no se repitió el intento.") : (transport === "telegram" ? `${label("Delivery result", "Resultado del envío")}: ${result.prompt.status}` : label("Mock acceptance recorded. No external message sent.", "Aceptación de prueba registrada. Sin envío externo."))); })}>{transport === "telegram" ? label("Send selected prompt", "Enviar aviso seleccionado") : label("Simulate selected prompt", "Simular aviso seleccionado")}</button>
      {outgoing?.replyToken && <div className="space-y-3"><p>{label("The one-time test reply expires after 30 minutes. Use labeled English field names; other languages and free text use the app form.", "La respuesta de prueba vence en 30 minutos. Usa campos en inglés; para otros idiomas y texto libre, usa el formulario de la aplicación.")}</p><label className="block">{label("Mock answer", "Respuesta de prueba")}<textarea className="input" value={reply} onChange={e => setReply(e.target.value)} placeholder="status=completed; minutes=30; rpe=5; sport=run"/></label><button className="btn-secondary" disabled={busy || !reply.trim()} onClick={() => action(submitReply)}>{label("Parse into editable draft", "Crear borrador editable")}</button></div>}
    </section>}
    <section className="space-y-3"><h2 className="font-bold text-lg">{label("Prompts and answers", "Avisos y respuestas")}</h2>
      {!prompts.length && <p>{label("No attempts or answers yet.", "Todavía no hay intentos ni respuestas.")}</p>}
      {prompts.map(p => <article className="card space-y-3" key={p.id}><h3 className="font-semibold">{p.purpose} · {p.observationDate}</h3><p>{label("Delivery", "Entrega")}: {p.status} ({p.transport === "mock" ? label("mock only", "solo prueba") : "Telegram"}) · {label("Answer", "Respuesta")}: {p.replyStatus} · {label("Attempts", "Intentos")}: {p.attempts}</p>
        {p.error && <p className="text-amber-800">{p.error}</p>}{p.nextAttemptAt && <p>{label("Retry no earlier than", "Reintentar después de")}: {new Date(p.nextAttemptAt).toLocaleString()}</p>}
        <details><summary className="cursor-pointer">{label("Message and exact missing inputs", "Mensaje y datos concretos que faltan")}</summary><p className="whitespace-pre-wrap text-sm">{p.message}</p><ul className="list-disc pl-5">{p.questions.map(q => <li key={q.key}>{q.question} {q.consequence} {q.optional ? label("Optional", "Opcional") : ""}</li>)}</ul></details>
        {p.questions.filter(q => q.optional && !prefs.declinedOptional.includes(q.key)).map(q => <button key={q.key} className="btn-secondary" disabled={busy} onClick={() => action(async () => {
          const { primaryChannel, paused, dailyPlan, sessionFeedback, missingData, timezone, minuteOfDay, quietStart, quietEnd } = prefs;
          await api("/api/coaching/preferences", "PUT", { primaryChannel, paused, dailyPlan, sessionFeedback, feedbackAfterTraining: sessionFeedback && !!prefs.feedbackAfterTraining, missingData, timezone, minuteOfDay, quietStart, quietEnd, declinedOptional: [...prefs.declinedOptional, q.key], consentVersion: prefs.consentVersion });
          setOutgoing(null); await load();
        })}>{label("Don't ask again for optional", "No volver a pedir este dato opcional")}: {q.key}</button>)}
        <a className="underline" href={`/daily?sessionId=${encodeURIComponent(p.sessionId)}`}>{label("Open this session", "Abrir esta sesión")}</a>
        {p.replyStatus === "pending" && ["simulated", "sent"].includes(p.status) && p.candidate && <ReplyEditor prompt={p} es={es} disabled={busy} onSubmit={(p,a,c) => action(() => confirm(p,a,c))}/>}
      </article>)}
    </section><a className="underline" href="/checkin">{label("Open private check-in", "Abrir chequeo privado")}</a>
    </>}
  </div></ProtectedPage>;
}
