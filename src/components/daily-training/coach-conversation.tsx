"use client";
import {isProtectedProfileAnswer,type ProtectedProfileAnswer} from "@/lib/coach-profile-reference";
import { useAuth } from "@/components/auth";
import { CoachRecoveryReview, CoachTodayReview } from "./CoachTodayReview";
import { CoachRacePlan } from "./CoachRacePlan";
import { CoachGarminDeliveryStatus } from "./CoachGarminDeliveryStatus";
import { coachReviewArea, opensTodayWorkout } from "./coach-chat-intent";
import { CoachAiConsent } from "./CoachAiConsent";
import { CoachReviewRequest } from './CoachReviewRequest';
import { CoachCommanderWorkspace } from './CoachCommanderWorkspace';
import { COACH_REFERRALS } from "@/lib/coach-referrals";
import { unitsOf, type UnitSystem } from "@/lib/units";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { coachDictationError } from "./coach-dictation-client";
import {
  COACH_MESSAGE_LIMIT, COACH_REQUEST_TIMEOUT, COACH_SEND_TIMEOUT, COACH_VOICE_TIMEOUT,
  CoachRequestGate, readCoachResponse, coachExternalPermissions, coachTextStatusMessage, coachConfirmationAttempt, coachSendAttempt, coachSendWasRecorded, coachPendingActions, coachCandidateInput, coachCandidateUnit, coachDisplayValue, editedCoachCandidate, mergeCoachSessions, validateCoachImage, verifiedCoachReceipt,
  type CoachCandidate, type CoachCapabilities, type CoachConfirmationAttempt, type CoachMessage, type CoachPayload, type CoachProposal, type CoachReceipt, type CoachSession, type CoachSendAttempt, type CoachSendBody,
} from "./coach-conversation-client";

type SpeechResult = { isFinal: boolean; 0: { transcript: string; confidence: number } };
type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
type Screenshot = { name: string; dataUrl: string; mimeType: "image/png" | "image/jpeg" | "image/webp"; dataBase64: string };
type Props = { fullPage?: boolean; es: boolean; athleteId: string; offline?: boolean; sessions?: CoachSession[]; onConfirmed: () => Promise<void> | void };
const NO_SESSIONS: CoachSession[] = [];
const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ocean-700";
const inputClass = `input w-full ${focus}`;
const primaryClass = `btn-primary ${focus}`;
const secondaryClass = `btn-secondary ${focus}`;

const FIELD_LABELS: Record<string, [string, string]> = {
  swimObservation: ["Reported swim training pace", "Ritmo de entrenamiento de natación declarado"],
  swimPaceBase: ["Athlete-reported CSS", "CSS declarado por el atleta"],
  indoor: ["Train indoors", "Entrenar bajo techo"],
  intensity:['Planned effort zone','Zona de esfuerzo planificada'],avgHr:['Reported average HR','FC media reportada'],avgPower:['Reported average power','Potencia media reportada'],calories:['Reported energy','Energía reportada'],preWeightKg:['Weight before','Peso antes'],postWeightKg:['Weight after','Peso después'],
  heightCm:["Height","Altura"], birthYear:["Birth year","Año de nacimiento"],experience:["Training experience","Experiencia"],ftp:["Reported cycling FTP","FTP de ciclismo reportado"],
  goal: ["Training goal", "Objetivo de entrenamiento"], weeklyHours: ["Weekly training hours", "Horas de entrenamiento semanales"], weightKg: ["Body weight", "Peso corporal"],
  feedbackStatus: ["Workout result", "Resultado de la sesión"], actualDurationMin: ["Actual duration", "Duración realizada"], rpe: ["Perceived effort", "Esfuerzo percibido"], actualSport: ["Sport completed", "Deporte realizado"],
  durationMin: ["Planned duration", "Duración planificada"], sport: ["Planned sport", "Deporte planificado"], sleep: ["Sleep quality", "Calidad del sueño"], soreness: ["Soreness", "Dolor muscular"], motivation: ["Motivation", "Motivación"], energy: ["Energy", "Energía"], stress: ["Stress", "Estrés"], sick: ["Feeling sick", "Síntomas de enfermedad"], newPain: ["New pain", "Dolor nuevo"], urgentSymptoms: ["Urgent symptoms", "Síntomas urgentes"], painAffectsMovement: ["Pain affects movement", "El dolor afecta el movimiento"], availableMinutes: ["Available training time", "Tiempo disponible"], painLocation: ["Pain location", "Ubicación del dolor"],
};
const VALUE_CHOICES: Record<string, Array<[string, string, string]>> = {
  experience:[["beginner","Beginner","Principiante"],["amateur","Intermediate","Intermedio"],["advanced","Advanced","Avanzado"],["pro","Professional","Profesional"]],
  goal: [["sprint", "Sprint triathlon", "Triatlón sprint"], ["olympic", "Olympic triathlon", "Triatlón olímpico"], ["half", "Half-distance triathlon", "Triatlón de media distancia"], ["full", "Full-distance triathlon", "Triatlón de larga distancia"], ["hyrox", "HYROX", "HYROX"], ["run-only", "Running", "Carrera"], ["track-sprint", "Track sprint", "Velocidad en pista"], ["cycle", "Cycling", "Ciclismo"], ["swim-only", "Swimming", "Natación"], ["5k", "5 km", "5 km"], ["10k", "10 km", "10 km"], ["half-marathon", "Half marathon", "Media maratón"], ["marathon", "Marathon", "Maratón"]],
  feedbackStatus: [["completed", "Completed", "Completada"], ["partial", "Partially completed", "Parcialmente completada"], ["substituted", "Substituted", "Sustituida"], ["skipped", "Skipped", "Omitida"]],
  actualSport: [["run", "Run", "Carrera"], ["bike", "Bike", "Ciclismo"], ["swim", "Swim", "Natación"], ["strength", "Strength", "Fuerza"], ["mobility", "Mobility", "Movilidad"], ["recovery", "Recovery", "Recuperación"], ["brick", "Brick", "Sesión combinada"], ["hyrox", "HYROX", "HYROX"], ["other", "Other", "Otro"]],
};
VALUE_CHOICES.sport = VALUE_CHOICES.actualSport;
const sourceLabel = (source: string, es: boolean) => source === "deepseek" ? "DeepSeek" : source === "openai" ? "OpenAI" : source === "gemini" ? (es ? "IA anterior (oculta)" : "Previous AI (withheld)") : source === "voice" ? (es ? "Voz revisada" : "Reviewed voice") : source === "image" ? (es ? "Captura" : "Screenshot") : (es ? "Texto" : "Text");
const fieldLabel = (field: string, es: boolean) => FIELD_LABELS[field]?.[es ? 1 : 0] || field;
const isSaveable = (candidate: CoachCandidate) => candidate.kind === "profile" || candidate.kind === "workout_feedback" || (candidate.kind === "workout_plan" && !!candidate.sessionId);
const displayValue = (candidate: Pick<CoachCandidate, "field" | "unit">, value: CoachCandidate["value"] | undefined, units: UnitSystem, es: boolean) =>
  VALUE_CHOICES[candidate.field]?.find(([key]) => key === value)?.[es ? 2 : 1] ?? coachDisplayValue(candidate.field, value, candidate.unit, units, es);

export function ProfileProposalComparison({ candidate, beforeValue, afterValue, units, es }: { candidate: CoachCandidate; beforeValue?: CoachCandidate["value"]; afterValue?: CoachCandidate["value"]; units: UnitSystem; es: boolean }) {
  return <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-sm" aria-label={es ? "Cambio de perfil propuesto" : "Proposed profile change"}>
    <div><dt className="font-medium">{es ? "Antes" : "Before"}</dt><dd>{displayValue(candidate, beforeValue, units, es)}</dd></div>
    <div><dt className="font-medium">{es ? "Después de aprobar" : "After approval"}</dt><dd>{afterValue === undefined ? (es ? "Valor no válido" : "Invalid value") : displayValue(candidate, afterValue, units, es)}</dd></div>
  </dl>;
}

