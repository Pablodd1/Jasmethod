"use client";
import "@/components/daily-training/universal-workout-card.css";
import { DailyEnvironmentCard } from "@/components/daily-training/DailyEnvironmentCard";
import { readinessReasonText } from "@/components/daily-training/readiness-copy";
import { SavedWorkoutPreviewCard } from "@/components/daily-training/SavedWorkoutPreviewCard";
import { ExistingWorkoutReview } from "@/components/daily-training/ExistingWorkoutReview";
import { DailyInputSummary } from "@/components/daily-training/DailyInputSummary";
import { ExecutionReviewCard } from "@/components/daily-training/ExecutionReviewCard";
import { DailyReadinessPath, hasCurrentHealthReadings } from "@/components/daily-training/DailyReadinessPath";
import { readTrainingJson, TrainingReadError, isTodayTrainingResponse, todayOfflineSnapshot } from "@/components/daily-training/training-read";
import { UniversalWorkoutCardLoader } from "@/components/daily-training/UniversalWorkoutCard";
import { JMetricsCard } from "@/components/j-metrics-card";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Watch } from "lucide-react";
import { FuelTimeline } from "@/components/fuel-timeline";
import { WorkoutSparkline } from "@/components/workout-sparkline";
import { CoachOnboardingCard } from "@/components/coach-onboarding-card";
import { fmtVolumeDual } from "@/lib/units";
import { fmtDistance } from "@/lib/units";
import { unitsOf } from "@/lib/units";
import { DailyRecoveryCard } from "@/components/daily-recovery-card";
import { FitDownloadActions, fitDownloadUrl } from "@/components/daily-training/FitDownloadActions";
import { endpointLabel } from "@/components/daily-training/training-contract";
import { ProtectedPage } from "@/components/gate";
import { NolioSchedule } from "@/components/nolio-schedule";
import { useAuth } from "@/components/auth";
import { ActualFuelingFields } from "@/components/daily-training/ActualFuelingFields";
import { actualFuelingFromForm } from "@/lib/actual-fueling";
import { AthleteDayReview } from "@/components/daily-training/AthleteDayReview";
import { SessionMeasurementsFields } from "@/components/daily-training/SessionMeasurementsFields";
import { observationsFromForm } from "@/lib/session-observations";
import { todayFeedbackTarget } from "@/lib/today-feedback-target";
import { PreWorkoutWeightCard } from "@/components/daily-training/PreWorkoutWeightCard";
export default function TodayPage() {
  const { user } = useAuth();
  if (user?.nolioBridge) return <NolioSchedule user={user} key={user.id}/>;
  return <TodayPageContent key={user?.id || "signed-out"} />;
}