export function CoachConversation({ fullPage = false, es, athleteId, offline = false, sessions: todaySessions = NO_SESSIONS, onConfirmed }: Props) {
  const id = useId();
  const [profileAnswerState,setProfileAnswer]=useState<{athleteId:string;answer:ProtectedProfileAnswer}|null>(null);
  const profileAnswer=profileAnswerState?.athleteId===athleteId?profileAnswerState.answer:null;
  const bridge = useAuth().user?.nolioBridge;
  const [showTodayReview, setShowTodayReview] = useState(false);
  const [chatOptions, setChatOptions] = useState(false);
  const [reviewVersion, setReviewVersion] = useState(0);
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [proposal, setProposal] = useState<CoachProposal | null>(null);
  const [receipt, setReceipt] = useState<CoachReceipt | null>(null);
  const [savedReceipt, setSavedReceipt] = useState<CoachReceipt | null>(null);
  const [serverActions, setServerActions] = useState<string[]>([]);
  const [serverSessions, setServerSessions] = useState<CoachSession[]>([]);
  const [capabilities, setCapabilities] = useState<CoachCapabilities>({ externalAi: false, imageUnderstanding: false, textProvider: null, imageProvider: null });
  const [message, setMessage] = useState("");
  const [source, setSource] = useState<"text" | "voice">("text");
  const [sessionId, setSessionId] = useState("");
  const [externalConsent, setExternalConsent] = useState(false);
  const [personalDialogue, setPersonalDialogue] = useState(false);
  const [providerChoice, setProviderChoice] = useState<"deepseek" | "openai" | null>(null);
  const dialogueProvider = providerChoice ?? (capabilities.deepSeek ? "deepseek" : "openai");
  const providerName = dialogueProvider === "deepseek" ? "DeepSeek" : "OpenAI";
  const [commanderRequest, setCommanderRequest] = useState<{area:"profile"|"plan"|"race"|"session";key:string}|null>(null);
  const [aiReplyMemory,setAiReplyMemory]=useState(false);
  const [imageConsent, setImageConsent] = useState(false);
  const [imageSource,setImageSource]=useState("unknown");
  const [screenshot, setScreenshot] = useState<Screenshot | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [displayUnits, setDisplayUnits] = useState<UnitSystem>(unitsOf(null, es ? "es" : "en"));
  const [unitPreference, setUnitPreference] = useState("auto");
  const [operation, setOperation] = useState<"load" | "send" | "confirm" | "cancel" | "clear" | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [mode, setMode] = useState("");
  const [imageStatus, setImageStatus] = useState("");
  const [externalStatus, setExternalStatus] = useState("");
  const [externalFailureReason,setExternalFailureReason]=useState("");
  const [clearReview, setClearReview] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceReview, setVoiceReview] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [sendingMessage, setSendingMessage] = useState<{ requestId: string; content: string } | null>(null);
  const [voiceSupported, setVoiceSupported] = useState<boolean | null>(null);
  const [dictationError, setDictationError] = useState("");
  const [commanderBusy,setCommanderBusy]=useState(false);
  const [liveStatus,setLiveStatus]=useState("");
  const appliedVersion=useRef(0);
  const requestGate = useRef(new CoachRequestGate());
  const busy = useRef(false);
  const mounted = useRef(false);
  const activeOperation = useRef<typeof operation>(null);
  const fileReader = useRef<FileReader | null>(null);
  const fileEpoch = useRef(0);
  const fileTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const voiceBaseDraft = useRef("");
  const voiceEpoch = useRef(0);
  const voiceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmationAttempt = useRef<CoachConfirmationAttempt | null>(null);
  const sendAttempt = useRef<CoachSendAttempt | null>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLOListElement>(null);
  const conversationScroll = useRef<HTMLDivElement>(null);
  const todayReviewAnchor = useRef<HTMLDivElement>(null);
  const optionsAnchor = useRef<HTMLElement>(null);
  const commanderAnchor = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const allSessions = mergeCoachSessions(serverSessions, todaySessions);
  const textConfigured = capabilities.externalAi === true && capabilities.textProvider === "OpenAI";
  const imageConfigured = capabilities.imageUnderstanding === true && capabilities.imageProvider === "OpenAI";
  const permissions = coachExternalPermissions(capabilities, externalConsent, imageConsent);
  const canSendImage = !!screenshot && permissions.image && imageSource==="manual_note";
  const blocked = offline || !loaded || needsReload || !!operation || commanderBusy;
  const activeProposal = proposal && ["proposed", "pending"].includes(proposal.status) ? proposal : null;

  const latestMessageId = messages.at(-1)?.id;
  const localReview = messages.at(-1)?.role === "assistant" ? messages.at(-1)?.localReview : undefined;
  useEffect(() => {
    // Only scroll this conversation, never the surrounding training page.
    if (!latestMessageId && !sendingMessage) return;
    const scroll = fullPage ? conversationScroll.current : history.current;
    const last = history.current?.lastElementChild;
    if (scroll && fullPage && last) scroll.scrollTop += last.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom + 12;
    else if (scroll) scroll.scrollTop = scroll.scrollHeight;
  }, [fullPage, latestMessageId, sendingMessage]);

  const focusTodayReview = useCallback(() => {
    const anchor = todayReviewAnchor.current, scroll = conversationScroll.current;
    if (!anchor) return;
    if (fullPage && scroll) scroll.scrollTop += anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    else anchor.scrollIntoView({ block: "nearest" });
    anchor.focus({ preventScroll: true });
  }, [fullPage]);
  useEffect(() => { if (showTodayReview || localReview) focusTodayReview(); }, [showTodayReview, localReview, reviewVersion, latestMessageId, focusTodayReview]);


  useEffect(() => {
    if (!fullPage || !chatOptions || !optionsAnchor.current || !conversationScroll.current) return;
    const anchor = optionsAnchor.current, scroll = conversationScroll.current;
    scroll.scrollTop += anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    anchor.focus({ preventScroll: true });
  }, [chatOptions, fullPage]);
  useEffect(() => {
    if (!fullPage || !commanderRequest || !commanderAnchor.current || !conversationScroll.current) return;
    const anchor = commanderAnchor.current, scroll = conversationScroll.current;
    scroll.scrollTop += anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    anchor.focus({ preventScroll: true });
  }, [commanderRequest, fullPage]);

  const stopVoice = useCallback(() => {
    voiceEpoch.current += 1;
    if (voiceTimer.current) clearTimeout(voiceTimer.current);
    voiceTimer.current = null;
    const current = recognition.current;
    recognition.current = null;
    if (current) { current.onresult = null; current.onerror = null; current.onend = null; try { current.abort(); } catch {} }
  }, []);

  const stopFile = useCallback(() => {
    fileEpoch.current += 1;
    if (fileTimer.current) clearTimeout(fileTimer.current);
    fileTimer.current = null;
    const current = fileReader.current;
    fileReader.current = null;
    if (current?.readyState === FileReader.LOADING) current.abort();
  }, []);

  const applyPayload = useCallback((payload: CoachPayload) => {
    appliedVersion.current++;
    const card=(payload as CoachPayload & {protectedProfileAnswer?:unknown}).protectedProfileAnswer;
    setProfileAnswer(isProtectedProfileAnswer(card)?{athleteId,answer:card}:null);
    if (!payload.conversation || !Array.isArray(payload.conversation.messages)) throw new Error(es ? "La conversación recibida no es válida." : "The conversation response is invalid.");
    setMessages(payload.conversation.messages);
    setServerActions(coachPendingActions(payload));
    const next = payload.proposal || null;
    setProposal(next);
    const proposedSessions=[...new Set((next?.candidates||[]).flatMap(c=>c.sessionId?[c.sessionId]:[]))];
    if(proposedSessions.length===1)setSessionId(proposedSessions[0]);
    else if(payload.defaultSessionId)setSessionId(current=>current||payload.defaultSessionId!);
    setSelected({});
    const units = payload.displayUnits ?? unitsOf(null, es ? "es" : "en");
    setDisplayUnits(units); setUnitPreference(payload.unitPreference ?? "auto"); setEditing({});
    setEdits(Object.fromEntries((next?.candidates || []).map(candidate => [candidate.id, coachCandidateInput(candidate, units)])));
    setReceipt(verifiedCoachReceipt(payload));
    setSavedReceipt(verifiedCoachReceipt({ ok: payload.ok, receipt: payload.savedReceipt }));
    if (Array.isArray(payload.sessions)) setServerSessions(payload.sessions);
    if (payload.capabilities) setCapabilities(payload.capabilities);
    if (payload.mode) setMode(payload.mode);
    if (payload.imageStatus) setImageStatus(payload.imageStatus);
    setExternalStatus(payload.externalStatus || "");
    setExternalFailureReason(typeof payload.externalFailureReason==="string"?payload.externalFailureReason:"");
    if (payload.dialogueAction === "review_today") { setShowTodayReview(true); setReviewVersion(value=>value+1); }
    const area = payload.dialogueAction === "review_profile" ? "profile" : payload.dialogueAction === "review_cycle" ? "plan" : payload.dialogueAction === "review_races" ? "race" : null;
    if (area) setCommanderRequest({area,key:payload.conversation.messages.at(-1)?.id || "review"});
  }, [es,athleteId]);

  const request = useCallback(async (kind: NonNullable<typeof operation>, url: string, method = "GET", body?: unknown) => {
    if (busy.current) return null;
    busy.current = true;
    if(kind==="load"||kind==="send")setProfileAnswer(null);
    activeOperation.current = kind;
    const ticket = requestGate.current.begin();
    setOperation(kind); setError(""); setStatus("");
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; ticket.abort(); }, kind === "send" ? COACH_SEND_TIMEOUT : COACH_REQUEST_TIMEOUT);
    try {
      const response = await fetch(url, { method, cache: "no-store", signal: ticket.signal, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
      const payload = await readCoachResponse(response, es);
      if (!ticket.current() || !mounted.current) return null;
      return payload;
    } catch (cause) {
      if (!mounted.current || !ticket.latest()) return null;
      setError(timedOut
        ? (es ? "La solicitud tardó demasiado. Recarga la conversación para comprobar si se completó antes de intentarlo de nuevo." : "The request timed out. Reload the conversation to check whether it completed before trying again.")
        : (cause instanceof Error ? cause.message : (es ? "No se pudo conectar." : "Could not connect.")));
      if (method !== "GET") setNeedsReload(true);
      return null;
    } finally {
      clearTimeout(timeout);
      // A dismissed request must not unlock a newer request.
      if (ticket.latest()) {
        busy.current = false; activeOperation.current = null;
        if (mounted.current) setOperation(null);
      }
    }
  }, [es]);

  const load = useCallback(async () => {
    const payload = await request("load", "/api/assistant");
    if (!payload || !mounted.current) return;
    try {
      applyPayload(payload); setLoaded(true); setNeedsReload(false);
      if (coachSendWasRecorded(sendAttempt.current, payload.conversation?.messages || [])) {
        sendAttempt.current = null;
        setMessage(""); setSource("text"); setScreenshot(null); setExternalConsent(false); setPersonalDialogue(false); setAiReplyMemory(false); setImageConsent(false);
        setStatus(es ? "Tu solicitud ya está registrada. Se muestra la conversación actual; no hace falta volver a enviarla." : "Your request is already recorded. Showing the current conversation; you do not need to send it again.");
      }
      const attempt = confirmationAttempt.current;
      if (attempt && payload.proposal?.id === attempt.proposalId && payload.proposal.revision === attempt.revision && ["pending", "proposed"].includes(payload.proposal.status)) {
        setSelected(Object.fromEntries(attempt.candidates.map(candidate => [candidate.id, true])));
        setEdits(current => ({ ...current, ...Object.fromEntries(attempt.candidates.map(candidate => [candidate.id, coachCandidateInput(candidate, payload.displayUnits ?? unitsOf(null, es ? "es" : "en"))])) }));
      } else confirmationAttempt.current = null;
    }
    catch (cause) { setError((cause as Error).message); }
  }, [applyPayload, es, request]);

  useEffect(()=>{
    if(!loaded||offline)return;
    let active=true,controller:AbortController|null=null;
    const poll=async()=>{
      if(document.visibilityState!=="visible"||busy.current||commanderBusy||controller)return;
      const version=appliedVersion.current;controller=new AbortController();
      const timeout=window.setTimeout(()=>controller?.abort(),10000);
      try {
        const response=await fetch("/api/assistant",{cache:"no-store",signal:controller.signal});
        const next=await readCoachResponse(response,es);
        if(!active||!mounted.current||busy.current||version!==appliedVersion.current||!next.conversation)return;
        // Preserve unsaved proposal edits. A changed receipt/proposal requires deliberate reload.
        if((next.proposal?.id??null)!==(proposal?.id??null)||(next.proposal?.revision??null)!==(proposal?.revision??null)||(next.savedReceipt?.id??null)!==(savedReceipt?.id??null)) {
          setNeedsReload(true);setLiveStatus(es?"Hay cambios en otra ventana. Recarga para revisarlos; tus valores editados se conservan.":"Changes are available from another window. Reload to review; your edited values are retained.");return;
        }
        setMessages(current=>JSON.stringify(current)===JSON.stringify(next.conversation!.messages)?current:next.conversation!.messages);
        setLiveStatus(es?"Conversación actualizada mientras esta página está visible.":"Conversation checked while this page is visible.");
      }catch{if(active)setLiveStatus(es?"No se pudo actualizar la conversación. Los mensajes visibles pueden estar desactualizados.":"Conversation refresh unavailable. Visible messages may be stale.");}
      finally{window.clearTimeout(timeout);controller=null;}
    };
    const timer=window.setInterval(()=>void poll(),15000);
    return()=>{active=false;window.clearInterval(timer);controller?.abort();};
  },[loaded,offline,es,proposal?.id,proposal?.revision,savedReceipt?.id,commanderBusy]);

  function readReply(content:string) {
    const synthesis=window.speechSynthesis;
    const voice=synthesis?.getVoices().find(v=>v.localService&&v.lang.toLowerCase().startsWith(es?"es":"en"));
    if(!voice){setStatus(es?"No hay una voz local disponible. El texto sigue disponible; no se envió a un servicio de voz externo.":"No local voice is available. Read the text here; it was not sent to an external speech service.");return;}
    synthesis.cancel();const utterance=new SpeechSynthesisUtterance(content);utterance.voice=voice;utterance.lang=voice.lang;synthesis.speak(utterance);
  }
  useEffect(()=>()=>{window.speechSynthesis?.cancel();},[athleteId]);

  useEffect(() => {
    mounted.current = true;
    const gate = requestGate.current;
    const scope = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    setVoiceSupported(!!(scope.SpeechRecognition || scope.webkitSpeechRecognition));
    void load();
    const interrupt = () => {
      const submitted = activeOperation.current && activeOperation.current !== "load";
      requestGate.current.cancel(); busy.current = false; activeOperation.current = null;
      stopVoice(); stopFile(); setOperation(null); setSendingMessage(null); setListening(false); setImageBusy(false); setExternalConsent(false); setPersonalDialogue(false); setAiReplyMemory(false); setImageConsent(false);
      if (submitted) { setNeedsReload(true); setStatus(es ? "Solicitud interrumpida. Recarga para verificar el resultado." : "Request interrupted. Reload to verify the result."); }
    };
    window.addEventListener("popstate", interrupt);
    return () => { mounted.current = false; gate.cancel(); busy.current = false; activeOperation.current = null; stopVoice(); stopFile(); window.removeEventListener("popstate", interrupt); };
  }, [athleteId, es, load, stopFile, stopVoice]);

  function cancelRequest() {
    const submitted = activeOperation.current !== "load";
    requestGate.current.cancel(); busy.current = false; activeOperation.current = null; setOperation(null); setSendingMessage(null); setExternalConsent(false); setPersonalDialogue(false); setAiReplyMemory(false); setImageConsent(false);
    if (submitted) setNeedsReload(true);
    setStatus(es ? "Espera cancelada. Una solicitud ya enviada puede haberse completado; recarga para verificar." : "Stopped waiting. A submitted request may have completed; reload to verify.");
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || blocked || listening || voiceReview || imageBusy || (!message.trim() && !canSendImage)) return;
    setDictationError("");
    const outgoingImage = !personalDialogue && canSendImage ? { mimeType: screenshot!.mimeType, dataBase64: screenshot!.dataBase64 } : undefined;
    const outgoing: CoachSendBody = { ...(personalDialogue ? {manualDialogueConsent:true,messageOrigin:"athlete_authored" as const} : {}), message: message.trim(), source, externalConsent: personalDialogue || permissions.text, ...(permissions.text && aiReplyMemory ? {aiReplyMemoryConsent:true} : {}), ...((personalDialogue || permissions.text) ? { textProviderConsent: personalDialogue ? dialogueProvider : "openai" } : {}), ...(outgoingImage ? { image: outgoingImage, imageConsent: true, imageProviderConsent: "openai", imageSource:"manual_note" } : {}), ...(sessionId ? { sessionId } : {}) };
    sendAttempt.current = coachSendAttempt(sendAttempt.current, outgoing, () => crypto.randomUUID());
    const clientRequestId = sendAttempt.current.clientRequestId;
    setSendingMessage({ requestId: clientRequestId, content: outgoing.message || (es ? "Captura para revisar" : "Screenshot for review") });
    setImageConsent(false);
    const payload = await request("send", "/api/assistant", "POST", { ...outgoing, clientRequestId });
    if (mounted.current) setSendingMessage(current => current?.requestId === clientRequestId ? null : current);
    if (!payload || !mounted.current) return;
    try {
      applyPayload(payload);
      const latestReply = payload.conversation?.messages.filter(entry => entry.role === "assistant").at(-1);
      const reviewToday = (payload.dialogueAction === "review_today" || opensTodayWorkout(outgoing.message)) && latestReply?.safetyReviewRequired !== true;
      setShowTodayReview(reviewToday);
      if (reviewToday) setReviewVersion(value => value + 1);
      const reviewArea = !reviewToday && !latestReply?.localReview && latestReply?.safetyReviewRequired !== true ? coachReviewArea(outgoing.message) : null;
      if (reviewArea && (!payload.dialogueAction || payload.dialogueAction === "none")) {
        if (reviewArea === "history") setSessionId("");
        setChatOptions(false);
        setCommanderRequest({area:reviewArea === "history" ? "session" : reviewArea,key:latestReply?.id || clientRequestId});
      }
      sendAttempt.current = null; setMessage(""); setSource("text"); if (outgoingImage) setScreenshot(null);
      setStatus(payload.replayed
        ? (es ? "Esta solicitud ya estaba registrada. Se muestra la conversación actual." : "This request was already recorded. Showing the current conversation.")
        : "");
    } catch (cause) { setError((cause as Error).message); setNeedsReload(true); }
  }

  async function confirm() {
    if (busy.current || blocked || !activeProposal) return;
    let candidates: CoachCandidate[];
    try {
      candidates = activeProposal.candidates.filter(candidate => selected[candidate.id]).map(candidate => editedCoachCandidate(candidate, edits[candidate.id] ?? "", displayUnits));
      if (!candidates.length || candidates.some(candidate => candidate.kind === "workout_feedback" && !candidate.sessionId)) throw new Error("selection");
    } catch { setError(es ? "Selecciona los datos que deseas confirmar e introduce valores válidos. Los resultados requieren una sesión concreta." : "Select the facts to confirm and enter valid values. Workout results require a specific session."); return; }
    confirmationAttempt.current = coachConfirmationAttempt(confirmationAttempt.current, activeProposal, candidates, () => crypto.randomUUID());
    const payload = await request("confirm", "/api/assistant/confirm", "POST", { proposalId: activeProposal.id, expectedRevision: activeProposal.revision, candidates, idempotencyKey: confirmationAttempt.current.key, confirmed: true });
    if (!payload || !mounted.current) return;
    const verified = verifiedCoachReceipt(payload, activeProposal.id, candidates);
    if (!verified) { setNeedsReload(true); setError(es ? "No recibimos un comprobante verificable. Recarga antes de repetir; no se ha confirmado el guardado." : "No verifiable receipt was returned. Reload before retrying; saving is unconfirmed."); return; }
    try {
      applyPayload(payload); setReceipt(verified); confirmationAttempt.current = null;
      setStatus(verified.applied.length > 0 ? (es ? "Cambios confirmados y guardados. Los pasos pendientes se muestran abajo." : "Confirmed changes saved. Any pending steps are listed below.") : (es ? "Revisión registrada. No se han aplicado cambios al check-in ni al plan." : "Review recorded. No check-in or plan changes have been applied."));
      if (verified.applied.length > 0) { setReviewVersion(value => value + 1); await onConfirmed(); }
    } catch { if (mounted.current) setError(es ? "El comprobante confirma el guardado, pero no pudimos actualizar la vista. Recarga la página." : "The receipt confirms saving, but this view could not refresh. Reload the page."); }
  }

  async function dismissProposal() {
    if (!activeProposal || blocked || busy.current) return;
    const payload = await request("cancel", "/api/assistant/cancel", "POST", { proposalId: activeProposal.id });
    if (!payload || !mounted.current) return;
    if (payload.cancelled !== true) { setNeedsReload(true); setError(es ? "No se pudo verificar que la propuesta se descartó." : "Could not verify that the proposal was dismissed."); return; }
    try { applyPayload(payload); setStatus(es ? "Propuesta descartada. Tus datos no han cambiado." : "Proposal dismissed. Your facts have not changed."); }
    catch (cause) { setError((cause as Error).message); setNeedsReload(true); }
  }

  async function clearConversation() {
    if (blocked || busy.current) return;
    const payload = await request("clear", "/api/assistant", "DELETE", { confirmed: true });
    if (!payload || !mounted.current) return;
    if (payload.cleared !== true) { setNeedsReload(true); setError(es ? "No se ha confirmado el borrado de la conversación." : "Clearing the conversation is unconfirmed."); return; }
    try {
      applyPayload(payload); setClearReview(false); setMessage(""); setSource("text"); setScreenshot(null); setExternalConsent(false); setPersonalDialogue(false); setAiReplyMemory(false); setImageConsent(false); setVoiceReview(false); setTranscript(""); setDictationError(""); confirmationAttempt.current = null; sendAttempt.current = null;
      setShowTodayReview(false);
      setStatus(es ? "Conversación borrada. Se conservan tus datos confirmados y el registro de cambios." : "Conversation cleared. Confirmed athlete facts and the change audit are retained.");
    } catch (cause) { setError((cause as Error).message); setNeedsReload(true); }
  }

  function chooseScreenshot(file: File | undefined) {
    setImageSource("unknown");setImageConsent(false);
    stopFile(); setImageBusy(false); setScreenshot(null); setExternalConsent(false); setPersonalDialogue(false); setAiReplyMemory(false); setImageConsent(false); setError("");
    if (!file) return;
    const invalid = validateCoachImage(file);
    if (invalid) { setError(invalid === "type" ? (es ? "Elige un archivo PNG, JPEG o WebP." : "Choose a PNG, JPEG or WebP file.") : (es ? "La captura debe contener datos y pesar como máximo 2 MB." : "The screenshot must be nonempty and at most 2 MB.")); return; }
    const epoch = fileEpoch.current;
    const reader = new FileReader(); fileReader.current = reader; setImageBusy(true);
    fileTimer.current = setTimeout(() => { if (epoch !== fileEpoch.current || !mounted.current) return; stopFile(); setImageBusy(false); setError(es ? "No se pudo leer la captura a tiempo. Inténtalo de nuevo." : "Reading the screenshot timed out. Try again."); }, 10_000);
    const finish = () => { if (fileTimer.current) clearTimeout(fileTimer.current); fileTimer.current = null; fileReader.current = null; setImageBusy(false); };
    reader.onload = () => {
      if (epoch !== fileEpoch.current || !mounted.current) return;
      finish();
      if (typeof reader.result !== "string" || !reader.result.startsWith(`data:${file.type};base64,`)) { setError(es ? "No se pudo leer la captura." : "Could not read the screenshot."); return; }
      setScreenshot({ name: file.name, mimeType: file.type as Screenshot["mimeType"], dataUrl: reader.result, dataBase64: reader.result.slice(reader.result.indexOf(",") + 1) });
    };
    reader.onerror = () => { if (epoch !== fileEpoch.current || !mounted.current) return; finish(); setError(es ? "No se pudo leer la captura." : "Could not read the screenshot."); };
    try { reader.readAsDataURL(file); } catch { stopFile(); setImageBusy(false); setError(es ? "No se pudo abrir la captura. Elige otro archivo." : "Could not open the screenshot. Choose another file."); }
  }

  function startVoice() {
    if (blocked || busy.current || listening || voiceReview || imageBusy || recognition.current) return;
    const scope = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    const Constructor = scope.SpeechRecognition || scope.webkitSpeechRecognition;
    if (!Constructor) { setVoiceSupported(false); textInput.current?.focus(); return; }
    stopVoice();
    setDictationError(""); setStatus("");
    const epoch = voiceEpoch.current;
    let rec: Recognition;
    try { rec = new Constructor(); }
    catch (cause) { setDictationError(coachDictationError(cause instanceof Error ? cause.name : "", es)); return; }
    recognition.current = rec;
    voiceBaseDraft.current = message.trim();
    rec.lang = es ? "es-ES" : "en-US"; rec.interimResults = true; rec.continuous = false;
    let heard = ""; let lowConfidence = false;
    const current = () => mounted.current && epoch === voiceEpoch.current;
    rec.onresult = event => {
      if (!current()) return;
      heard = Array.from(event.results).map(result => { if (result.isFinal && result[0].confidence > 0 && result[0].confidence < 0.65) lowConfidence = true; return result[0].transcript; }).join(" ").slice(0, COACH_MESSAGE_LIMIT);
      const draft = [voiceBaseDraft.current, heard].filter(Boolean).join("\n").slice(0, COACH_MESSAGE_LIMIT);
      setTranscript(draft); setMessage(draft); setSource("voice");
    };
    rec.onerror = event => { if (!current()) return; stopVoice(); setListening(false); setVoiceReview(!!heard.trim()); setDictationError(coachDictationError(event.error, es)); };
    rec.onend = () => {
      if (!current()) return;
      stopVoice(); setListening(false); setVoiceReview(!!heard.trim());
      setStatus(heard.trim() ? (lowConfidence ? (es ? "Algunas palabras no se oyeron con claridad. Corrige la transcripción antes de usarla." : "Some words were unclear. Correct the transcript before using it.") : (es ? "Revisa la transcripción. Todavía no se ha enviado." : "Review the transcript. It has not been sent.")) : (es ? "No se recibió una transcripción. Puedes intentarlo de nuevo o escribir." : "No transcript was received. Try again or type your message."));
    };
    setTranscript(""); setVoiceReview(false); setListening(true);
    voiceTimer.current = setTimeout(() => { if (!current()) return; stopVoice(); setListening(false); setVoiceReview(!!heard.trim()); setStatus(es ? "Se alcanzó el límite de un minuto. Revisa el texto antes de usarlo." : "The one-minute limit was reached. Review the text before using it."); }, COACH_VOICE_TIMEOUT);
    try { rec.start(); } catch (cause) { stopVoice(); setListening(false); setDictationError(coachDictationError(cause instanceof Error ? cause.name : "", es)); }
  }

  function finishVoice() {
    try { recognition.current?.stop(); }
    catch {
      stopVoice(); setListening(false); setVoiceReview(!!transcript.trim());
      setDictationError(coachDictationError("", es));
    }
  }

  function useTranscript() {
    if (!transcript.trim() || listening || blocked) return;
    const combined = transcript.trim();
    if (combined.length > COACH_MESSAGE_LIMIT) { setError(es ? "El texto supera el límite. Acorta el mensaje antes de añadir la transcripción." : "The text exceeds the limit. Shorten your message before adding the transcript."); return; }
    setMessage(combined); setSource("voice"); setVoiceReview(false); setTranscript(""); setDictationError(""); textInput.current?.focus();
    setStatus(es ? "Transcripción revisada añadida al mensaje. Pulsa Enviar para conversar; no guarda datos por sí sola." : "Reviewed transcript added to your message. Press Send to chat; this does not save athlete facts.");
  }

  const pendingActions = [...new Set([...serverActions, ...(receipt?.pendingActions || []), ...(proposal && !["cancelled", "superseded"].includes(proposal.status) ? proposal.pendingActions || [] : [])])];
  const confirmationReceipt = receipt?.applied.length ? receipt : savedReceipt;
  const pendingDrafts = [...(receipt?.checkinDraft || []), ...(receipt?.planDraft || [])];
  const selectedCount = activeProposal?.candidates.filter(candidate => selected[candidate.id]).length || 0;

  return <section id="jasai" aria-labelledby={`${id}-title`} className={fullPage ? "coach-chat-page" : "card space-y-4 scroll-mt-24 min-w-0"} lang={es ? "es" : "en"}>
    <header className="space-y-2">
      {fullPage && <Link href="/today" className={`text-sm underline ${focus}`}>{es ? "← Volver a Hoy" : "← Back to Today"}</Link>}
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 id={`${id}-title`} className="font-display text-xl font-bold">JMM Koach</h2>
        {fullPage ? <button type="button" className={`${secondaryClass} min-h-11`} aria-expanded={chatOptions} aria-controls={`${id}-options`} onClick={()=>setChatOptions(value=>!value)}>{es ? "Opciones del chat" : "Chat options"}</button> : <a href="/coach" target="_blank" rel="noopener noreferrer" className={`text-sm underline min-h-11 inline-flex items-center ${focus}`}>{es ? "Abrir chat en otra ventana" : "Open chat in another window"}</a>}
      </div>
      <p className="text-xs text-slate-600" role="status">{personalDialogue ? providerName + (es ? " · Conversación personal activa" : " · Personal conversation active") : (textConfigured || capabilities.deepSeek) ? (es ? "Chat con IA disponible" : "AI chat available") : (es ? "JMM local · Conversación con IA sin conectar" : "Local JMM · Personal AI not connected")}</p>
    </header>
    <div ref={conversationScroll} className={fullPage ? "coach-chat-scroll space-y-4" : "space-y-4"}>
    {(!fullPage || !messages.length) && <>
    <div className="flex flex-wrap gap-2" aria-label={es ? "Iniciar conversación" : "Conversation starters"}>
      <button type="button" className={secondaryClass} disabled={blocked} onClick={() => { setReviewVersion(value => value + 1); setShowTodayReview(true); focusTodayReview(); }}>{es ? "Ver entrenamiento de hoy" : "Review today’s workout"}</button>
      <button type="button" className={secondaryClass} disabled={blocked} onClick={() => { setMessage(es ? "Ayúdame con la alimentación de hoy." : "Help me with today’s fueling."); textInput.current?.focus(); }}>{es ? "Alimentación" : "Fueling"}</button>
      <button type="button" className={secondaryClass} disabled={blocked} onClick={() => { setMessage(es ? "Quiero registrar el resultado de mi sesión." : "I want to log my workout result."); textInput.current?.focus(); }}>{es ? "Registrar resultado" : "Log a result"}</button>
    </div>
    </>}
    {operation && <div role="status" className="flex flex-wrap items-center gap-3 text-sm"><span>{operation === "load" ? (es ? "Cargando conversación…" : "Loading conversation…") : operation === "confirm" ? (es ? "Comprobando y guardando…" : "Verifying and saving…") : (es ? "Procesando solicitud…" : "Processing request…")}</span><button type="button" className={secondaryClass} onClick={cancelRequest}>{es ? "Dejar de esperar" : "Stop waiting"}</button></div>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {status && <p role="status" className="rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{status}</p>}
    {(!loaded || needsReload) && !operation && <button type="button" className={secondaryClass} disabled={offline} onClick={() => void load()}>{es ? "Recargar conversación" : "Reload conversation"}</button>}
    {offline && <p role="status" className="text-sm text-amber-900">{es ? "Sin conexión. Conéctate antes de enviar mensajes o confirmar cambios." : "Offline. Reconnect before sending messages or confirming changes."}</p>}
    <ol ref={history} className={fullPage ? "space-y-4 min-w-0" : "min-h-32 max-h-[40vh] sm:max-h-[55vh] overflow-y-auto overscroll-contain space-y-3 rounded-lg border p-3"} aria-label={es ? "Historial de conversación" : "Conversation history"} aria-live="polite" aria-relevant="additions" tabIndex={0}>
      {messages.map(entry => <li key={entry.id} className={`coach-chat-message rounded-2xl p-3 sm:p-4 ${entry.role === "user" ? "coach-chat-message-user bg-ocean-50 ml-6 sm:ml-20" : "bg-white border border-slate-100 mr-2"}`}>
        <p className="text-xs font-semibold text-slate-700">{entry.role === "user" ? (es ? "Tú" : "You") : "JMM Koach"} · {sourceLabel(entry.source, es)} <time className={fullPage ? "sr-only" : undefined} dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString(es ? "es" : "en")}</time></p>
        <p className="mt-1 whitespace-pre-wrap break-words">{entry.content}</p>
        {entry.role==="assistant"&&<button type="button" className="underline text-sm mt-2" onClick={()=>readReply(entry.content)}>{es?"Escuchar con voz local":"Read aloud with local voice"}</button>}
      </li>)}
      {sendingMessage && <li className="rounded-lg bg-ocean-50 p-3"><p className="text-xs font-semibold text-slate-700">{es ? "Tú · Enviando…" : "You · Sending…"}</p><p className="mt-1 whitespace-pre-wrap break-words">{sendingMessage.content}</p></li>}
      {loaded && !sendingMessage && !messages.length && <li className="text-sm text-slate-700">{es ? "Haz una pregunta sobre tu entrenamiento. Por ejemplo: «¿Qué es el RPE?» o «Tengo una hora para trabajar el VO₂max en pista»." : "Ask a training question. For example: “What is RPE?” or “I have an hour for VO₂max training on the track.”"}</li>}
    </ol>


    {(localReview || showTodayReview) && <div ref={todayReviewAnchor} tabIndex={-1} className={focus}>
      {localReview === "race_plan" && !offline && <CoachRacePlan key={`${athleteId}:${latestMessageId}`} es={es} imperial={displayUnits==="imperial"} />}
      {localReview === "recovery" && <CoachRecoveryReview es={es} />}
      {localReview === "garmin" && !offline && <CoachGarminDeliveryStatus key={`${athleteId}:${latestMessageId}`} sessions={allSessions} initialSessionId={sessionId || undefined} es={es} />}
      {bridge && showTodayReview && <a href="/today" className="block p-4 underline">{es?"Ver el entrenamiento de Nolio":"View Nolio workout"}</a>}
      {!bridge && !localReview && showTodayReview && <CoachTodayReview key={`${athleteId}:${reviewVersion}`} es={es} selectedId={sessionId} onSelect={setSessionId} onSaved={async () => { await onConfirmed(); await load(); }} onClose={() => setShowTodayReview(false)} />}
    </div>}
    <div ref={commanderAnchor} tabIndex={-1} className={focus}><CoachCommanderWorkspace compact={fullPage} requestedArea={commanderRequest?.area} requestKey={commanderRequest?.key} athleteId={athleteId} es={es} messages={messages} sessionId={sessionId} sessions={allSessions} onSelectSession={setSessionId} disabled={offline||!loaded||needsReload||!!operation} onBusy={setCommanderBusy} onSaved={async()=>{setReviewVersion(value=>value+1);await onConfirmed();await load();}}/></div>

    {(!fullPage || messages.filter(entry=>entry.role==="assistant").at(-1)?.needsHumanReview===true) && <CoachReviewRequest messages={messages} es={es} disabled={blocked} />}
    {coachTextStatusMessage(externalStatus, es,externalFailureReason) && <p role="status" className="text-xs text-slate-700">{coachTextStatusMessage(externalStatus, es,externalFailureReason)}</p>}
    {profileAnswer&&<section className="rounded-xl border border-ocean-200 p-4 space-y-2" aria-label={es?"Datos del atleta en JMM":"Athlete facts in JMM"}><h3 className="font-semibold">{profileAnswer.title}</h3><p>{profileAnswer.answer}</p><dl className="space-y-2">{profileAnswer.fields.map((f,i)=><div key={i}><dt>{f.label}</dt><dd>{f.display} · {f.observedAt??(es?"fecha sin verificar":"date unverified")} · {f.source==="athlete_reported_reference"?(es?"declarado por el atleta":"athlete report"):(es?"perfil guardado; fuente sin verificar":"saved profile; source unverified")}<details className="text-sm"><summary className="cursor-pointer">{es?"Datos de origen":"Source details"}</summary><p>{f.note}</p></details></dd></div>)}</dl>{profileAnswer.clarification&&<p>{profileAnswer.clarification}</p>}<p className="text-xs">{es?"Resultado local; no se envía al modelo ni se guarda en el historial del chat.":"Local result; not sent to the model or stored in chat history."}</p></section>}
    {imageStatus === "extracted" && <p className="text-xs text-slate-700">{es ? "Captura analizada por OpenAI. Verifica cada valor, fecha y unidad antes de confirmar; el análisis puede equivocarse." : "Screenshot analyzed by OpenAI. Check every value, date and unit before confirming; extraction can be wrong."}</p>}
    {(imageStatus === "unavailable" || imageStatus === "not_configured") && <p className="text-xs text-amber-900">{es ? "No se pudo analizar la captura. Escribe los datos visibles para revisarlos; no se han inventado valores." : "The screenshot could not be analyzed. Type its visible details for review; no values were guessed."}</p>}
    {activeProposal && <details open key={activeProposal.id} className="rounded-xl border border-ocean-300 p-4 space-y-3">
      <summary className={`cursor-pointer font-semibold ${focus}`}>{es ? `Revisar ${activeProposal.candidates.length} datos propuestos · Sin guardar` : `Review ${activeProposal.candidates.length} proposed facts · Not saved`}</summary>
      <p className="text-sm text-slate-700">{es ? "Selecciona solo los datos correctos. Puedes editar el valor o dejarlo sin seleccionar. El perfil, los resultados y los cambios de una sesión seleccionada se guardan al confirmar. El check-in mantiene su revisión; editar retira la aprobación anterior." : "Select only correct facts. Edit a value or leave it unselected. Profile facts, workout results and selected unfinished workout edits save on confirmation. Check-in keeps its own review; an edit removes previous approval."}</p>
      {activeProposal.candidates.some(c => c.kind === "profile") && <>
        <p className="text-sm">{es ? "Los cambios del perfil no reescriben un plan aprobado. Una propuesta de plan se revisa por separado y cada sesión mantiene su aprobación." : "Profile changes do not rewrite an approved plan. A plan preview is reviewed separately, and each workout keeps its own approval."}</p>
        <p className="text-xs">{es ? "Unidades del perfil" : "Profile display units"}: {displayUnits === "imperial" ? (es ? "Imperiales" : "Imperial") : (es ? "Métricas" : "Metric")} · {unitPreference === "auto" ? (es ? "automáticas por idioma" : "automatic by language") : (es ? "elección guardada" : "saved choice")}. <Link href="/settings" className="underline">{es ? "Cambiar unidades" : "Change display units"}</Link></p>
      </>}
      {activeProposal.candidates.map(candidate => {
        const target = allSessions.find(session => session.id === candidate.sessionId);
        const ambiguous = (candidate.kind === "workout_feedback" || candidate.kind === "workout_plan") && !candidate.sessionId;
        const candidateId = `${id}-${candidate.id}`;
        let previewValue: CoachCandidate["value"] | undefined;
        try { previewValue = editedCoachCandidate(candidate, edits[candidate.id] ?? "", displayUnits).value; } catch { /* Invalid edits cannot be approved by the service. */ }
        const lockedValue = ["swimObservation", "swimPaceBase", "indoor"].includes(candidate.field);
        const displayUnit = lockedValue ? null : coachCandidateUnit(candidate, displayUnits);
        return <fieldset key={candidate.id} disabled={blocked || ambiguous} className="rounded-lg border p-3 space-y-2 min-w-0">
          <legend className="px-1 font-semibold">{fieldLabel(candidate.field, es)}</legend>
          <label className="flex items-center gap-2 min-h-8"><input type="checkbox" className={`h-5 w-5 ${focus}`} checked={!!selected[candidate.id]} onChange={event => setSelected(current => ({ ...current, [candidate.id]: event.target.checked }))} />{es ? "Incluir al confirmar" : "Include in confirmation"}</label>
          {candidate.kind === "profile" && candidate.field !== "swimObservation" && <ProfileProposalComparison candidate={candidate} beforeValue={activeProposal.beforeValues?.[candidate.field]} afterValue={previewValue} units={displayUnits} es={es} />}
          {lockedValue ? <p className="text-sm">{displayValue(candidate, candidate.value, displayUnits, es)}</p> : <>
          <button type="button" className={secondaryClass} onClick={() => setEditing(current => ({ ...current, [candidate.id]: true }))}>{es ? "Editar" : "Edit"}</button>
          <label htmlFor={candidateId} className="block text-sm font-medium">{es ? "Valor" : "Value"}{displayUnit ? ` (${displayUnit})` : ""}</label>
          {typeof candidate.value === "boolean" ? <select id={candidateId} disabled={!editing[candidate.id]} className={inputClass} value={edits[candidate.id] ?? ""} onChange={event => setEdits(current => ({ ...current, [candidate.id]: event.target.value }))}><option value="true">{es ? "Sí" : "Yes"}</option><option value="false">{es ? "No" : "No"}</option></select> : VALUE_CHOICES[candidate.field] ? <select id={candidateId} disabled={!editing[candidate.id]} className={inputClass} value={edits[candidate.id] ?? ""} onChange={event => setEdits(current => ({ ...current, [candidate.id]: event.target.value }))}>{VALUE_CHOICES[candidate.field].map(([value, en, spanish]) => <option key={value} value={value}>{es ? spanish : en}</option>)}</select> : <input id={candidateId} disabled={!editing[candidate.id]} className={inputClass} type={typeof candidate.value === "number" && !(candidate.field === "heightCm" && displayUnits === "imperial") ? "number" : "text"} step="any" maxLength={500} value={edits[candidate.id] ?? ""} onChange={event => setEdits(current => ({ ...current, [candidate.id]: event.target.value }))} />}
          </>}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-sm text-slate-700">
            <div><dt className="inline font-medium">{es ? "Campo: " : "Field: "}</dt><dd className="inline break-words">{candidate.field}</dd></div>
            <div><dt className="inline font-medium">{es ? "Unidad: " : "Unit: "}</dt><dd className="inline">{displayUnit || (es ? "No aplica" : "Not applicable")}</dd></div>
            <div><dt className="inline font-medium">{es ? "Fecha: " : "Date: "}</dt><dd className="inline">{candidate.observedDate || (es ? "Perfil, sin fecha" : "Profile, no date")}</dd></div>
            <div><dt className="inline font-medium">{es ? "Fuente: " : "Source: "}</dt><dd className="inline">{sourceLabel(candidate.source, es)}</dd></div>
          </dl>
          <p className="text-sm break-words"><span className="font-medium">{es ? "Evidencia: " : "Evidence: "}</span>{candidate.evidence}</p>
          {(candidate.kind === "workout_feedback" || candidate.kind === "workout_plan") && <p className="text-sm font-medium">{es ? "Sesión: " : "Workout: "}{target ? `${target.date} · ${target.title} · ${target.sport}` : candidate.sessionId || (es ? "Sin seleccionar. Elige una sesión en Herramientas opcionales y vuelve a enviar los detalles." : "Not selected. Choose a workout in Optional tools and send the details again.")}</p>}
          {candidate.kind === "profile" && candidate.field === "goal" && <p className="text-sm text-slate-700">{es ? "Este es tu objetivo aspiracional. No demuestra tu capacidad actual ni cambia el plan por sí solo." : "This is your aspirational goal. It does not establish current ability or change the plan by itself."}</p>}
          {!isSaveable(candidate) && <p className="text-sm font-medium text-amber-900">{es ? "Pendiente: confirmar aquí no aplica este cambio." : "Pending: confirming here does not apply this change."}</p>}
          {candidate.warnings?.map((warning, index) => <p key={index} className="text-sm text-amber-900">{warning}</p>)}
        </fieldset>;
      })}
      <div className="flex flex-wrap gap-2"><button type="button" className={primaryClass} disabled={blocked || selectedCount === 0} onClick={() => void confirm()}>{es ? `Aprobar cambios (${selectedCount})` : `Approve changes (${selectedCount})`}</button><button type="button" className={secondaryClass} disabled={blocked} onClick={() => void dismissProposal()}>{es ? "Cancelar" : "Cancel"}</button></div>
      <p className="text-xs text-slate-700">{es ? "Si la fecha, unidad o sesión no es correcta, descarta la propuesta y aclárala en un mensaje nuevo." : "If the date, unit or workout is wrong, dismiss the proposal and clarify it in a new message."}</p>
    </details>}
    {confirmationReceipt && <div className="rounded-lg border border-green-700 bg-green-50 p-3 space-y-2">
      <details open={!fullPage} className="space-y-2" role="status">
      <summary className={`cursor-pointer font-semibold ${focus}`}>{confirmationReceipt.applied.length ? (es ? "Cambios guardados con comprobante" : "Saved changes with receipt") : (es ? "Revisión registrada; cambios pendientes" : "Review recorded; changes pending")}</summary>
      {confirmationReceipt.applied.length > 0 && <ul className="text-sm list-disc pl-5">{confirmationReceipt.applied.map(entry => <li key={entry.candidateId}>{fieldLabel(entry.field, es)}: {entry.kind === "profile" ? `${displayValue({ field: entry.field, unit: entry.field === "ftp" ? "W" : entry.field === "weeklyHours" ? "h/week" : null }, entry.previousValue, displayUnits, es)} → ` : ""}{displayValue({ field: entry.field, unit: entry.field === "ftp" ? "W" : entry.field === "weeklyHours" ? "h/week" : null }, entry.value, displayUnits, es)}{entry.observedDate ? ` · ${entry.observedDate}` : ""}</li>)}</ul>}
      {confirmationReceipt.applied.some(entry => entry.kind === "profile") && <p className="text-sm">{es ? "El perfil se guardó; el plan aprobado no se reescribió. Para corregir un valor, revisa el perfil actual y guarda una nueva revisión." : "Profile saved; the approved plan was not rewritten. To correct a value, review the current profile and save a new revision."} <Link href="/training" className="underline">{es ? "Revisar una propuesta de plan por separado" : "Review a separate plan preview"}</Link></p>}
      <p className="text-xs text-slate-700 break-all">{es ? "Comprobante" : "Receipt"}: {confirmationReceipt.id} · <time dateTime={confirmationReceipt.confirmedAt}>{new Date(confirmationReceipt.confirmedAt).toLocaleString(es ? "es" : "en")}</time></p>
      </details>
      {confirmationReceipt.applied.some(entry => entry.kind === "profile") && <Link href="/settings" className={`text-sm underline min-h-11 inline-flex items-center ${focus}`}>{es ? "Revisar perfil guardado" : "Revise saved profile"}</Link>}
    </div>}
    {!!pendingActions.length && <div className="rounded-lg border border-amber-400 bg-amber-50 p-3 space-y-2">
      <h3 className="font-semibold">{es ? "Siguiente paso pendiente" : "Pending next step"}</h3>
      <p className="text-sm">{es ? "Los valores del check-in aún requieren revisión. Después de guardar cambios de entrenamiento, revisa el check-in y la estructura antes de entrenar o publicar." : "Check-in values still need review. After saving workout changes, review your check-in and the structure before training or publishing."}</p>
      {pendingDrafts.length > 0 && <><p className="text-sm">{es ? "Valores revisados para introducir en esa pantalla:" : "Reviewed values to enter in that screen:"}</p><ul className="list-disc pl-5 text-sm">{pendingDrafts.map(candidate => <li key={candidate.id}>{fieldLabel(candidate.field, es)}: {displayValue(candidate, candidate.value, displayUnits, es)} · {candidate.observedDate || "—"} · {sourceLabel(candidate.source, es)}</li>)}</ul></>}
      <div className="flex flex-wrap gap-2">{pendingActions.includes("review_checkin") && <Link className={secondaryClass} href="/checkin">{es ? "Completar check-in actual" : "Complete current check-in"}</Link>}{pendingActions.includes("review_plan") && <Link className={secondaryClass} href="/training">{es ? "Revisar plan" : "Review plan"}</Link>}</div>
    </div>}

    <section ref={optionsAnchor} id={`${id}-options`} tabIndex={-1} hidden={fullPage && !chatOptions && !listening && !voiceReview && !dictationError} className="space-y-3" aria-label={es ? "Opciones del chat" : "Chat options"}>
      {fullPage && messages.filter(entry=>entry.role==="assistant").at(-1)?.needsHumanReview!==true && <CoachReviewRequest messages={messages} es={es} disabled={blocked} />}
      {fullPage && <div className="flex flex-wrap gap-2" aria-label={es ? "Revisar datos en JMM" : "Review records in JMM"}>
        {!!messages.length && <button type="button" className={secondaryClass} disabled={blocked} onClick={() => { setChatOptions(false); setReviewVersion(value=>value+1); setShowTodayReview(true); }}>{es ? "Ver entrenamiento de hoy" : "Review today’s workout"}</button>}
        {([['profile','Profile & schedule','Perfil y horario'],['plan','Plan preview','Vista previa del plan'],['race','Race & venue','Carrera y sede'],['session','Workout steps','Pasos de la sesión']] as const).map(([area,en,spanish])=><button key={area} type="button" className={secondaryClass} disabled={blocked} onClick={()=>{setChatOptions(false);setCommanderRequest({area,key:crypto.randomUUID()});}}>{es?spanish:en}</button>)}
      </div>}
      <details open={listening || voiceReview || !!dictationError || undefined} className="text-sm"><summary className={`cursor-pointer ${focus}`}>{es ? "Voz: privacidad y revisión" : "Voice: privacy & review"}</summary>
      <div role="group" aria-labelledby={`${id}-dictation-title`} className="rounded-lg border border-ocean-200 bg-ocean-50 p-3 space-y-2 min-w-0">
        <h3 id={`${id}-dictation-title`} className="text-sm font-semibold">{es ? "Dictar un mensaje" : "Dictate a message"}</h3>
        <p id={`${id}-dictation-help`} className="text-xs text-slate-700">{es ? "Dictado en español. Tu navegador puede enviar el audio a su proveedor de reconocimiento. Revisa el texto antes de usarlo; el micrófono nunca guarda datos ni envía tu mensaje automáticamente." : "English dictation. Your browser may send audio to its speech-recognition provider. Review the text before using it; the microphone never saves facts or sends your message automatically."}</p>
        {!listening ? <button type="button" className={`${secondaryClass} min-h-11 max-w-full whitespace-normal disabled:opacity-50`} aria-describedby={`${id}-dictation-help`} disabled={blocked || voiceReview || imageBusy || voiceSupported !== true} onClick={startVoice}>{es ? "Iniciar dictado" : "Start dictation"}</button> : <div className="flex flex-wrap items-center gap-2"><span role="status">{es ? "Escuchando…" : "Listening…"}</span><button type="button" className={`${secondaryClass} min-h-11 max-w-full whitespace-normal`} onClick={finishVoice}>{es ? "Terminar y revisar" : "Stop and review"}</button><button type="button" className={`${secondaryClass} min-h-11 max-w-full whitespace-normal`} onClick={() => { stopVoice(); setListening(false); setVoiceReview(false); setTranscript(""); setMessage(voiceBaseDraft.current); setSource("text"); }}>{es ? "Cancelar dictado" : "Cancel dictation"}</button></div>}


        {(voiceReview || listening) && <div className="space-y-2"><label className="block font-medium" htmlFor={`${id}-transcript`}>{es ? "Revisa y corrige la transcripción" : "Review and correct the transcript"}</label><textarea id={`${id}-transcript`} className={`${inputClass} !text-base`} rows={3} value={transcript} maxLength={COACH_MESSAGE_LIMIT} disabled={listening || blocked} onChange={event => { setTranscript(event.target.value); setMessage(event.target.value); }} />{!listening && <div className="flex flex-wrap gap-2"><button type="button" className={`${secondaryClass} min-h-11 max-w-full whitespace-normal`} disabled={blocked || !transcript.trim()} onClick={useTranscript}>{es ? "Usar transcripción revisada" : "Use reviewed transcript"}</button><button type="button" className={`${secondaryClass} min-h-11 max-w-full whitespace-normal`} onClick={() => { setVoiceReview(false); setTranscript(""); setMessage(voiceBaseDraft.current); setSource("text"); }}>{es ? "Descartar transcripción" : "Discard transcript"}</button></div>}</div>}
      </div>
      </details>
      <details className="rounded-lg border p-3">
        <summary className={`cursor-pointer text-sm font-medium ${focus}`}>{es ? "Herramientas opcionales: registro, imágenes e IA" : "Optional tools: logging, images & AI"}</summary>
        <div className="mt-3 space-y-3">
      <label className="block text-sm font-medium" htmlFor={`${id}-session`}>{es ? "Sesión sobre la que hablas (para registrar resultados)" : "Workout you are discussing (for logging results)"}</label>
      <select id={`${id}-session`} className={inputClass} value={sessionId} disabled={blocked || listening} onChange={event => setSessionId(event.target.value)}>
        <option value="">{es ? "Sin sesión seleccionada" : "No workout selected"}</option>
        {allSessions.map(session => <option value={session.id} key={session.id}>{session.date} · {session.title} · {session.sport}</option>)}
      </select>
      <p className="text-xs text-slate-700">{es ? "Comprueba la fecha y el deporte. No se adivina qué sesión debe recibir los resultados. Si no aparece, abre Entrenamiento." : "Check the date and sport. We do not guess which workout should receive results. If it is missing, open Training."} <Link className={`underline ${focus}`} href="/training">{es ? "Entrenamiento" : "Training"}</Link></p>


    {!personalDialogue && <CoachAiConsent es={es} enabled={externalConsent} configured={textConfigured} disabled={blocked} onChange={value=>{setExternalConsent(value);if(!value)setAiReplyMemory(false);}} memory={aiReplyMemory} onMemoryChange={setAiReplyMemory} />}
      <div className="rounded-lg border p-3 space-y-2">
        <label htmlFor={`${id}-image`} className="block text-sm font-medium">{es ? "Captura opcional (PNG, JPEG o WebP, máximo 2 MB)" : "Optional screenshot (PNG, JPEG or WebP, at most 2 MB)"}</label>
        <input ref={fileInput} id={`${id}-image`} type="file" accept="image/png,image/jpeg,image/webp" className={`block max-w-full text-sm ${focus}`} disabled={blocked || listening} onChange={event => { chooseScreenshot(event.target.files?.[0]); event.target.value = ""; }} />
        {imageBusy && <p role="status" className="text-sm">{es ? "Leyendo archivo local…" : "Reading local file…"}</p>}
        {screenshot && <div className="space-y-2"><Image src={screenshot.dataUrl} width={320} height={200} unoptimized className="h-48 w-full max-w-sm object-contain rounded border" alt={es ? "Vista previa de la captura elegida" : "Preview of selected screenshot"} /><p className="text-xs break-words">{screenshot.name}</p><button type="button" className={secondaryClass} disabled={!!operation} onClick={() => { stopFile(); setImageBusy(false); setScreenshot(null); setExternalConsent(false); setPersonalDialogue(false); setAiReplyMemory(false); setImageConsent(false); }}>{es ? "Quitar captura" : "Remove screenshot"}</button></div>}
        {!imageConfigured && <p className="text-sm text-amber-900">{es ? "El análisis de imágenes no está configurado. La captura solo se previsualiza aquí y no se enviará. Describe sus datos en tu mensaje; no se extraerán valores inventados." : "Image analysis is not configured. The screenshot is previewed here only and will not be sent. Describe its details in your message; no values will be guessed."}</p>}
        <label className="block text-sm">{es?"Origen de la captura":"Screenshot source"}<select className={inputClass} value={imageSource} disabled={blocked||!screenshot} onChange={e=>{setImageSource(e.target.value);setImageConsent(false);}}><option value="unknown">{es?"Desconocido / no confirmado":"Unknown / not confirmed"}</option><option value="manual_note">{es?"Nota escrita manualmente; sin datos de dispositivos o importados":"Manually authored note; no device or imported data"}</option><option value="device">{es?"Dispositivo o aplicación de wearable":"Device or wearable app"}</option><option value="imported">{es?"Datos importados o resúmenes derivados":"Imported data or derived summaries"}</option></select></label>
        {screenshot&&imageSource!=="manual_note"&&<p role="status" className="text-sm">{es?"No se enviará a OpenAI. Las capturas de dispositivos, importaciones y origen desconocido están bloqueadas, incluso con consentimiento. Usa la revisión local o la entrada manual.":"This will not be sent to OpenAI. Device, imported and unknown-origin screenshots are blocked, even with consent. Use local review or manual entry."}</p>}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className={`mt-1 h-5 w-5 shrink-0 ${focus}`} checked={imageConsent} disabled={blocked || !imageConfigured || !screenshot || imageSource!=="manual_note"} onChange={event => setImageConsent(event.target.checked)} /><span>{es ? "Permitir a OpenAI analizar esta captura y las instrucciones de extracción, solo para esta respuesta. Confirmo que esta nota manual no contiene datos de dispositivos/importados ni resúmenes derivados. No se comparte mi perfil, conversación ni sesión seleccionada para analizar la imagen." : "Allow OpenAI to analyze this screenshot and extraction instructions, for this reply only. I confirm this manually authored note contains no device/imported data or derived summaries. My profile, conversation and selected session are not shared for image analysis."}</span></label>
        {screenshot && imageConfigured && !imageConsent && <p className="text-sm text-amber-900">{es ? "La captura no se enviará sin tu consentimiento para OpenAI. Puedes enviar solo el texto." : "The screenshot will not be sent without your OpenAI consent. You can send text only."}</p>}
      </div>

      <p className="text-xs text-slate-700">{es ? "Enviar un mensaje no confirma cambios. Puedes confirmar objetivo, horas semanales, peso y resultados de sesión (estado, minutos, deporte y RPE). Las preferencias de comunicación no cambian." : "Sending a message does not confirm changes. Supported edits: profile facts, selected unfinished workout duration/sport/effort zone, and actual workout feedback with optional HR, watts, reported kcal and weights. Use the review tools to review your profile, schedule, race, workout steps and whole-plan preview before saving."}</p>
        </div>
      </details>

    <details className="rounded-lg border p-3"><summary className={`cursor-pointer ${focus}`}>{es ? "Ayuda y acciones disponibles" : "Help & supported actions"}</summary>
      <p className="mt-2 text-sm">{es ? "Pregunta o dicta; revisa la transcripción antes de enviar. Los cambios requieren tu confirmación. Las tarjetas protegidas muestran los registros originales dentro de JMM. La conversación personal opcional usa solo tus mensajes consentidos; las tarjetas protegidas se quedan en JMM." : "Ask or dictate; review the transcript before sending. Changes need your confirmation. Protected cards show the original records inside JMM. Optional personal conversation uses only your consented messages; protected cards stay inside JMM."}</p>
      {fullPage && <a href="/coach" target="_blank" rel="noopener noreferrer" className={`text-sm underline min-h-11 inline-flex items-center ${focus}`}>{es ? "Abrir chat en otra ventana" : "Open chat in another window"}</a>}
      <p className="text-sm"><Link className="underline" href="/settings">{es ? "Perfil" : "Profile"}</Link> · <Link className="underline" href="/training">{es ? "Entrenamiento" : "Training"}</Link> · <Link className="underline" href="/today">{es ? "Hoy" : "Today"}</Link></p>
    </details>
    <p className="text-xs text-slate-600" role="status">{liveStatus|| (es?"Los cambios de conversación se comprueban cada 15 segundos mientras la página está visible.":"Conversation changes are checked every 15 seconds while this page is visible.")}</p>
    <details className="rounded-lg border p-3 space-y-2">
      <summary className={`cursor-pointer font-semibold ${focus}`}>{es ? "Pruebas y orientación personal" : "Testing and personal coaching"}</summary>
      <p className="text-sm">{es ? "RMR y VO₂max, bicicleta, carrera o ambas: llama a Eric y dile que Jasmel te envió. Confirma disponibilidad, precio y preparación." : "RMR and VO₂max, bike, run or both: call Eric and say Jasmel sent you. Confirm availability, price and preparation."}</p>
      <a className={secondaryClass} href={COACH_REFERRALS.testing.href}>{es ? "Llamar a Eric" : "Call Eric"} · {COACH_REFERRALS.testing.phone}</a>
      <p className="text-sm">{es ? "Para orientación o entrenamiento personal, contacta con Jasmel." : "For guidance or personal coaching, contact Jasmel."}</p>
      <a className={secondaryClass} href={COACH_REFERRALS.coaching.href}>{es ? "Llamar a Jasmel" : "Call Jasmel"} · {COACH_REFERRALS.coaching.phone}</a>
    </details>
    <details className="text-sm text-slate-700">
      <summary className={`cursor-pointer ${focus}`}>{es ? "Privacidad y detalles de la conversación" : "Privacy & conversation details"}</summary>
      <div className="mt-3 space-y-3">
        <p>{es ? "La conversación se guarda para continuar al volver. El chat funciona sin IA externa. El permiso de chat dura mientras esta página está abierta; el análisis de capturas pide permiso por envío." : "Your conversation is saved so you can continue when you return. Chat works without external AI. Chat permission lasts while this page is open; screenshot analysis requires permission for each send."}</p>
    {mode && <p className="text-xs text-slate-700">{mode === "kcoach_ai" || mode === "coach_ai" ? (es ? "Con permiso, la educación general envía un tema fijo y el idioma. El chat personal puede enviar tu mensaje y hasta ocho mensajes anteriores elegibles. Los cambios requieren revisión y confirmación en JMM." : "With permission, general education sends a fixed topic and language. Personal chat can send your message and up to eight eligible prior messages. Changes require JMM review and confirmation.") : (es ? "Respuesta de texto local: usa reglas y tus datos de la app. El análisis de imágenes, si se utiliza, se indica por separado." : "Local text response: uses rules and your in-app data. Image analysis, if used, is identified separately.")}</p>}
      <button type="button" className={secondaryClass} disabled={blocked || listening || imageBusy || !messages.length} onClick={() => setClearReview(true)}>{es ? "Borrar conversación" : "Clear conversation"}</button>
    {clearReview && <div className="rounded-lg border border-amber-400 bg-amber-50 p-3 space-y-3" role="group" aria-label={es ? "Confirmar borrado" : "Confirm conversation clearing"}>
      <p>{es ? "¿Borrar solo esta conversación y sus propuestas pendientes? Los datos de perfil, resultados, check-ins, preguntas compartidas con entrenadores y el registro de cambios confirmados se conservan." : "Clear only this conversation and its pending proposals? Profile facts, workout results, check-ins, shared human-coach questions and the confirmed change audit are retained."}</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={secondaryClass} disabled={blocked} onClick={() => setClearReview(false)}>{es ? "Conservar conversación" : "Keep conversation"}</button><button type="button" className={primaryClass} disabled={blocked} onClick={() => void clearConversation()}>{es ? "Sí, borrar conversación" : "Yes, clear conversation"}</button></div>
    </div>}
      </div>
    </details>
    </section>
    </div>
    {capabilities.personalDialogue === true && (
    <details className="shrink-0 max-h-[30dvh] overflow-y-auto rounded-xl border bg-white px-3">
      <summary className={`cursor-pointer min-h-11 content-center text-sm font-medium ${focus}`}>{(capabilities.deepSeek || personalDialogue) && `${providerName} · `}{personalDialogue ? (es ? "Chat con IA activo" : "AI chat active") : (es ? "Activar chat con IA" : "Enable AI chat")}</summary>
      {capabilities.deepSeek && textConfigured && <label className="flex gap-2 items-center py-2">
        {es ? "Proveedor de chat" : "Chat provider"}
        <select className="min-h-11 rounded border p-2" disabled={blocked || imageBusy} value={dialogueProvider}
          onChange={event => { setPersonalDialogue(false); setExternalConsent(false); setAiReplyMemory(false);
            setProviderChoice(event.target.value === "deepseek" ? "deepseek" : "openai"); }}>
          <option value="deepseek">DeepSeek Flash</option><option value="openai">OpenAI</option>
        </select>
      </label>}
      <label className="flex items-start gap-2 pb-3 text-sm">
        <input className="mt-1 h-5 w-5 shrink-0" type="checkbox" checked={personalDialogue} disabled={blocked || imageBusy} onChange={event => {
          const enabled = event.currentTarget.checked;
          setProviderChoice(dialogueProvider);
          setPersonalDialogue(enabled);
          setExternalConsent(false);
          setAiReplyMemory(false);
          if (enabled) {
            setScreenshot(null);
            setImageConsent(false);
          }
          const disclosure = event.currentTarget.closest("details");
          if (disclosure) disclosure.open = false;
          textInput.current?.focus();
        }} />
        <span>{es ? "Permito enviar a " + providerName + " mis mensajes escritos o dictados y hasta ocho mensajes previos de este chat consentido. Pueden incluir temas de salud que yo decida compartir. Evitaré datos de dispositivos, importaciones y sus resúmenes. El permiso termina al recargar o salir." : "Allow " + providerName + " to receive my own typed or dictated messages and up to eight prior messages from this consented chat. These may include health details I choose to share. I will exclude device data, imports and their summaries. Permission ends on reload or leaving."}</span>
      </label>
      <p className="pb-3 text-xs">{es ? "Tu perfil, sesiones, métricas y tarjetas se consultan dentro de JMM. Confirma aquí los cambios que quieras guardar." : "Review your profile, sessions, metrics and cards within JMM. Confirm changes here before saving."}</p>
    </details>
    )}
    <form onSubmit={send} className={fullPage ? "coach-chat-composer space-y-2" : "space-y-3"}>
      <label className={fullPage ? "sr-only" : "block font-medium"} htmlFor={`${id}-message`}>{source === "voice" ? (es ? "Mensaje con transcripción revisada" : "Message with reviewed transcript") : (es ? "Tu mensaje" : "Your message")}</label>
      <textarea ref={textInput} id={`${id}-message`} className={`${inputClass} !text-base min-h-16`} rows={2} maxLength={COACH_MESSAGE_LIMIT} value={message} disabled={blocked || listening} onChange={event => { setMessage(event.target.value); if (voiceReview) setTranscript(event.target.value); }} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder={es ? "Escribe tu pregunta aquí…" : "Type your question here…"} />
      <div className="flex flex-wrap items-center justify-between gap-3">
      <button className={`${primaryClass} min-h-11 max-w-full whitespace-normal`} disabled={blocked || listening || voiceReview || imageBusy || (!message.trim() && !canSendImage)} type="submit">{screenshot && !canSendImage ? (es ? "Enviar solo texto" : "Send text only") : source === "voice" ? (es ? "Enviar mensaje revisado" : "Send reviewed message") : (es ? "Enviar mensaje" : "Send message")}</button>
        <button type="button" className={`${secondaryClass} min-h-11`} aria-describedby={`${id}-dictation-help`} disabled={blocked || voiceReview || imageBusy || voiceSupported !== true} onClick={listening ? finishVoice : startVoice}>{listening ? (es ? "Terminar y revisar" : "Stop and review") : (es ? "Micrófono" : "Microphone")}</button>
        <span className={fullPage ? "sr-only" : "text-xs text-slate-600"}>{message.length}/{COACH_MESSAGE_LIMIT} · {es ? "Mayús + Intro: nueva línea" : "Shift + Enter: new line"}</span>
      </div>
        {dictationError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{dictationError}</p>}
        {voiceSupported === false && <p role="status" className="text-sm text-slate-700">{es ? "El dictado no está disponible en este navegador. Escribe tu mensaje arriba; también puedes usar el dictado del teclado de tu dispositivo si está disponible." : "Dictation is unavailable in this browser. Type your message above; you can also use your device keyboard’s dictation if available."}</p>}
      {voiceReview && <div className="flex flex-wrap gap-2" role="status"><span className="text-xs">{es ? "Revisa y corrige el texto, especialmente números y unidades." : "Review and correct the text, especially numbers and units."}</span><button type="button" className={secondaryClass} disabled={blocked || !transcript.trim()} onClick={useTranscript}>{es ? "Texto revisado" : "Text reviewed"}</button></div>}
      <p className={fullPage && !listening && !voiceReview ? "sr-only" : "text-xs text-slate-700"}>{es ? "Revisa antes de guardar. El dictado puede enviar audio al proveedor del navegador." : "Review before saving. Dictation may send audio to your browser’s provider."}</p>
      {(permissions.text || canSendImage) && <p role="status" className="text-xs text-slate-700">{permissions.text ? (es ? "OpenAI habilitado para este mensaje. " : "OpenAI enabled for this message. ") : ""}{canSendImage ? (es ? "Esta captura se enviará a OpenAI." : "This screenshot will be sent to OpenAI.") : ""}</p>}
    </form>
  </section>;
}