function TodayPageContent() {
  const { user } = useAuth();
  const router = useRouter();
  useEffect(() => { if(user?.onboarded === false) router.replace("/onboard"); }, [user?.onboarded,router]);
  const es = user?.language === "es";
  const [stepsView, setStepsView] = useState<"list" | "cards">("list");
  const [reportActivityId, setReportActivityId] = useState<string | null>(null);
  useEffect(() => {
    try {
      const v = localStorage.getItem("jmm_steps_view");
      if (v === "cards" || v === "list") setStepsView(v);
    } catch {}
  }, []);
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [offline, setOffline] = useState(false),
    [selected, setSelected] = useState<string | null>(() => typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("sessionId")),
    [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState(false),
    [expandReports, setExpandReports] = useState(false),
    [message, setMessage] = useState("");
  const [viewChoice, setViewChoice] = useState<{sessionId:string;mode:"planned"|"review"} | null>(null);
  const [savedPlan, setSavedPlan] = useState<any>(null);
  const [syncStatus, setSyncStatus] = useState("");
  useEffect(() => {
    setSavedPlan(null);
    if (!user?.id || user.onboarded === false) return;
    const controller = new AbortController();
    fetch("/api/today?view=plan", { cache: "no-store", signal: controller.signal }).then(async response => {
      const value = await response.json();
      if (controller.signal.aborted) return;
      if (response.ok && value.kind === "saved_today_plan" && value.readOnly === true && Array.isArray(value.sessions) &&
        value.sessions.every((s: any) => typeof s.id === "string" && typeof s.title === "string" && Number.isFinite(s.durationMin))) setSavedPlan(value);
    }).catch(() => { /* Main request retains the visible error/retry path. */ });
    return () => controller.abort();
  }, [user?.id, user?.onboarded]);
  useEffect(() => {
    const onHistory = () => { setSelected(new URLSearchParams(window.location.search).get("sessionId")); setReportActivityId(null); setFeedback(false); setMessage(""); setError(""); };
    window.addEventListener("popstate", onHistory);
    return () => window.removeEventListener("popstate", onHistory);
  }, []);
  const loadController = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!mounted.current) return;
    if (!user || user.onboarded === false) return;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setLoading(true);
    setError("");
    try {
      const d = await readTrainingJson("/api/today", { signal: controller.signal, label: "Today's training", validate: isTodayTrainingResponse });
      if (!mounted.current || controller.signal.aborted) return;
      setData(d);
      setOffline(false);
      setError("");
      try {
        localStorage.setItem(`jmm_today_${user.id}`, JSON.stringify(todayOfflineSnapshot(d)));
      } catch {}
    } catch (e: unknown) {
      if (!mounted.current || controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : "Could not load today's training. Please retry.");
      setOffline(true);
      if (e instanceof TrainingReadError && (e.status === 401 || e.status === 403)) {
        setData(null);
        try { localStorage.removeItem(`jmm_today_${user.id}`); } catch { /* Browser storage is optional. */ }
        return;
      }
      try {
        const saved = localStorage.getItem(`jmm_today_${user.id}`);
        const cached: unknown = saved ? JSON.parse(saved) : null;
        if (isTodayTrainingResponse(cached)) {
          const safe = todayOfflineSnapshot(cached);
          setData(safe);
          localStorage.setItem(`jmm_today_${user.id}`, JSON.stringify(safe));
        }
      } catch {}
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [user]);
  // Mount-load: without this the page never fetches — /api/today answers,
  // but nothing ever asks it (regression from an earlier page rewrite).
  useEffect(() => {
    mounted.current = true;
    if (user) void load();
    return () => { mounted.current = false; loadController.current?.abort(); };
  }, [user, load]);
  const starterAttempt = useRef<string|null>(null);
  useEffect(()=>{
    if(!user?.id || user.onboarded === false || !data || offline || data.sessions.length || data.cycle) return;
    const key=`${user.id}:${data.date}`;
    if(starterAttempt.current===key) return;
    starterAttempt.current=key;
    // Explicit mutation; the read endpoint never creates training. The server
    // refuses to overlay existing work, a plan, events or restrictions.
    fetch("/api/plan/starter",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})
      .then(async response=>{const result=await response.json();if(!response.ok) throw Error(result.error||"Could not prepare starter training");if(result.created) await load();})
      .catch(error=>setError(error instanceof Error?error.message:"Could not prepare starter training"));
  },[user,data,offline,load]);
  // Background auto-sync: if devices are connected and data is stale (>12h),
  // silently sync on page load. The athlete never has to press anything.
  const [autoSynced, setAutoSynced] = useState(false);
  useEffect(() => {
    if (!user || !data || autoSynced) return;
    const cs = data.connectors;
    if (!cs?.length) return;
    const connected = cs.filter((c: any) => c.status === "connected");
    if (!connected.length) return;
    const stale = connected.some(
      (c: any) => !c.lastSyncAt || Date.now() - new Date(c.lastSyncAt).getTime() > 12 * 3600000,
    );
    if (!stale) return;
    setAutoSynced(true);
    setSyncStatus("refreshing");
    fetch("/api/connectors/sync", { method: "POST" })
      .then(async response => {
        const value = await response.json();
        if (!response.ok) throw Error("sync failed");
        const results = Array.isArray(value.synced) ? value.synced : [];
        setSyncStatus(results.length && results.every((r: any) => r.ok === true) ? "complete" : "partial");
        await load();
      })
      .catch(() => setSyncStatus("failed"));
  }, [user, data, autoSynced, load]);
  const selectedSession = selected ? data?.sessions.find((s: any) => s.id === selected) : undefined;
  const session = selectedSession
    ?? data?.sessions.find((s: any) => !s.completed && s.feedbackStatus !== "skipped")
    ?? data?.sessions[0];
  const eventToday = !!data?.eventToday || data?.recovery?.mode === "event-day";
  const nextSession = data?.weekReview?.ahead?.next?.[0];
  const dayHeld = ["hold", "planned-rest", "event-day"].includes(data?.recovery?.mode) || ["hold", "urgent"].includes(data?.recovery?.safetyStatus);
  const reviewedDaily = data?.recovery?.safetyStatus === "clear" || !!data?.recovery?.reviewedSessionId;
  const needsActivityReview = session?.verdict === "blocked" && (data?.athleteReview?.rawRecordCount ?? 0) > 0;
  const missingCheckin = data?.recovery?.mode === "checkin-needed";
  const plannedView = !!session && !offline && !dayHeld && !session.completed && !session.feedbackStatus && (viewChoice && viewChoice.sessionId === session.id ? viewChoice.mode === "planned" : !reviewedDaily && !needsActivityReview && (missingCheckin || hasCurrentHealthReadings(data?.inputContext, data?.date)));
  const feedbackSession = reportActivityId ? data?.athleteReview?.records.find((record: any) => record.id === reportActivityId) : session;
  const linkedPreWeight = session?.preWorkoutWeight && (feedbackSession?.id === session.id || session.matchedPlanId === feedbackSession?.id) ? session.preWorkoutWeight.weightKg : null;
  const feedbackForForm = feedbackSession ? { ...feedbackSession, preWeightKg: feedbackSession.preWeightKg ?? linkedPreWeight } : null;
  // Imported review records expose their observed minutes; planned sessions
  // must never use a planned duration as an actual measurement.
  const feedbackActualMinutes = reportActivityId ? feedbackSession?.minutes ?? null : feedbackSession?.actualDurationMin ?? null;
  const displayUnits = data?.units === "imperial" || data?.units === "metric" ? data.units : unitsOf(user?.profile?.units, user?.language);
  const feedbackTarget = todayFeedbackTarget(session, data?.athleteReview?.records ?? []);
  const reportCandidate = feedbackTarget.kind === 'record' ? data?.athleteReview?.records.find((record:any)=>record.id===feedbackTarget.id) : feedbackTarget.kind === 'session' ? session : null;
  const reportedMinutes = reportCandidate?.actualDurationMin ?? reportCandidate?.minutes;
  const reportHasBasics = !!reportCandidate?.feedbackStatus && (['skipped','unknown'].includes(reportCandidate.feedbackStatus) || (typeof reportedMinutes==='number' && reportedMinutes>=0 && typeof reportCandidate.rpe==='number' && reportCandidate.rpe>=0 && reportCandidate.rpe<=10));
  const actionPending = useRef(false);
  function openFeedbackTarget() {
    if (feedbackTarget.kind === 'session' || feedbackTarget.kind === 'record') {
      setReportActivityId(feedbackTarget.kind === 'record' ? feedbackTarget.id : null); setFeedback(true);
      requestAnimationFrame(() => document.getElementById("workout-feedback")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } else if (feedbackTarget.kind === 'choose') {
      setExpandReports(true);
      requestAnimationFrame(() => document.getElementById("today-reports")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }
  async function action(url: string, body: any, method = "POST") {
    if(actionPending.current)return;
    actionPending.current=true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const r = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || "Request failed");
      if (url === "/api/plan" && method === "PUT" && (d.ok !== true || d.workout?.id !== body?.sessionId)) throw Error(es ? "No se pudo verificar el guardado. Recarga antes de intentarlo de nuevo." : "The save could not be verified. Reload before trying again.");
      setMessage(d.message || (es ? "Guardado" : "Saved"));
      setFeedback(false);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      actionPending.current=false;
      setBusy(false);
    }
  }
  const approving = useRef(false);
  async function approveSession() {
    if (!session || approving.current || !session.revision) return;
    approving.current = true; setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(fitDownloadUrl(session.id, session.revision), { method: "POST" });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Approval failed");
      setMessage(response.headers.get("X-Delivered-Email") === "1"
        ? (es ? "Aprobado. FIT enviado por correo; recepción en el reloj sin confirmar." : "Approved. FIT emailed; watch receipt is unconfirmed.")
        : (es ? "Aprobado. No se ha confirmado entrega al reloj." : "Approved. No watch delivery is confirmed."));
      await load();
    } catch (cause) { setError((cause as Error).message); }
    finally { approving.current = false; setBusy(false); }
  }
  if(user?.onboarded === false) return <ProtectedPage><p role="status">Opening connection-first athlete setup…</p></ProtectedPage>;
  return (
    <ProtectedPage>
      <div className="training-workflow space-y-5 max-w-4xl mx-auto">
        <div>
          <p className="text-sm text-slate-500">{data?.date}</p>
          <h1 className="font-display text-3xl font-bold">
            {es ? "Entrenamiento de hoy" : "Today's training"}
          </h1>
          {data?.race && !eventToday && (
            <p className="text-sm text-ocean-700">
              {data.race.name} · {data.race.daysAway} {es ? "días" : "days"}
            </p>
          )}
          <p className="text-sm mt-2 text-slate-600">{es
            ? "No necesitas reloj ni pruebas para registrar tu entrenamiento. Si faltan referencias válidas, sigue los objetivos de esfuerzo del plan."
            : "No watch or benchmark test is required to report training. When usable benchmarks are missing, follow the plan's effort instructions."}</p>
        </div>
        <nav className="grid grid-cols-1 sm:grid-cols-2 gap-3" aria-label={es ? "Acciones de hoy" : "Today actions"}>
          <a href={session || eventToday ? "#today-workout" : "/training"} className="btn-primary min-h-12 justify-center">
            {session ? (es ? "Ver entrenamiento" : "View workout") : eventToday ? (es ? "Ver evento" : "View event") : (es ? "Ver plan" : "View plan")}
          </a>
          <button className="btn-secondary min-h-12 justify-center" disabled={busy || offline || feedbackTarget.kind === 'none'} onClick={openFeedbackTarget}>{es ? "Registrar resultado y notas" : "Log results & notes"}</button>
        </nav>
        {session && !session.completed && !session.feedbackStatus && !session.matchedPlanId && !offline && <PreWorkoutWeightCard key={`${session.id}:${session.preWorkoutWeight?.revision ?? 'new'}:${displayUnits}`} session={session} units={displayUnits} es={es} disabled={busy || offline} onSaved={load} />}
        {!data && savedPlan?.sessions?.length > 0 && <section className="space-y-3" aria-label={es ? "Plan guardado mientras cargan los datos" : "Saved plan while context loads"}>
          <p role="status" className="text-sm">{es ? "Tu sesión guardada ya está disponible. El contexto y los datos se están revisando; esta vista no autoriza el ejercicio." : "Your saved session is available. Context and data are still being reviewed; this preview does not authorize exercise."}</p>
          {savedPlan.sessions.map((s: any) => <div key={s.id}><p className="font-semibold">{s.title} · {s.durationMin} min</p><SavedWorkoutPreviewCard sessionId={s.id} es={es} /></div>)}
        </section>}
        {selected && data && !selectedSession && session && <p role="status" className="text-sm">
          {es ? "Ese enlace corresponde a otra sesión. Se muestra tu sesión guardada de hoy." : "That link points to another session. Your saved session for today is shown."}
        </p>}
        {data?.sessions.length > 1 && <label className="block text-sm">{es ? "Sesión de hoy" : "Today's session"}<select className="input" value={session?.id ?? ""} onChange={event => {
            const id = event.target.value; const url = new URL(window.location.href); url.searchParams.set("sessionId", id); window.history.pushState({}, "", url);
            setSelected(id); setReportActivityId(null); setFeedback(false); setMessage(""); setError("");
          }}>{data.sessions.map((s: any) => <option key={s.id} value={s.id}>{s.title} · {s.plannedDurationMin ?? s.durationMin} min</option>)}</select></label>}
        {eventToday && <section id={session ? undefined : "today-workout"} className="card space-y-2 scroll-mt-4">
          <p className="text-sm font-medium">{es ? "Evento de hoy" : "Today's event"}</p>
          <h2 className="font-display text-xl font-bold">{data?.eventToday?.name || (es ? "Día de evento" : "Event day")}</h2>
          <p className="text-sm">{es ? "Esta fecha está reservada en tu ciclo. Registra el resultado cuando lo tengas." : "Your cycle reserves this date for the event. Log your result when you have it."}</p>
        </section>}
        {data && (!eventToday || session) && <DailyReadinessPath es={es} date={data.date} cycle={data.cycle} week={data.weekReview} context={data.inputContext} mode={data.recovery?.mode} safetyStatus={data.recovery?.safetyStatus} reviewedSessionId={data.recovery?.reviewedSessionId} hasSession={!!session} offline={offline} skipped={plannedView} onSkip={() => { if(session)setViewChoice({sessionId:session.id,mode:"planned"}); requestAnimationFrame(() => document.getElementById("today-workout")?.scrollIntoView({block:"start",behavior:"smooth"})); }} />}
        {session && <section id="today-workout" className="space-y-3 scroll-mt-4">
          {session.plannedWorkout && !plannedView && session.verdict === "ready" && (session.plannedWorkout.title !== session.title || session.plannedWorkout.durationMin !== session.durationMin) && <p className="text-sm text-slate-600">
            {es ? "Plan original" : "Original plan"}: {session.plannedWorkout.title} · {session.plannedWorkout.durationMin} min
            {" · "}{es ? "Sesión revisada" : "Reviewed workout"}: {session.durationMin} min
          </p>}
          {plannedView ? <>
            <SavedWorkoutPreviewCard sessionId={session.id} es={es} compact plannedSession={{title:session.title,sport:session.sport,durationMin:session.plannedDurationMin ?? session.durationMin}} />
            <button type="button" className="text-sm underline min-h-11" onClick={() => setViewChoice({sessionId:session.id,mode:"review"})}>{es ? "Volver a la revisión diaria" : "Return to daily review"}</button>
          </> : <UniversalWorkoutCardLoader compactReadiness key={`card:${session.id}-${session.revision}`} sessionId={session.id} es={es} heldPreview={<SavedWorkoutPreviewCard sessionId={session.id} es={es} compact embedded plannedSession={{title:session.title,sport:session.sport,durationMin:session.plannedDurationMin ?? session.durationMin}} />} onSaved={() => load()} />}
          {session.verdict === "blocked" && session.existingReview && <ExistingWorkoutReview key={`review:${session.id}-${session.revision}`} sessionId={session.id} revision={session.revision} candidate={session.existingReview} es={es} disabled={busy || offline} onSaved={async () => { await load(); setViewChoice({sessionId:session.id,mode:"review"}); }} />}
        </section>}
        {syncStatus && <p role="status" className="text-sm text-slate-600">{syncStatus === "refreshing" ? (es ? "Actualizando conexiones en segundo plano. Tu plan guardado sigue visible." : "Refreshing connections in the background. Your saved plan stays visible.") : syncStatus === "complete" ? (es ? "La actualización terminó. Revisa las fechas de las mediciones." : "Refresh completed. Check measurement dates.") : (es ? "No se confirmó una actualización completa. El plan guardado está disponible; no asumimos datos nuevos." : "A complete refresh was not confirmed. The saved plan remains available; no new data is assumed.")}</p>}
        {data && !feedback && feedbackTarget.kind !== 'none' && <section aria-label={es?"Después del entrenamiento":"After training"} className="card space-y-3">
          <h2 className="font-display font-bold text-lg">{reportHasBasics?(es?"Informe postentrenamiento registrado":"Recorded post-workout report"):(es?"Después del entrenamiento · ¿cómo fue?":"After training · how did it go?")}</h2>
          <p className="text-sm">{reportHasBasics?(es?"Tus resultados ya están registrados. Puedes revisar notas, peso y alimentación opcionales.":"Your results are already recorded. You can review optional notes, weight and fueling."):(es?"Registra resultado, minutos reales, esfuerzo y molestias o notas. Peso antes/después y alimentación son opcionales; los datos sincronizados se conservan para revisar.":"Report outcome, actual minutes, effort and discomfort or notes. Before/after weight and fueling are optional; synced records stay available for review.")}</p>
          <button type="button" className="btn-primary min-h-11" disabled={busy||offline} onClick={openFeedbackTarget}>{feedbackTarget.kind==='choose'?(es?"Elegir actividad para revisar":"Choose activity to review"):reportHasBasics?(es?"Revisar informe guardado":"Review saved report"):(es?"Responder preguntas postentrenamiento":"Answer post-workout questions")}</button>
          <p className="text-xs text-slate-600">{es?"Los minutos y el esfuerzo guardados se usan en la revisión de próximas sesiones. El peso se conserva para cálculos de hidratación; no aumenta automáticamente la carga ni cambia tu perfil.":"Saved minutes and effort inform upcoming-session review. Weight is retained for hydration calculations; it does not automatically increase training load or change your profile."}</p>
        </section>}
        <DailyInputSummary context={data?.inputContext} es={es} />
        <ExecutionReviewCard review={data?.executionEvaluation} es={es} />
        {offline && data && (
          <div role="status" className="card bg-amber-50 text-amber-900">
            {es ? "Copia sin conexión" : "Offline copy"} · {data?.date} ·{" "}
            {es ? "Actualizada" : "Updated"}{" "}
            {new Date(data.updatedAt).toLocaleString()}.{" "}
            {es
              ? "Conéctate para guardar cambios o recibir una nueva adaptación."
              : "Reconnect before saving changes or relying on a new adaptation."}
          </div>
        )}
        {error && (
          <div role="alert" className="card text-red-700">
            {error}
            <button className="btn-secondary ml-3" disabled={loading} onClick={load}>
              {es ? "Reintentar" : "Retry"}
            </button>
          </div>
        )}
        {message && (
          <p role="status" className="card text-green-800">
            {message}
          </p>
        )}
        <CoachOnboardingCard es={es} />
        {data?.athleteReview && <div id="today-reports" className="scroll-mt-20"><AthleteDayReview review={data.athleteReview} plannedMinutes={session?.prescription?.scaled?.originalMin ?? session?.durationMin} es={es} expandRecords={expandReports} onRecordsToggle={setExpandReports} onReport={id => { const record = data.athleteReview.records.find((item: any) => item.id === id); if (!record || record.matchedPlanId) return; setReportActivityId(id); setFeedback(true); requestAnimationFrame(() => document.getElementById('workout-feedback')?.scrollIntoView({behavior:'smooth',block:'start'})); }} />
          {expandReports && session && !session.matchedPlanId && !data.athleteReview.records.some((record: any) => record.id === session.id) && <button type="button" className="btn-secondary mt-3" onClick={() => { setReportActivityId(null); setFeedback(true); requestAnimationFrame(() => document.getElementById('workout-feedback')?.scrollIntoView({behavior:'smooth',block:'start'})); }}>{es ? `Registrar la sesión planificada: ${session.title}` : `Log planned session: ${session.title}`}</button>}
        </div>}
            {feedbackSession && feedback && !feedbackSession.matchedPlanId && (
              <form
                key={`${feedbackSession.id}:${displayUnits}`}
                id="workout-feedback"
                className="card space-y-3 [&_.input]:min-h-11"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  let actualFueling, observations;
                  try { actualFueling = actualFuelingFromForm(f); observations = observationsFromForm(f, displayUnits, feedbackForForm); } catch (cause) { setError((cause as Error).message); return; }
                  action(
                    "/api/plan",
                    { sessionId: feedbackSession.id, expectedRevision: feedbackSession.feedbackRevision, ...Object.fromEntries(f), ...observations, actualFueling },
                    "PUT",
                  );
                }}
              >
                <h3 className="font-bold">
                  {es ? "¿Cómo fue?" : "How did it go?"}
                </h3>
                <p className="text-sm">{feedbackSession.title} · {feedbackSession.source || feedbackSession.sport}</p>
                <div className="grid sm:grid-cols-3 gap-3">
                  <label>
                    {es ? "Resultado" : "Outcome"}
                    <select
                      name="feedbackStatus"
                      className="input"
                      defaultValue={feedbackSession.feedbackStatus || (reportActivityId ? "completed" : "")}
                      required
                    >
                      <option value="">{es ? "Elige resultado" : "Choose outcome"}</option>
                      <option value="substituted">{es ? "Sustituido" : "Substituted"}</option>
                      <option value="unknown">{es ? "Desconocido" : "Unknown / not reported"}</option>
                      <option value="completed">
                        {es ? "Completado" : "Completed"}
                      </option>
                      <option value="partial">
                        {es ? "Parcial" : "Partial"}
                      </option>
                      <option value="skipped">
                        {es ? "Omitido" : "Skipped"}
                      </option>
                    </select>
                  </label>
                  <label>
                    {es ? "Minutos reales" : "Actual minutes"}
                    <input
                      placeholder={es ? "Desconocido" : "Unknown"}
                      name="actualDurationMin"
                      className="input"
                      type="number"
                      min="0"
                      max="1440"
                      defaultValue={
                        feedbackSession.actualDurationMin ?? (reportActivityId ? feedbackSession.minutes : "") ?? ""
                      }
                    />
                  </label>
                  <label>
                    {es ? "Esfuerzo 0–10" : "Effort 0–10"}
                    <input
                      name="rpe"
                      className="input"
                      type="number"
                      min="0"
                      max="10"
                      defaultValue={feedbackSession.rpe ?? ""}
                    />
                  </label>
                </div>
                <label>{es ? "Deporte realizado (opcional)" : "Actual sport (optional)"}
                  <select name="actualSport" className="input" defaultValue={feedbackSession.actualSport || ""}>
                    <option value="">{es ? "Desconocido / sin informar" : "Unknown / not reported"}</option>
                    {["run", "bike", "swim", "strength", "mobility", "recovery", "brick", "hyrox", "other"].map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
                <p className="text-sm">{es?"¿Cómo te sentiste? Añade molestias, lo que cambió o qué necesita revisar el coach. Las notas se guardan para revisión; no diagnostican ni ajustan por sí solas el plan.":"How did you feel? Add discomfort, what changed or what the coach should review. Notes are saved for review; they do not diagnose or independently adjust the plan."}</p>
                <textarea
                  aria-label="Workout feedback"
                  name="feedbackNote"
                  defaultValue={feedbackSession.feedbackNote || ""}
                  className="input"
                  placeholder={
                    es
                      ? "Deporte realizado si fue distinto, dificultad, molestias…"
                      : "Actual sport if substituted, difficulty, discomfort…"
                  }
                />
                <SessionMeasurementsFields saved={feedbackForForm} details={feedbackSession.actualDetails} actualMinutes={feedbackActualMinutes} es={es} units={displayUnits} />
                <ActualFuelingFields key={`${feedbackSession.id}-${feedbackSession.revision}`} details={feedbackSession.actualDetails} actualDurationMin={feedbackActualMinutes} es={es} />
                {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                <button disabled={busy || offline} className="btn-primary min-h-11">
                  {es ? "Guardar resultado" : "Save result"}
                </button>
              </form>
            )}
        {loading && (
          <p role="status">{data ? (es ? "Actualizando entrenamiento…" : "Refreshing training…") : (es ? "Cargando sesión…" : "Loading session…")}</p>
        )}
        {data && <DailyRecoveryCard recovery={data.recovery} es={es} offline={offline} plannedView={plannedView} />}
        {data && !data.sessions.length && !eventToday && data.recovery?.mode !== "planned-rest" && data.recovery?.mode !== "hold" && (
          <div className="card">
            <h2 className="font-bold">
              {es ? "Sin sesiones programadas" : "No sessions planned"}
            </h2>
            <p className="mt-2 text-sm">{data.cycle
              ? (es ? "Tu ciclo guardado sigue disponible. Revisa el horario de las próximas sesiones." : "Your saved cycle is available. Review the schedule for your upcoming sessions.")
              : (es ? "Elige tu deporte para preparar una semana inicial. La carrera es opcional." : "Choose your sport to prepare a starting week. A race is optional.")}</p>
            <Link className="btn-primary mt-3" href="/training">
              {data?.cycle ? (es ? "Ver mi ciclo guardado" : "View my saved cycle") : (es ? "Crear plan" : "Create a plan")}
            </Link>
          </div>
        )}
        {!session && nextSession && <section className="card space-y-2">
          <h2 className="font-semibold">{es ? "Próxima sesión guardada" : "Next saved session"}</h2>
          <p className="text-sm">{nextSession.date} · {nextSession.title}{nextSession.minutes != null ? ` · ${nextSession.minutes} min` : ""}</p>
          <Link href="/training" className="underline">{es ? "Ver mi ciclo" : "View my cycle"}</Link>
        </section>}
        {session && (
          <>
            <details><summary className="my-4 cursor-pointer underline">{es ? "Herramientas de la sesión y seguimiento" : "Session tools & feedback"}</summary>
            <div id="session-tools" className="card !p-0 overflow-hidden scroll-mt-4">
              <div className="bg-ocean-800 text-white p-5">
                <p className="text-xs uppercase">
                  {session.feedbackStatus === "partial" ? (es ? "Parcial" : "Partially completed") : session.feedbackStatus === "skipped" ? (es ? "Omitido" : "Skipped") : session.completed
                    ? es
                      ? "Completado"
                      : "Completed"
                    : session.verdict === "blocked" ? (es ? "Necesita revisión" : "Needs review") : session.prescription.verdict}{" "}
                  · {session.startTime || ""}
                </p>
                <h2 className="font-display text-2xl font-bold">
                  {session.title}
                </h2>
                <p className="mt-2">
                  {session.verdict === "blocked" ? (es ? "Duración pendiente de revisión" : "Duration pending review") : `${session.durationIsEstimate ? "~" : ""}${session.durationMin} min`} · {session.intensity?.toUpperCase()}
                  {session.prescription.targets.rpe
                    ? ` · RPE ${session.prescription.targets.rpe}/10`
                    : ""}
                </p>
                <p className="text-sm opacity-90 mt-1">{es ? "Revisa los objetivos actuales en cada bloque del entrenamiento." : "Review current targets in each workout step."}</p>
              </div>
              <div className="p-5 space-y-4">
                <p role="status">{readinessReasonText(session.resolutionReason, es)}</p>
                {session.verdict === "blocked" && <Link className="btn-secondary" href={session.reviewRequirement==="session_structure"?"/training":"/checkin"}>{session.reviewRequirement==="session_structure"?(es?"Revisar estructura de la sesión":"Review session structure"):(es ? "Revisar check-in" : "Review check-in")}</Link>}
                {session.capability && <FitDownloadActions key={`${session.id}-${session.revision}`} sessionId={session.id} revision={session.revision} title={session.title} capability={session.capability} disabled={offline || busy} es={es} />}
                <DailyEnvironmentCard key={`environment-${user?.id}-${session.id}-${session.revision}`} sessionId={session.id} dateLocal={data.date} timezone={data.timezone} startTime={session.startTime} environment={session.environment} units={data?.units === "imperial" ? "imperial" : "metric"} es={es} disabled={offline || busy} offline={offline} onSaved={load} />
                {/* Reported load is separate from planned intensity and distance. */}
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: "JStress (AU)", value: session.jStress?.value ?? "—" },
                    { label: es ? "Intensidad objetivo" : "Target intensity", value: session.intensity?.toUpperCase() || "—" },
                    {
                      label: session.distanceKind === "prescribed_steps" ? (es ? "Distancia en bloques" : "Distance blocks") : (es ? "Distancia est." : "Distance est."),
                      value:
                        session.distanceKm != null
                          ? fmtDistance(session.distanceKm, data?.units === "imperial" ? "imperial" : "metric")
                          : "—",
                    },
                  ].map((m) => (
                    <div key={m.label} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center">
                      <div className="text-lg font-bold tabular-nums text-ink-900">{m.value}</div>
                      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{m.label}</div>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-slate-600">{es ? "JStress usa minutos realizados y RPE reportado; — indica datos incompletos." : "JStress uses completed minutes and reported RPE; — means incomplete data."} <Link href="/metrics" className="underline">{es ? "Cómo se calcula" : "How it is calculated"}</Link></p>
                {session.jStress?.reason && <p className="text-xs text-slate-600">{session.jStress.reason}</p>}
                {session.matchedPlanId && <p className="text-sm"><Link href="/calendar" className="underline text-ocean-700">{es ? "Edita el resultado de la actividad importada vinculada en Calendario. El plan no se cuenta dos veces." : "Edit the linked imported activity's result in Calendar. The plan is not counted twice."}</Link></p>}
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  🍚 {es ? "COMBUSTIBLE PRE" : "PRE-WORKOUT FUEL"}: {session.fuel?.preSession?.carbsG > 0 ? (
                    <>
                      <strong>{session.fuel.preSession.carbsG} g {es ? "carbohidratos" : "carbs"} ({session.fuel.preSession.timingLabel})</strong> — {session.fuel.preSession.note}
                    </>
                  ) : (
                    session.fuel?.preSession?.note || (es ? "No hay una cantidad personalizada disponible. Elige comida habitual según tolerancia." : "No personalized amount is available. Choose familiar food according to tolerance.")
                  )}
                </div>
                <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
                  💧 {es ? "HIDRATACIÓN: empieza cómodo y bebe según necesidad y condiciones. No fuerces líquidos; añadir sal no hace seguro beber en exceso." : "HYDRATION: start comfortable and drink according to need and conditions. Do not force fluids; added salt does not make overdrinking safe."}
                </div>
                <div className="rounded-xl border border-fuchsia-200 bg-fuchsia-50 px-3 py-2 text-xs text-fuchsia-900">
                  🧠 {es ? "VISUALIZACIÓN (2 min, sin teléfono)" : "VISUALIZATION (2 min, phone away)"} — {es
                    ? "revisa la secuencia, el lugar, el ritmo y la técnica. Es una preparación opcional."
                    : "review the sequence, setting, effort and technique. This is optional preparation."}
                </div>
                {session.prescription.engine && session.prescription.steps?.length > 0 && (() => {
                  const e = session.prescription.engine, text = es && e.es ? e.es : e;
                  const chip = (label: string, value: unknown) => (
                    <span className="rounded-full border border-ocean-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-ocean-800">{label} {value == null ? "—" : String(value)}</span>
                  );
                  return (
                    <section aria-label={es ? "Por qué esta sesión" : "Why this session"} className="mb-3 rounded-xl border border-ocean-200 bg-ocean-50/60 p-3">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-ocean-700">
                        {es ? "Por qué esta sesión" : "Why this session"}{e.phase ? ` · ${e.phase}` : ""}{e.family ? ` · ${e.family}` : ""}
                      </div>
                      <p className="mt-1 text-sm text-slate-800">{text.purpose}</p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {chip(es ? "Disposición" : "Readiness", e.readiness)}
                        {chip("ACWR", e.acwr)}
                        {chip("HRV", e.hrvZ == null ? null : `${e.hrvZ > 0 ? "+" : ""}${e.hrvZ} SD`)}
                        {chip(es ? "TSS est." : "Est. TSS", e.estTss)}
                        {e.pivot && chip(es ? "Cambio" : "Pivot", e.pivot)}
                      </div>
                      {Array.isArray(text.cues) && text.cues.length > 0 && (
                        <ul className="mt-2 list-disc pl-5 text-xs text-slate-700">{text.cues.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul>
                      )}
                      <p className="mt-2 text-xs font-semibold text-slate-700">{text.stopRule}</p>
                      <p className="mt-1 text-[11px] text-slate-500">{e.science}</p>
                    </section>
                  );
                })()}
                {session.prescription.steps.length > 2 && session.prescription.steps.every((step: any) => step.endpoint?.type === "time") && (
                  <WorkoutSparkline steps={session.prescription.steps} />
                )}
                {session.prescription.steps.length ? (
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        {es ? "Serie principal" : "Main set"}
                      </span>
                      <button
                        className="ml-auto text-[10px] font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 border border-ocean-300 text-ocean-700 hover:bg-ocean-50"
                        onClick={() => {
                          const next = stepsView === "list" ? "cards" : "list";
                          setStepsView(next);
                          try { localStorage.setItem("jmm_steps_view", next); } catch {}
                        }}
                      >
                        {stepsView === "list"
                          ? es ? "▤ Tarjetas" : "▤ Cards"
                          : es ? "☰ Lista" : "☰ List"}
                      </button>
                    </div>
                    {stepsView === "cards" ? (
                      <div className="space-y-2">
                        {session.prescription.steps.map((s: any, i: number) => (
                          <div key={i}>
                            {/* Repeat-set header */}
                            {s.group && session.prescription.steps[i - 1]?.group !== s.group && (
                              <div className="mt-2 mb-1.5 first:mt-0 rounded-lg bg-ink-900 text-paper px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide">
                                🔁 {s.group}
                              </div>
                            )}
                          <div
                            className={`rounded-xl border p-3 ${
                              s.phase === "active"
                                ? "border-ocean-300 bg-ocean-50 shadow-sm"
                                : s.phase === "recovery"
                                  ? "border-amber-200 bg-amber-50/60"
                                  : "border-slate-200 bg-slate-50"
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`flex-none w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center ${
                                  s.phase === "active"
                                    ? "bg-ocean-600 text-white"
                                    : "bg-slate-300 text-slate-700"
                                }`}
                              >
                                {i + 1}
                              </span>
                              <span className="font-semibold text-sm flex-1">{s.name}</span>
                              <span className="text-[10px] font-bold uppercase rounded-full px-2 py-0.5 bg-white border border-slate-200 text-slate-600">
                                {s.zone.toUpperCase()}
                              </span>
                            </div>
                            <div className="pl-9 text-sm mt-1">{s.target?.label}</div>
                            {s.guide?.text && <div className="pl-9 text-xs text-slate-700 mt-1 leading-snug">{es && s.guideEs ? s.guideEs : s.guide.text}</div>}
                            {s.target?.missingReason && <p className="pl-9 text-xs">{s.target.missingReason}</p>}
                            <div className="mt-1.5 pl-9 font-semibold">{endpointLabel(s.endpoint, data?.units !== "imperial", session.sport, es ? "es" : "en")}</div>
                            {s.note && (
                              <div className="pl-9 text-[11px] text-slate-600 mt-1 leading-snug">{s.note}</div>
                            )}
                          </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <ol className="space-y-2">
                        {session.prescription.steps.map((s: any, i: number) => (
                          <Fragment key={i}>
                            {s.group && session.prescription.steps[i - 1]?.group !== s.group && (
                              <div className="mt-2 mb-1.5 first:mt-0 rounded-lg bg-ink-900 text-paper px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide">
                                🔁 {s.group}
                              </div>
                            )}
                          <li
                            className={`rounded-lg p-3 ${s.phase === "active" ? "bg-ocean-50" : "bg-slate-50"}`}
                          >
                            <div className="flex justify-between gap-3">
                              <span>
                                {i + 1}. {s.name}
                              </span>
                              <strong>
                                {endpointLabel(s.endpoint, data?.units !== "imperial", session.sport, es ? "es" : "en")}
                                {s.target?.type === "open" ? "" : ` · ${s.zone.toUpperCase()}`}
                              </strong>
                            </div>
                            <p className="text-sm mt-1">{s.target?.label}</p>
                            {s.guide?.text && <p className="text-xs text-slate-700 mt-1 leading-snug">{es && s.guideEs ? s.guideEs : s.guide.text}</p>}
                            {s.target?.missingReason && <p className="text-xs">{s.target.missingReason}</p>}
                            {s.note && (
                              <div className="text-[11px] text-slate-500 mt-1 leading-snug">{s.note}</div>
                            )}
                          </li>
                          </Fragment>
                        ))}
                      </ol>
                    )}
                  </div>
                ) : (
                  <div>
                    <p>{session.verdict === "blocked" ? readinessReasonText(session.resolutionReason, es) : (es ? "Descanso hoy." : "Rest today.")}</p>
                  </div>
                )}
                {session.durationMin > 0 && session.prescription.energy?.version === "energy-v2" && (() => {
                  const en = es && session.prescription.energyEs ? session.prescription.energyEs : session.prescription.energy;
                  const cell = (label: string, value: unknown, unit = "") => (
                    <div className="rounded-lg bg-white border border-slate-200 px-2 py-1.5">
                      <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
                      <div className="text-sm font-semibold">{value == null ? "—" : `${String(value)}${unit}`}</div>
                    </div>
                  );
                  return (
                    <section aria-label={es ? "Energía de la sesión" : "Session energy"} className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-600">{es ? "Estimaciones de energía" : "Energy estimates"}</div>
                      <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                        {cell(es ? "Trabajo mecánico" : "Mechanical work", en.workKj, " kJ")}
                        {cell(es ? "Energía metabólica" : "Metabolic energy", en.kcal, " kcal")}
                        {cell(es ? "Energía metabólica" : "Metabolic energy", en.metabolicKj, " kJ")}
                        {cell(es ? "Trabajo por hora" : "Mechanical work/hour", en.kjPerHour, " kJ/h")}
                        {cell(es ? "Trabajo de alta intensidad" : "High-intensity mechanical work", en.highIntensityKj == null ? null : `${en.highIntensityKj} kJ (${en.highIntensityPct}%)`)}
                        {cell(es ? "CHO usado estimado" : "Estimated carbs used", en.carbsBurnedG, " g")}
                        {cell(es ? "Ingesta prevista" : "Planned carb intake", en.carbsIntakeTargetG, " g")}
                      </div>
                      <p className="mt-2 text-xs text-slate-600">{en.note}</p>
                      <p className="mt-1 text-xs text-slate-700">💧 {en.hydrationNote}</p>
                      {en.recoveryCarbNote && <p className="mt-1 text-xs text-slate-700">🍚 {en.recoveryCarbNote}</p>}
                    </section>
                  );
                })()}
                {session.durationMin > 0 && (
                  <details>
                    <summary className="cursor-pointer font-medium">
                      {es ? "Nutrición y recuperación" : "Fuel and recovery"}
                    </summary>
                    {/* Pre-session fuel — what to eat before you start */}
                    {session.fuel?.preSession?.carbsG > 0 && (
                      <p className="text-sm mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2">
                        🍚 <strong>{es ? "Antes" : "Pre"} ({session.fuel.preSession.timingLabel}):</strong>{" "}
                        {session.fuel.preSession.carbsG} g {es ? "carbohidratos" : "carbs"} — {session.fuel.preSession.note}
                      </p>
                    )}
                    {session.fuel?.carbsPerHourG > 0 || session.fuel?.fluidMlPerHour ? (
                      <>
                        <p className="text-sm mt-3">
                          {session.fuel.carbsPerHourG} g carbs/h ·{" "}
                          {session.fuel.sodiumMgPerHour} mg sodium/h ·{" "}
                          {fmtVolumeDual(session.fuel.fluidMlPerHour, data?.units === "imperial" ? "imperial" : "metric")}/h
                          {session.fuel.fluidSource === "estimated" && (
                            <span className="text-[11px] text-slate-400"> ({es ? "estimado" : "estimated"})</span>
                          )}
                        </p>
                        {/* The scrollable sugar-vs-hours timeline */}
                        <div className="mt-3">
                          <FuelTimeline
                            segments={session.fuel.segments || []}
                            curve={session.fuelCurve || []}
                            carbsPerHourG={session.fuel.carbsPerHourG}
                            fluidMlPerHour={session.fuel.fluidMlPerHour}
                            lang={es ? "es" : "en"}
                          />
                        </div>
                        {session.fuel.segments?.length > 0 && (
                          <ol className="mt-2 space-y-0.5 text-xs text-slate-600">
                            {session.fuel.segments
                              .filter((_: any, i: number) => i % 2 === 0) // every other segment keeps the list readable
                              .map((s: any, i: number) => (
                                <li key={i} className="font-mono">
                                  {Math.floor(s.atMin / 60)}:{String(s.atMin % 60).padStart(2, "0")} — {s.label}
                                </li>
                              ))}
                          </ol>
                        )}
                        {session.fuel.gutNote && (
                          <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-2 py-1.5 mt-2">
                            🧪 {session.fuel.gutNote}
                          </p>
                        )}
                        <FuelCalculator
                          carbsPerH={session.fuel.carbsPerHourG}
                          sodiumPerH={session.fuel.sodiumMgPerHour}
                          fluidPerH={session.fuel.fluidMlPerHour}
                          es={es}
                        />
                      </>
                    ) : (
                      <p className="text-xs text-slate-400 mt-1">
                        {es
                          ? "Sesión ligera — no necesitas combustible durante el entreno. Hidrátate normalmente."
                          : "Light session — no mid-workout fuel needed. Hydrate normally."}
                      </p>
                    )}
                    {session.post && (
                      <>
                        <p className="text-sm mt-2">
                          <strong>{es ? "Después" : "Post"}:</strong> {session.post.carbsG == null || session.post.proteinG == null ? (es ? "— No hay peso actual para calcular cantidades personales." : "— Current weight is unavailable for personalized amounts.") : `${session.post.carbsG} g carbs · ${session.post.proteinG} g protein (${session.post.ratio})`}
                        </p>
                        {session.post.note && (
                          <p className="text-xs text-slate-500 mt-1">{session.post.note}</p>
                        )}
                        {session.post.examples && (
                          <p className="text-[11px] text-slate-400 mt-0.5">{session.post.examples}</p>
                        )}
                      </>
                    )}
                    <p className="text-sm mt-2">
                      {session.prescription.detail?.breathing}
                    </p>
                  </details>
                )}
                <details>
                  <summary className="cursor-pointer font-medium">
                    {es ? "¿Por qué esta sesión?" : "Why this session?"}
                  </summary>
                  <p className="text-sm mt-2">
                    {session.prescription.scaled?.reason || session.resolutionReason} ·{" "}
                    {es ? "Plan original" : "Original plan"}:{" "}
                    {session.prescription.scaled?.originalMin ?? "—"} min
                  </p>
                  {session.coachNotes && (
                    <p className="text-xs text-slate-500 mt-2">
                      {es
                        ? "Contexto del plan original (la secuencia de arriba es la actual)"
                        : "Original plan context (the sequence above is current)"}
                      : {session.coachNotes}
                    </p>
                  )}
                  {data.checkin && (
                    <button
                      className="btn-secondary mt-3"
                      disabled={busy || offline || session.completed}
                      onClick={() => action("/api/checkin", null, "DELETE")}
                    >
                      {es
                        ? "Deshacer adaptación de hoy"
                        : "Undo today's adaptation"}
                    </button>
                  )}
                </details>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-secondary" disabled={busy || offline || !session.capability?.available} onClick={() => void approveSession()}>
                    {es ? "Aprobar revisión actual (correo si está activado)" : "Approve current revision (email if opted in)"}
                  </button>
                  {data?.capabilities?.intervalsConnector === true && session.intervalsPublication && <p className="w-full text-xs text-slate-600" role="status">
                    Intervals.icu: {session.intervalsPublication.status}. {es ? "Registro de publicación; no confirma el estado actual del calendario ni del reloj." : "Publication record; this does not confirm the current calendar or watch state."}
                    {!session.intervalsPublication.revisionMatches && (es ? " La sesión ha cambiado desde esa publicación." : " The session has changed since that publication.")}
                  </p>}
                  {data?.capabilities?.intervalsConnector === true &&
                  <button
                    className="btn-secondary"
                    disabled={busy || offline || session.durationMin === 0 || !session.capability?.available || !["run", "bike"].includes(session.sport)}
                    onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        const r = await fetch("/api/workout/intervals-push", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ sessionId: session.id, expectedRevision: session.revision }),
                        });
                        const d = await r.json().catch(() => ({}));
                        if (!r.ok || d.status !== "published") throw Error(d.error || "Publication was not confirmed. Refresh and check connection status.");
                        setMessage(d.verification === "previous_receipt"
                          ? (es ? "Esta revisión ya tiene un registro de publicación. No se comprobó de nuevo el calendario remoto ni el reloj." : "This revision already has a publication receipt. The remote calendar and watch were not checked again.")
                          : (es ? "Entrenamiento estructurado aceptado por Intervals.icu. Comprueba Garmin Connect y tu reloj; la recepción no está verificada." : "Structured workout accepted by Intervals.icu. Check Garmin Connect and your watch; device receipt is not verified."));
                        await load();
                      } catch (e: any) {
                        setError(e.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {es ? "Publicar en Intervals.icu" : "Publish to Intervals.icu"}
                  </button>}
                  {data?.capabilities?.intervalsConnector === true && session.intervalsPublication && <button className="btn-secondary" disabled={busy || offline} onClick={async () => {
                    setBusy(true); setError("");
                    try {
                      const r = await fetch("/api/workout/intervals-push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: session.id, expectedRevision: session.revision, action: "cancel" }) });
                      const d = await r.json();
                      if (!r.ok || d.status !== "cancelled") throw Error(d.error || "Cancellation was not confirmed.");
                      setMessage(es ? "Publicación cancelada en Intervals.icu. Comprueba si tu reloj conserva una copia." : "Publication cancelled in Intervals.icu. Check whether your watch retains a copy.");
                      await load();
                    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
                  }}>{es ? "Cancelar publicación" : "Cancel publication"}</button>}
                  {!session.matchedPlanId && <button
                    className="btn-secondary"
                    disabled={busy || offline}
                    onClick={openFeedbackTarget}
                  >
                    {es ? "Registrar resultado" : "Log workout result"}
                  </button>}
                  <button
                    className="btn-secondary"
                    disabled={
                      busy ||
                      offline ||
                      session.completed ||
                      session.durationMin < 20 ||
                      !["run", "bike", "swim"].includes(session.sport) ||
                      session.regenCount >= 3
                    }
                    onClick={() =>
                      action("/api/workout/regenerate", {
                        id: session.id,
                        mode: "variant",
                      })
                    }
                  >
                    {es ? "Otra variante" : "Another variant"} (
                    {Math.max(0, 3 - session.regenCount)})
                  </button>
                </div>
              </div>
            </div>
            </details>
          </>
        )}
        {/* Optional provider setup, hidden unless server capability is enabled. */}
        {data?.capabilities?.intervalsConnector === true && data?.sessions?.some((s: any) => s.durationMin > 0) &&
          !data?.connectors?.some((c: any) => c.provider === "intervals" && c.status === "connected") && (
          <div className="card border-lime-300 bg-lime-50 flex flex-wrap items-center gap-3 p-4">
            <Watch className="w-5 h-5 text-lime-700 shrink-0" />
            <p className="text-sm flex-1 text-lime-900 font-medium">
              {es
                ? "Integración opcional: publica en el calendario de Intervals.icu. La recepción en el reloj no está verificada."
                : "Optional integration: publish to the Intervals.icu calendar. Watch receipt is unverified."}
            </p>
            <Link href="/connectors" className="btn-primary text-sm shrink-0">
              {es ? "Conectar" : "Connect"}
            </Link>
          </div>
        )}
        {/* Connect devices banner — only when 0 devices connected */}
        {data?.deviceSummary && data.deviceSummary.connected === 0 && (
          <div className="card border-ocean-300 bg-ocean-50 flex flex-wrap items-center gap-3 p-4">
            <Watch className="w-5 h-5 text-ocean-600 shrink-0" />
            <p className="text-sm flex-1 text-ocean-900 font-medium">
              {es
                ? "Conecta un proveedor disponible o registra los datos manualmente. La conexión directa con Garmin/COROS aún no está implementada."
                : "Connect an available provider or enter data manually. Direct Garmin/COROS integration is not implemented yet."}
            </p>
            <Link href="/connectors" className="btn-primary text-sm shrink-0">
              {es ? "Conectar ahora" : "Connect now"}
            </Link>
          </div>
        )}



        {/* KCoach Activity Reports — post-activity narrative from device sync */}
        {!!data?.activityReports?.length && (
          <div className="card p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              📊 {es ? "Reporte de actividad" : "Activity report"}
            </h2>
            {data.activityReports.map(
              (rep: {
                id: string;
                date: string;
                title: string;
                sport: string;
                headline: string;
                body: string;
              }) => (
                <div key={rep.id}>
                  <p className="text-base font-semibold text-slate-900">
                    {rep.headline}
                  </p>
                  {rep.body && (
                    <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                      {rep.body}
                    </p>
                  )}
                  <p className="text-xs text-slate-400 mt-1">
                    {rep.title} ·{" "}
                    {new Date(rep.date).toLocaleDateString(es ? "es" : "en", {
                      month: "short",
                      day: "numeric",
                    })}
                  </p>
                </div>
              ),
            )}
          </div>
        )}

        {data?.connectors.length > 0 && (
          <div className="card">
            <Link href="/connectors" className="font-semibold text-ocean-700">
              {es ? "Estado de conexiones" : "Connection status"} →
            </Link>
            {data.connectors.map((c: any) => (
              <p key={c.provider} className="text-xs mt-2">
                {c.provider}: {c.lastError || c.status} ·{" "}
                {es ? "Última sincronización" : "Last sync"}:{" "}
                {c.lastSyncAt ? new Date(c.lastSyncAt).toLocaleString() : "—"}
                {c.lastSyncCount != null && c.lastSyncCount > 0 ? ` · ${c.lastSyncCount} records` : ""}
              </p>
            ))}
          </div>
        )}
        {user && data && <JMetricsCard key={`metrics-${user.id}`} es={es} refreshKey={data} />}

      </div>
    {data?.motivation && <section className="card"><h2 className="font-bold">Your daily coaching cue</h2><p className="text-lg mt-2">{data.motivation.quote}</p><p className="text-sm mt-2">{data.motivation.message}</p><p className="text-xs text-slate-500 mt-2">{data.motivation.source}</p></section>}
      </ProtectedPage>
  );
}
function FuelCalculator({ carbsPerH, sodiumPerH, fluidPerH, es }: { carbsPerH: number; sodiumPerH: number; fluidPerH: number; es: boolean }) {
  const h = 1; // default shown on render; DOM updates on change
  const totalCarbs = Math.round(carbsPerH * h);
  const totalSodium = Math.round(sodiumPerH * h);
  const totalFluid = Math.round(fluidPerH * h);
  const iceMl = h >= 1.5 ? 500 : 300;
  const gels = Math.ceil(totalCarbs / 25);
  const bottles = Math.ceil(totalFluid / 500);

  return (
    <div className="mt-3 rounded-xl border border-orange-200 bg-orange-50/70 p-3" id="fuel-calc">
      <div className="text-xs font-semibold text-orange-800 mb-2">
        🔢 {es ? "Calculadora de combustible" : "Fuel calculator"}
      </div>
      <div className="flex items-center gap-2 mb-2">
        <label className="text-xs text-slate-600">{es ? "Horas:" : "Hours:"}</label>
        <input
          className="input !py-1 !px-2 text-sm w-20"
          type="number"
          min="0.5"
          max="12"
          step="0.5"
          defaultValue="1"
          onChange={(e: any) => {
            const v = Math.max(0.5, Math.min(12, parseFloat(e.target.value) || 1));
            const el = e.target.closest("[id=fuel-calc]");
            if (el) {
              const c = el.querySelector("[data-carbs]");
              const n = el.querySelector("[data-sodium]");
              const f = el.querySelector("[data-fluid]");
              const i = el.querySelector("[data-ice]");
              const g = el.querySelector("[data-gels]");
              const b = el.querySelector("[data-bottles]");
              if (c) c.textContent = `${Math.round(carbsPerH * v)}g`;
              if (n) n.textContent = `${Math.round(sodiumPerH * v)}mg`;
              if (f) f.textContent = `${((fluidPerH * v) / 1000).toFixed(1)}L`;
              if (i) i.textContent = `${v >= 1.5 ? 500 : 300}ml`;
              if (g) g.textContent = `${Math.ceil((carbsPerH * v) / 25)} ${es ? "geles" : "gels"}`;
              if (b) b.textContent = `${Math.ceil((fluidPerH * v) / 500)} × 500ml`;
            }
          }}
        />
      </div>
      <div className="grid grid-cols-4 gap-2 text-center">
        <div className="rounded-lg bg-white px-2 py-1.5">
          <div className="text-[10px] text-slate-400 uppercase">Carbs</div>
          <div className="font-bold text-orange-700" data-carbs>{Math.round(carbsPerH)}g</div>
          <div className="text-[9px] text-slate-400" data-gels>{gels} {es ? "geles" : "gels"}</div>
        </div>
        <div className="rounded-lg bg-white px-2 py-1.5">
          <div className="text-[10px] text-slate-400 uppercase">{es ? "Sodio" : "Sodium"}</div>
          <div className="font-bold text-orange-700" data-sodium>{Math.round(sodiumPerH)}mg</div>
          <div className="text-[9px] text-slate-400">{es ? "electrolitos" : "electrolytes"}</div>
        </div>
        <div className="rounded-lg bg-white px-2 py-1.5">
          <div className="text-[10px] text-slate-400 uppercase">{es ? "Líquido" : "Fluid"}</div>
          <div className="font-bold text-sky-700" data-fluid>{(fluidPerH / 1000).toFixed(1)}L</div>
          <div className="text-[9px] text-slate-400" data-bottles>{bottles} × 500ml</div>
        </div>
        <div className="rounded-lg bg-white px-2 py-1.5">
          <div className="text-[10px] text-slate-400 uppercase">{es ? "Hielo" : "Ice"}</div>
          <div className="font-bold text-cyan-700" data-ice>{iceMl}ml</div>
          <div className="text-[9px] text-slate-400">{es ? "pre-entreno" : "pre-workout"}</div>
        </div>
      </div>
      <p className="text-[10px] text-slate-500 mt-2 leading-relaxed">
        🧊 {es
          ? "Bebida helada pre-entreno en calor: baja la temperatura central y retrasa la fatiga. Durante: bebe en intervalos de 15 min."
          : "Pre-workout ice slurry in heat: lowers core temp and delays fatigue. During: drink in 15-min intervals."}
      </p>
    </div>
  );
}
