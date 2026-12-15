"use client";
import { MAX_UPLOAD_BYTES } from "@/lib/upload-limits";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Plug,
  Upload,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Cloud,
  RefreshCw,
  Medal,
} from "lucide-react";
import { NativeDeviceStatus } from "@/components/daily-training/NativeDeviceStatus";
import { ProtectedPage } from "@/components/gate";
import { useAuth } from "@/components/auth";
import { t, type Lang } from "@/lib/i18n";
import { SetupPaths } from "@/components/setup-paths";
import { GarminConnection } from "@/components/garmin-connection";
import { NolioReview } from "@/components/nolio-review";
import { StoredStreamsPanel, StreamConsentCheckbox, useStreamStatus } from "@/components/activity-streams";
import { IMPORT_FILE_FORMATS } from "@/lib/athlete-setup-paths";
import { STRAVA_AI_NOTICE } from "@/lib/strava-provenance";
import { importResultMessage } from "@/lib/import-result-message";

export default function ConnectorsPage() {
  const { user } = useAuth();
  const lang = (user?.language || "es") as Lang;
  const [providers, setProviders] = useState<any[]>([]);
  const [intervalsConnector, setIntervalsConnector] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState<string | null>(null);
  const { status: streamStatus, reload: reloadStreams } = useStreamStatus();
  const [streamConsent, setStreamConsent] = useState(false);
  const [recentStreamIds, setRecentStreamIds] = useState<string[]>([]);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [syncing, setSyncing] = useState(false);
  const handledCallback = useRef(false);
  // Real-time sync progress: devices sync ONE per request so the bar moves
  // truthfully (no fake animation). Athlete sees per-device status + elapsed.
  const [sync, setSync] = useState<{
    running: boolean;
    current: number;
    total: number;
    currentName: string;
    results: {
      provider: string;
      name: string;
      ok: boolean;
      imported: number;
      error?: string;
    }[];
    startedAt: number;
    elapsed: number;
    done: boolean;
  } | null>(null);

  async function syncAll() {
    const connected = providers.filter(
      (p) => p.method === "oauth" && p.id !== "nolio" && ["connected", "error"].includes(p.status),
    );
    if (connected.length === 0) {
      setErr(
        lang === "es"
          ? "No hay dispositivos conectados todavía — conecta uno arriba."
          : "No connected devices yet — connect one above.",
      );
      return;
    }
    setSyncing(true);
    setErr("");
    setMsg("");
    setSync({
      running: true,
      current: 0,
      total: connected.length,
      currentName: "",
      results: [],
      startedAt: Date.now(),
      elapsed: 0,
      done: false,
    });
    const timer = setInterval(
      () =>
        setSync((s) =>
          s && s.running
            ? { ...s, elapsed: Math.round((Date.now() - s.startedAt) / 1000) }
            : s,
        ),
      500,
    );
    for (let i = 0; i < connected.length; i++) {
      const p = connected[i];
      setSync((s) => (s ? { ...s, current: i + 1, currentName: p.name } : s));
      try {
        const res = await fetch("/api/connectors/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: p.id }),
        });
        const d = await res.json();
        const r = d.synced?.[0];
        setSync((s) =>
          s
            ? {
                ...s,
                results: [
                  ...s.results,
                  {
                    provider: p.id,
                    name: p.name,
                    ok: res.ok && r?.ok === true,
                    imported: r?.imported ?? 0,
                    error: r?.error,
                  },
                ],
              }
            : s,
        );
        if (!res.ok || r?.error)
          setErr(`${p.name}: ${r?.error || d.error || "sync failed"}`);
      } catch (e: any) {
        setSync((s) =>
          s
            ? {
                ...s,
                results: [
                  ...s.results,
                  {
                    provider: p.id,
                    name: p.name,
                    ok: false,
                    imported: 0,
                    error: e.message,
                  },
                ],
              }
            : s,
        );
        setErr(`${p.name}: ${e.message}`);
      }
    }
    clearInterval(timer);
    setSyncing(false);
    setSync((s) =>
      s
        ? {
            ...s,
            running: false,
            done: true,
            elapsed: Math.round((Date.now() - s.startedAt) / 1000),
          }
        : s,
    );
    load();
  }

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/connectors", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not load connections");
      setProviders(d.providers || []);
      setIntervalsConnector(d.capabilities?.intervalsConnector === true);
      setRefreshKey((k) => k + 1);
    } catch {
      setErr(lang === "es" ? "No se pudieron cargar las conexiones. Puedes volver a la configuración sin conectar un dispositivo." : "Could not load connections. You can return to setup without connecting a device.");
    } finally { setLoading(false); }
  }, [lang]);
  useEffect(() => {
    if (!user) return;
    load();
    if (handledCallback.current) return;
    handledCallback.current = true;
    const query = new URLSearchParams(window.location.search);
    const error = query.get("error");
    const ok = query.get("ok");
    if (error) {
      const messages: Record<string, string> = {
        intervals_pilot_unavailable: "Intervals.icu is currently limited to the selected pilot athletes. Your saved records remain available.",
        session_expired: "Your login expired during authorization. Sign in and connect again.",
        invalid_state: "The authorization response could not be verified. Connect again.",
        authorization_declined: "Authorization was cancelled or declined.",
        connection_failed: "Authorization returned, but the provider connection could not be saved. Connect again.",
        provider_account_already_linked: "This Intervals.icu account is linked to another JMM athlete. Use your own account or contact support.",
        disconnect_previous_account: "Disconnect your previous Intervals.icu account before linking a different one.",
        insufficient_scope: "Allow activity, wellness and calendar access to finish connecting Intervals.icu.",
        invalid_token_response: "Intervals.icu did not return a valid authorization. Connect again.",
        token_exchange_failed: "Intervals.icu authorization could not be completed. Connect again.",
        state_unavailable: "The authorization request expired or was already used. Connect again.",
        authorization_storage_failed: "The authorization request could not be stored. Please retry connecting.",
        denied: "Authorization was cancelled or declined.",
      };
      const spanishMessages: Record<string, string> = {
        intervals_pilot_unavailable: "Intervals.icu está limitado a los atletas seleccionados para la prueba. Tus registros guardados siguen disponibles.",
        session_expired: "Tu sesión caducó durante la autorización. Inicia sesión y vuelve a conectar.",
        invalid_state: "No se pudo verificar la autorización. Vuelve a conectar.",
        authorization_declined: "La autorización fue cancelada o rechazada.",
        denied: "La autorización fue cancelada o rechazada.",
        connection_failed: "La autorización volvió, pero no se pudo guardar la conexión. Vuelve a conectar.",
        provider_account_already_linked: "Esta cuenta de Intervals.icu está vinculada a otro atleta de JMM. Usa tu propia cuenta o contacta con soporte.",
        disconnect_previous_account: "Desconecta tu cuenta anterior de Intervals.icu antes de vincular otra.",
        insufficient_scope: "Permite actividades, bienestar y calendario para terminar la conexión con Intervals.icu.",
        invalid_token_response: "Intervals.icu no devolvió una autorización válida. Vuelve a conectar.",
        token_exchange_failed: "No se pudo completar la autorización de Intervals.icu. Vuelve a conectar.",
        state_unavailable: "La solicitud de autorización caducó o ya se usó. Vuelve a conectar.",
        authorization_storage_failed: "No se pudo guardar la solicitud. Intenta conectar de nuevo.",
      };
      setErr(lang === "es" ? spanishMessages[error] || "La conexión con el proveedor falló." : messages[error] || "The provider connection failed.");
      window.history.replaceState({}, "", "/connectors");
      return;
    }
    if (!ok) return;
    const provider = ok === "google-cal" ? "google_cal" : ok;
    const name = provider === "google_cal" ? "Google Calendar" : provider === "whoop" ? "WHOOP" : provider;
    setMsg(lang === "es" ? `${name} autorizado. Verificando la conexión e importando datos…` : `${name} authorized. Verifying the connection and importing data…`);
    setSyncing(true);
    fetch("/api/connectors/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider }),
    })
      .then(async (res) => {
        const body = await res.json();
        const result = body.synced?.[0];
        if (!res.ok || !result?.ok)
          throw new Error(result?.error || body.error || (lang === "es" ? "No se pudo verificar" : "Verification failed"));
        setErr("");
        setMsg(lang === "es" ? `${name}: conexión verificada. ${result.imported || 0} registros importados. Esto no confirma entrega al reloj.` : `${name}: connection verified. ${result.imported || 0} records imported. This does not confirm watch delivery.`);
      })
      .catch((e) => {
        setMsg(lang === "es" ? `Se guardó la autorización de ${name}.` : `${name} authorization was saved.`);
        setErr(lang === "es" ? `${name}: falló la comprobación de datos: ${e.message}` : `${name} data check failed: ${e.message}`);
      })
      .finally(() => {
        setSyncing(false);
        load();
        window.history.replaceState({}, "", "/connectors");
      });
  }, [user, lang, load]);

  async function uploadImport(source: string) {
    const input = document.getElementById(`file-${source}`) as HTMLInputElement;
    const file = input?.files?.[0];
    if (!file) {
      setErr(`Choose a file for ${source} first.`);
      setMsg("");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setErr(lang === "es" ? "El archivo supera 4 MB. Exporta un intervalo menor." : "The file exceeds 4 MB. Export a smaller date range.");
      return;
    }
    setImporting(source);
    setErr("");
    setMsg("");
    const fd = new FormData();
    fd.append("source", source);
    fd.append("file", file);
    const units = (document.getElementById(`csv-units-${source}`) as HTMLSelectElement | null)?.value;
    if (units === "metric" || units === "imperial") fd.append("distanceUnits", units);
    // Second-by-second data is kept only when the operator enabled it AND the athlete ticked the box for this upload.
    if (streamStatus.enabled && streamConsent && (source === "garmin" || source === "coros")) fd.append("streamConsent", "1");
    try {
      const res = await fetch("/api/import", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({ error: res.status === 413 ? (lang === "es" ? "Archivo demasiado grande. Usa un archivo menor de 4 MB." : "Upload too large. Use a file smaller than 4 MB.") : t(lang, "conn.importFailed") }));
      if (!res.ok) throw new Error(data.error || t(lang, "conn.importFailed"));
      setMsg(importResultMessage(source, data, lang === "es" ? "es" : "en"));
      setRecentStreamIds(Array.isArray(data.streams?.workoutIds) ? data.streams.workoutIds : []);
      void reloadStreams();
      input.value = "";
      setStreamConsent(false);
      load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setImporting(null);
    }
  }

  // Device connection steps + external links. Steps are localized (es default,
  // en fallback); brand/path strings stay identical across languages.
  const LINKS: Record<string, { url: string; label: string }> = {
    strava: { url: "https://www.strava.com", label: "strava.com" },
    garmin: { url: "https://connect.garmin.com", label: "connect.garmin.com" },
    google_cal: {
      url: "https://calendar.google.com",
      label: "calendar.google.com",
    },
    apple: {
      url: "https://support.apple.com/en-us/102246",
      label: "Apple Health export guide",
    },
    whoop: { url: "https://www.whoop.com", label: "whoop.com" },
    coros: { url: "https://www.coros.com", label: "coros.com" },
    oura: { url: "https://cloud.ouraring.com", label: "cloud.ouraring.com" },
  };

  function stepsFor(p: any, lang: Lang): string[] {
    const es = lang === "es";
    switch (p.id) {
      case "strava":
        return es
          ? [
              "Pulsa «Conectar Strava» e inicia sesión con tu cuenta.",
              "Autoriza a JasMiamiMethod a leer tus actividades (pantalla de Strava).",
              "La primera sincronización consulta hasta 365 días de actividades disponibles; las siguientes consultan actividades desde un día antes de la última sincronización.",
            ]
          : [
              'Click "Connect Strava" and log in.',
              "Authorize JasMiamiMethod to read your activities.",
              "The first sync requests up to 365 days of available activities; later syncs request activities from one day before the last sync onward.",
            ];
      case "garmin":
        // Manual file import only. JMM has no Garmin Connect authorization and cannot deliver workouts to a watch.
        return es
          ? [
              "Abre connect.garmin.com en Safari o en el navegador de un ordenador e inicia sesión. La exportación se hace en la web de Garmin Connect.",
              "Para varias actividades: abre Actividades → Todas las actividades y elige Exportar CSV. El archivo contiene las actividades incluidas en esa exportación; no confirma todo tu historial.",
              "Abre una actividad y elige «Exportar a TCX» en el menú de exportación. «Exportar original» descarga un ZIP con el archivo .fit: descomprímelo y sube el .fit (el ZIP no se acepta).",
              "Guarda el .tcx, .fit o Activities.csv en Archivos/Descargas. Vuelve aquí, elige el archivo y pulsa Importar. Límite: 4 MB; no se aceptan ZIP. El Activities.csv debe tener las columnas en inglés; si tu cuenta de Garmin está en otro idioma, exporta cada actividad como TCX.",
              "Revisa el resultado de la importación y vuelve a la configuración para revisar los datos disponibles. Un archivo de actividades no incluye necesariamente peso, zonas ni datos de recuperación.",
            ]
          : [
              "Open connect.garmin.com in Safari or a computer browser and sign in. Export from the Garmin Connect website.",
              "For several activities: open Activities → All Activities and choose Export CSV. This includes the activities in that export, not necessarily your complete history.",
              'Open an activity and choose "Export to TCX" from its export menu. "Export Original" downloads a ZIP containing the .fit file: unzip it and upload the .fit (the ZIP itself is not accepted).',
              "Save the .tcx, .fit or Activities.csv in Files/Downloads. Return here, choose that file and press Import. Maximum 4 MB; ZIP archives are not accepted. Activities.csv needs the English column names; if your Garmin account is in another language, export each activity as TCX.",
              "Check the import result, then return to setup to review available data. Activity files do not necessarily include weight, zones or recovery data.",
            ];
      case "google_cal":
        return es
          ? [
              "Pulsa «Conectar Google Calendar» e inicia sesión.",
              "Permite el acceso al calendario.",
              "El coach ve tus horas ocupadas, adapta el entrenamiento y publica el plan en tu calendario.",
            ]
          : [
              'Click "Connect Google Calendar" and log in.',
              "Allow Calendar access.",
              "The coach reads busy time, fits training around it, and publishes the plan to your calendar.",
            ];
      case "apple":
        return es
          ? [
              "En el iPhone abre la app Salud → toca tu foto/nombre arriba → baja hasta «Exportar todos los datos de salud» → confirma.",
              "Cuando termine la exportación, usa las opciones de compartir para guardar el .zip en Archivos.",
              "Descomprime el zip y sube el archivo export.xml aquí abajo.",
            ]
          : [
              'On iPhone open the Health app → tap your picture/name at top → scroll to "Export All Health Data" → confirm.',
              "When the export is ready, use the share options to save the .zip in Files.",
              "Unzip it and upload the export.xml file below.",
            ];
      case "whoop":
        return p.method === "oauth" && p.configured
          ? es
            ? [
                "Pulsa «Conectar Whoop» e inicia sesión.",
                "Autoriza el acceso de lectura.",
                "Recuperación, VFC y sueño sincronizan solos.",
              ]
            : [
                'Click "Connect Whoop" and log in.',
                "Authorize read access.",
                "Recovery, HRV & sleep sync automatically.",
              ]
          : es
            ? [
                "App Whoop → Más → Ajustes → «Exportar datos» → solicita el archivo — llega por correo de Whoop.",
                "El correo trae un .zip: descomprímelo y sube aquí el CSV de recuperación (recovery).",
                "VFC, sueño y puntuación quedan guardados para el análisis del coach.",
              ]
            : [
                'Whoop app → More → Settings → "Export your data" → request it — arrives by Whoop email.',
                "The email contains a .zip: unzip it and upload the recovery CSV here.",
                "HRV, sleep and recovery scores are stored for the coach's analysis.",
              ];
      case "coros":
        return es
          ? ["El puente directo COROS está en desarrollo. La publicación y la importación automáticas siguen desactivadas.", "La autorización personal y las pruebas reales del reloj aún están pendientes."]
          : ["The direct COROS bridge is in development. Automatic publication and imports remain disabled.", "Personal authorization and real watch validation are still pending."];
      case "oura":
        // Honest state: without server keys the auto flow cannot start — the
        // old wording promised a connection that doesn't exist yet and left
        // athletes stranded on Oura's own site.
        if (!p.configured) {
          return es
            ? [
                "La conexión automática con Oura no está disponible aquí.",
                "Mientras tanto: registra tu sueño manualmente en la página Sleep (o en el chequeo diario).",
                "Puedes seguir usando JMM sin esta conexión.",
              ]
            : [
                "Oura automatic sync is unavailable here.",
                "Meanwhile: log your sleep manually on the Sleep page (or in the daily check-in).",
                "You can keep using JMM without this connection.",
              ];
        }
        return es
          ? [
              "Pulsa «Conectar Oura» e inicia sesión en tu cuenta Oura.",
              "Autoriza a JasMiamiMethod.",
              "Sueño, recuperación y VFC sincronizan solos.",
            ]
          : [
              'Click "Connect Oura" and log in to your Oura account.',
              "Authorize JasMiamiMethod.",
              "Sleep, readiness & HRV sync automatically.",
            ];
      default:
        return [];
    }
  }

  return (
    <ProtectedPage>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold">
            {t(lang, "conn.title")}
          </h1>
          <a className="inline-block underline text-sm my-2" href="/onboard?redo=1&step=devices">{lang === "es" ? "Volver a la configuración del atleta" : "Return to athlete setup"}</a>
          <p className="text-slate-500 text-sm">
            {lang === "es"
              ? "Conecta tus dispositivos o importa tu historial. Dos caminos: autoriza una vez y los datos llegan solos — o sube un archivo cuando quieras."
              : "Connect your devices or import your history. Two paths: authorize once and data flows in automatically — or upload a file anytime."}
          </p>
        </div>

        <NativeDeviceStatus es={lang === "es"} />
        <SetupPaths lang={lang === "es" ? "es" : "en"} providers={providers} intervalsConnector={intervalsConnector} loading={loading} refreshKey={refreshKey} />
        <GarminConnection lang={lang === "es" ? "es" : "en"} />
        <NolioReview es={lang==="es"}/>
        <p className="text-sm">
          <a href={`/help/pilot?lang=${lang === "es" ? "es" : "en"}`} className="underline min-h-11 inline-flex items-center">{lang === "es" ? "Guía paso a paso" : "Step-by-step guide"}</a>
        </p>
        <h2 className="font-display text-lg font-bold" id="manage-connections">{lang === "es" ? "Gestionar conexiones e importar archivos" : "Manage connections and import files"}</h2>

        {msg && (
          <div role="status" className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            ✓ {msg}
            <a className="block underline min-h-11 content-center" href="/onboard?redo=1&step=profile">{lang === "es" ? "Revisar datos importados y continuar" : "Review imported data and continue"}</a>
          </div>
        )}
        {err && (
          <div role="alert" className="text-sm text-coral-600 bg-coral-50 border border-coral-200 rounded-lg px-3 py-2">
            ✗ {err}
          </div>
        )}
        <StoredStreamsPanel lang={lang === "es" ? "es" : "en"} status={streamStatus} reload={reloadStreams} recentIds={recentStreamIds} />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={syncAll}
            disabled={syncing}
            className="btn-secondary max-w-full whitespace-normal"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} />{" "}
            {syncing
              ? lang === "es"
                ? "Sincronizando…"
                : "Syncing…"
              : lang === "es"
                ? "Sincronizar todos los dispositivos"
                : "Sync all devices"}
          </button>
          <span className="text-xs text-slate-400">
            {lang === "es"
              ? "Revisa aquí cuándo llegaron los últimos datos"
              : "Check here when your latest data arrived"}
          </span>
        </div>

        {/* Live sync progress — real per-device steps, elapsed time, errors inline */}
        {sync && (
          <div className="card border-ocean-200 bg-ocean-50/50">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
              <div className="font-semibold text-sm text-ocean-900">
                {sync.running
                  ? lang === "es"
                    ? `Sincronizando ${sync.currentName} (${sync.current}/${sync.total})…`
                    : `Syncing ${sync.currentName} (${sync.current}/${sync.total})…`
                  : lang === "es"
                    ? `Sincronización completa — ${sync.total} dispositivo${sync.total === 1 ? "" : "s"} en ${sync.elapsed}s`
                    : `Sync complete — ${sync.total} device${sync.total === 1 ? "" : "s"} in ${sync.elapsed}s`}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                {sync.elapsed}s
              </div>
            </div>
            <div className="h-3 bg-white rounded-full overflow-hidden border border-ocean-100">
              <div
                className={`h-full transition-all duration-500 ${sync.results.some((r) => !r.ok) ? "bg-amber-400" : "bg-emerald-500"}`}
                style={{
                  width: `${Math.round((sync.results.length / Math.max(1, sync.total)) * 100)}%`,
                }}
              />
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              {sync.results.map((r) => (
                <span
                  key={r.provider}
                  className={`text-xs rounded-full px-2.5 py-1 font-medium ${r.ok ? "bg-emerald-100 text-emerald-700" : "bg-coral-100 text-coral-700"}`}
                >
                  {r.ok ? "✓" : "✗"} {r.name}
                  {r.ok ? ` · +${r.imported}` : ""}
                </span>
              ))}
              {sync.running && (
                <span className="text-xs rounded-full px-2.5 py-1 font-medium bg-ocean-100 text-ocean-700 animate-pulse">
                  ⏳ {sync.currentName}
                </span>
              )}
            </div>
            {sync.done && sync.results.some((r) => !r.ok) && (
              <p className="text-xs text-coral-700 mt-2">
                {lang === "es"
                  ? "Algún dispositivo falló — el error está marcado arriba y está disponible en el panel del administrador."
                  : "A device failed — the error is marked above and is available in the administrator panel."}
              </p>
            )}
            {sync.done && !sync.results.some((r) => !r.ok) && (
              <p className="text-xs text-emerald-700 mt-2">
                {lang === "es"
                  ? "Todo sincronizado sin errores."
                  : "Everything synced without errors."}
              </p>
            )}
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-4">
          {providers.map((p) => {
            const connected = p.status === "connected";
            // Health chip: green = connected & fresh; amber = connected but
            // delayed (no sync in 26h) or reconnect advised; red = error;
            // grey = disconnected. Users never see token terminology.
            const lastSync = p.lastSyncAt ? new Date(p.lastSyncAt).getTime() : 0;
            const stale = connected && p.id !== "nolio" && Date.now() - lastSync > 26 * 3600000;
            const needsReconnect =
              p.status === "error" && /reconnect|expired|authorization/i.test(p.lastError || "");
            const chip = !connected && p.status !== "error"
              ? { cls: "chip chip-z1", dot: "bg-slate-400", label: t(lang, "conn.disconnected") }
              : needsReconnect
                ? { cls: "chip chip-z3", dot: "bg-amber-500", label: lang === "es" ? "Reconectar" : "Reconnect needed" }
                : p.status === "error"
                  ? { cls: "chip chip-z5", dot: "bg-red-500", label: lang === "es" ? "Error" : "Error" }
                  : stale
                    ? { cls: "chip chip-z3", dot: "bg-amber-500", label: lang === "es" ? "Sincronización retrasada" : "Sync delayed" }
                    : { cls: "chip chip-z2", dot: "bg-emerald-500", label: t(lang, "conn.connected") };
            if (p.method === "athlinks") {
              return (
                <AthlinksCard key={p.id} lang={lang} onDone={load} status={p.status} lastSyncAt={p.lastSyncAt} />
              );
            }
            return (
              <div
                key={p.id}
                id={p.id === "intervals" ? "intervals-connection" : `provider-${p.id}`}
                className={`card ${connected ? "border-emerald-300" : ""}`}
              >
                <div className="flex flex-col sm:flex-row items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={`w-11 h-11 shrink-0 rounded-xl flex items-center justify-center ${connected ? "bg-emerald-100 text-emerald-600" : "bg-ocean-100 text-ocean-600"}`}
                    >
                      <Cloud className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="font-display font-bold capitalize flex flex-wrap items-center gap-1.5">
                        {p.name}
                        <span
                          className={`text-[9px] font-bold uppercase tracking-wide rounded-full px-1.5 py-0.5 ${p.method === "oauth" && p.configured ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
                        >
                          {p.method === "oauth" && p.configured
                            ? lang === "es"
                              ? "Auto"
                              : "Auto"
                            : p.method === "upload"
                              ? lang === "es"
                                ? "Archivo"
                                : "Upload"
                              : p.method === "api_key"
                                ? "API key"
                                : "Unavailable"}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 max-w-[240px]">
                        {p.description}
                        <span className="block mt-2">
                          {lang === "es" ? "Última importación correcta:" : "Last successful import:"}{" "}
                          {p.lastSyncAt
                            ? new Date(p.lastSyncAt).toLocaleString()
                            : lang === "es" ? "sin importar todavía" : "not imported yet"}
                        </span>
                        {p.lastError && (
                          <span className="block text-red-700 mt-1">
                            {p.lastError}
                          </span>
                        )}
                        {["connected", "error", "disconnecting"].includes(p.status) && (
                          <button
                            className="underline mt-2"
                            onClick={async () => {
                              const r = await fetch("/api/connectors", {
                                method: "DELETE",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ provider: p.id }),
                              });
                              if (r.ok) await load();
                              else { const d = await r.json().catch(() => ({})); setErr(d.error || "Could not disconnect"); await load(); }
                            }}
                          >
                            {lang === "es" ? "Desconectar" : "Disconnect"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  <span className={chip.cls}>
                    <span className={`inline-block w-2 h-2 rounded-full ${chip.dot}`} /> {chip.label}
                  </span>
                </div>

                <div className="mt-4">
                  {p.id === "intervals" && <IntervalsGarminHelp lang={lang} configured={p.configured === true} />}
                  {p.id === "intervals" && p.status === "connected" && <IntervalsPreferences lang={lang} />}
                  {p.id === "nolio" && connected && <button type="button" className="btn-secondary" onClick={async () => {
                    try {
                      const r = await fetch("/api/workout/nolio",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"pause"})});
                      if (!r.ok) throw new Error();
                      setMsg(lang === "es" ? "Publicación automática en pausa." : "Automatic Nolio publishing paused.");
                    } catch { setErr(lang === "es" ? "No se pudo pausar la publicación." : "Unable to pause publishing."); }
                  }}>{lang === "es" ? "Pausar publicación automática" : "Pause automatic publishing"}</button>}
                  {p.method === "oauth" &&
                    (p.configured ? (
                      <a
                        href={p.connectUrl}
                        className="btn-primary w-full justify-center"
                      >
                        <ExternalLink className="w-4 h-4" />{" "}
                        {p.status === "connected"
                          ? lang === "es"
                            ? "Reconectar"
                            : "Reconnect"
                          : lang === "es"
                            ? `Conectar ${p.name}`
                            : `Connect ${p.name}`}
                      </a>
                    ) : (
                      <div className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
                        {lang === "es"
                          ? `La conexión automática con ${p.name} no está disponible aquí. Puedes seguir usando JMM sin esta conexión. Utiliza el chequeo diario o una opción de importación de archivos compatible cuando corresponda.`
                          : `Automatic connection to ${p.name} is unavailable here. You can keep using JMM without this connection. Use Daily check-in or a supported file-import option when relevant.`}
                      </div>
                    ))}
                  {p.method === "unavailable" && (
                    <div className="text-sm text-slate-500">
                      <p>
                        {lang === "es"
                          ? "Esta conexión no está disponible. Puedes continuar con entradas manuales y las opciones de importación de archivos compatibles."
                          : "This connection is unavailable. You can continue with manual entries and supported file-import options."}
                      </p>
                      <RequestButton provider={p.id} label={p.name} lang={lang} />
                    </div>
                  )}
                  {p.method === "upload" && (
                    <div className="space-y-2">
                      {p.id === "garmin" && <label className="block text-xs">
                        {lang === "es" ? "Solo CSV: unidades de distancia de la exportación" : "CSV only: distance units in your export"}
                        <select id={`csv-units-${p.id}`} className="input text-xs" defaultValue="">
                          <option value="">{lang === "es" ? "No sé — omitir distancia" : "Not sure — omit distance"}</option>
                          <option value="metric">{lang === "es" ? "Kilómetros / metros en natación" : "Kilometres / metres for swimming"}</option>
                          <option value="imperial">{lang === "es" ? "Millas / yardas en natación" : "Miles / yards for swimming"}</option>
                        </select>
                      </label>}
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id={`file-${p.id}`}
                          type="file"
                          className="input text-xs min-w-0"
                          aria-label={lang === "es" ? `Archivo de ${p.name}` : `${p.name} file`}
                          disabled={importing !== null}
                          accept={
                            (p.id === "garmin"
                              ? IMPORT_FILE_FORMATS.garmin
                              : p.id === "apple"
                                ? IMPORT_FILE_FORMATS.apple
                                : IMPORT_FILE_FORMATS.whoop).join(",")
                          }
                        />
                        <button
                          onClick={() => uploadImport(p.id)}
                          disabled={importing !== null}
                          className="btn-secondary max-w-full whitespace-normal"
                        >
                          <Upload className="w-4 h-4" />{" "}
                          {importing === p.id
                            ? lang === "es"
                              ? "Importando…"
                              : "Importing…"
                            : t(lang, "conn.import")}
                        </button>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {lang === "es"
                          ? p.id === "garmin"
                            ? "Acepta TCX, FIT (actividad) o Activities.csv de Garmin Connect (hasta 4 MB; sin ZIP). Solo se importan las actividades válidas incluidas en el archivo; no confirma un historial completo."
                            : p.id === "apple"
                              ? "Acepta el export.xml de Apple Health."
                              : "Acepta el CSV exportado de Whoop."
                          : p.id === "garmin"
                            ? "Accepts TCX, FIT (activity) or Garmin Connect Activities.csv (up to 4 MB; no ZIP). Only valid activities included in the file are imported; this does not confirm a complete history."
                            : p.id === "apple"
                              ? "Accepts the Apple Health export.xml."
                              : "Accepts the CSV exported from Whoop."}
                      </div>
                      {p.id === "garmin" && streamStatus.enabled && (
                        <StreamConsentCheckbox lang={lang === "es" ? "es" : "en"} retentionDays={streamStatus.retentionDays} checked={streamConsent} onChange={setStreamConsent} />
                      )}
                    </div>
                  )}
                  {p.id === "oura" && !p.configured && (
                    <div className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mt-2">
                      {lang === "es"
                        ? "La sincronización automática con Oura no está disponible aquí. Puedes registrar el sueño en el chequeo diario o subir manualmente un archivo export.xml de Apple Health que contenga los datos disponibles. Estas opciones manuales no activan la sincronización con Oura."
                        : "Oura automatic sync is unavailable here. You can report sleep in Daily check-in or manually upload an Apple Health export.xml file containing available records. These manual options do not enable Oura sync."}
                    </div>
                  )}
                  {p.id === "oura" && p.configured && (
                    <div className="text-xs text-slate-500">
                      {t(lang, "conn.oura")}
                    </div>
                  )}
                  {/* Info links are separate from authorization: only show the
                      vendor portal link for CONFIGURED providers — an
                      unconfigured provider's CTA is the request button above. */}
                  {stepsFor(p, lang).length > 0 && p.configured !== false && (
                    <div className="mt-3 text-xs text-slate-600">
                      <div className="font-medium text-ocean-700 mb-1">
                        {lang === "es"
                          ? "Pasos para conectar:"
                          : "Steps to connect:"}
                      </div>
                      <ol className="list-decimal pl-4 space-y-1 text-slate-500">
                        {stepsFor(p, lang).map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ol>
                      {p.id === "garmin" && <a href="https://support.garmin.com/en-US/?faq=W1TvTPW8JZ6LfJSfK512Q8" target="_blank" rel="noopener noreferrer" className="block min-h-11 content-center underline">{lang === "es" ? "Guía oficial de exportación de Garmin" : "Official Garmin export guide"}</a>}
                      {LINKS[p.id] && (
                        <a
                          href={LINKS[p.id].url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-ocean-600 hover:underline mt-2"
                        >
                          <ExternalLink className="w-3 h-3" />{" "}
                          {LINKS[p.id].label}
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {!loading && !providers.some(p => p.id === "intervals") && (
          <div className="card"><IntervalsGarminHelp lang={lang} configured={false} /></div>
        )}

        {/* Strava imports completed activities; it does not deliver planned workouts. */}
        <div className="card border-emerald-200 bg-emerald-50/60">
          <div className="flex gap-3">
            <RefreshCw className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-sm text-emerald-900">
              <strong>
                {lang === "es"
                  ? "Garmin y COROS: opciones de importación"
                  : "Garmin and COROS: import options"}
              </strong>{" "}
              {lang === "es"
                ? `Importa un archivo de tu propia actividad. La aplicación Garmin de JMM está aprobada; las importaciones directas requieren configuración, consentimiento y validación independientes. COROS sigue siendo manual. Un enlace personal en otro servicio no autoriza el reenvío a JMM; los datos de Strava no se usan para análisis de entrenamiento. ${STRAVA_AI_NOTICE.es}`
                : `Import your own activity file. JMM's Garmin app is approved; direct imports require separate configuration, consent and validation. COROS remains manual. A personal link in another service does not authorize onward sharing to JMM; Strava data is excluded from training analysis. ${STRAVA_AI_NOTICE.en}`}
            </div>
          </div>
        </div>

        <div className="card bg-ocean-50 border-ocean-200">
          <div className="flex gap-3">
            <Plug className="w-5 h-5 text-ocean-600 shrink-0 mt-0.5" />
            <div className="text-sm text-ocean-900">
              <strong>{t(lang, "conn.which")}</strong>{" "}
              {lang === "es"
                ? "Los archivos TCX, FIT y Garmin CSV añaden las actividades incluidas. WHOOP autorizado aporta resúmenes de entrenamientos, recuperación y sueño; Oura aporta sueño y preparación. Apple Health acepta export.xml hasta 4 MB. Revisa los datos importados: conectado no significa historial completo."
                : "TCX, FIT and Garmin CSV files add the activities they contain. Authorized WHOOP supplies workout summaries, recovery and sleep; Oura supplies sleep and readiness. Apple Health accepts export.xml up to 4 MB. Review imported records: connected does not mean complete history."}
            </div>
          </div>
        </div>
      </div>
    </ProtectedPage>
  );
}

// ---- Deferred race history: preserve saved records and explicit unlink. ----
function AthlinksCard({ lang, onDone, status, lastSyncAt }: {
  lang: Lang;
  onDone: () => void;
  status: string;
  lastSyncAt?: string | null;
}) {
  const es = lang === "es";
  const [linked, setLinked] = useState(status === "connected" || status === "error");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unlinking = useRef(false);
  const statusRead = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    statusRead.current = controller;
    void fetch("/api/connectors/athlinks", { signal: controller.signal, cache: "no-store" })
      .then(async response => { if (response.ok) { const data = await response.json(); if (!controller.signal.aborted) setLinked(data.linked === true); } })
      .catch(() => { /* Keep the known status; failed reads must not imply unlink. */ });
    return () => controller.abort();
  }, [status]);
  async function unlink() {
    if (unlinking.current) return;
    unlinking.current = true;
    statusRead.current?.abort();
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/connectors/athlinks", { method: "DELETE" });
      if (!response.ok) throw Error(es ? "No se pudo desvincular. Intenta de nuevo." : "Could not unlink. Please retry.");
      setLinked(false);
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (es ? "No se pudo desvincular." : "Could not unlink."));
    } finally { unlinking.current = false; setBusy(false); }
  }
  return <section className="card space-y-3" aria-labelledby="athlinks-title">
    <div className="flex flex-wrap items-center gap-2">
      <Medal className="w-5 h-5 text-ocean-600" aria-hidden="true" />
      <h2 id="athlinks-title" className="font-display font-bold">Athlinks</h2>
      <span className="chip chip-z1">{es ? "Pospuesto" : "Deferred"}</span>
    </div>
    <p className="text-sm">{es
      ? "La importación opcional del historial de carreras está pospuesta. Athlinks no es necesario para el entrenamiento diario ni para enviar sesiones al reloj."
      : "Optional race-history imports are deferred. Athlinks is not needed for daily training or sending workouts to a watch."}</p>
    <p className="text-sm">{es
      ? "Puedes añadir carreras y marcas personales manualmente. Se conservan los resultados ya importados; no se buscan perfiles ni se sincronizan resultados nuevos."
      : "You can add races and personal bests manually. Previously imported results are preserved; profile search and new result sync are paused."}</p>
    <div className="flex flex-wrap gap-3 text-sm">
      <a className="underline py-2" href="/races">{es ? "Añadir una carrera" : "Add a race"}</a>
      <a className="underline py-2" href="/onboard?redo=1">{es ? "Revisar marcas personales" : "Review personal bests"}</a>
    </div>
    {linked && <div className="text-xs text-slate-600">
      <p>{es ? "Vínculo guardado; sincronización pausada." : "Saved link; synchronization paused."}</p>
      {lastSyncAt && <p>{es ? "Última sincronización:" : "Last sync:"} {new Date(lastSyncAt).toLocaleString()}</p>}
      <button type="button" className="underline py-2 disabled:opacity-50" disabled={busy} onClick={unlink}>
        {busy ? (es ? "Desvinculando…" : "Unlinking…") : (es ? "Desvincular Athlinks" : "Unlink Athlinks")}
      </button>
    </div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>;
}

// ---- Request-a-connector button: one tap pings the owner's Telegram ----
function RequestButton({
  provider,
  label,
  lang,
}: {
  provider: string;
  label: string;
  lang: Lang;
}) {
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [localErr, setLocalErr] = useState("");
  const es = lang === "es";
  if (state === "sent")
    return (
      <div className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1 mt-2">
        ✓ {es ? "Solicitud enviada — el administrador fue notificado." : "Request sent — the administrator has been notified."}
      </div>
    );
  return (
    <button
      className="mt-2 text-[11px] font-semibold rounded-lg px-2.5 py-1.5 border border-ocean-300 text-ocean-700 hover:bg-ocean-50 disabled:opacity-50"
      disabled={state === "busy"}
      onClick={async () => {
        setState("busy");
        try {
          const r = await fetch("/api/connectors/request", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider }),
          });
          const d = await r.json().catch(() => ({}));
          if (r.status === 429)
            setState("sent"); // already requested — treat as done
          else if (r.ok) setState("sent");
          else setLocalErr(d.error || "Failed");
        } catch {
          setState("idle");
        }
      }}
    >
      {localErr && <div className="text-[11px] text-red-600 mt-1">{localErr}</div>}
      🔔 {state === "busy"
        ? es ? "Enviando…" : "Sending…"
        : es ? "Pedir esta conexión" : "Request this connection"}
    </button>
  );
}

function IntervalsGarminHelp({ lang, configured }: { lang: Lang; configured: boolean }) {
  const es = lang === "es";
  const steps = es ? [
    "Cada atleta necesita sus propias cuentas de JMM, Intervals.icu y Garmin Connect. La conexión del coach no conecta a sus atletas.",
    "Para publicar hacia Garmin desde Intervals.icu, comprueba allí los permisos y la disponibilidad de «Upload planned workouts». Descargar datos de Garmin en Intervals.icu no autoriza su reenvío a JMM.",
    "Conecta Intervals.icu desde JMM y autoriza actividad, bienestar y calendario. Revisa la última sincronización y los datos importados aquí.",
    "Completa el chequeo diario y aprueba la versión actual de tu sesión de hoy. Publica desde Hoy o activa la publicación automática cuando esté disponible. Actualmente se envían sesiones estructuradas de carrera y bicicleta mediante FIT; no otros deportes.",
    "Comprueba la sesión y sus pasos en Garmin Connect, sincroniza el reloj y abre el entrenamiento en él antes de empezar. Si falta, revisa cada paso de la conexión; no vuelvas a crear la sesión para forzar el envío.",
  ] : [
    "Each athlete needs their own JMM, Intervals.icu and Garmin Connect accounts. Connecting the coach does not connect the athletes.",
    "For onward Garmin publication from Intervals.icu, check its permissions and “Upload planned workouts” availability there. Downloading Garmin data into Intervals.icu does not authorize onward import into JMM.",
    "Connect Intervals.icu from JMM and authorize activity, wellness and calendar access. Review the last successful sync and imported data here.",
    "Complete your daily check-in and approve the current version of today's workout. Publish from Today or enable automatic publication when available. Structured run and bike workouts are currently sent as FIT; other sports are not supported yet.",
    "Check the workout and its steps in Garmin Connect, sync your watch, and open the workout on it before starting. If it is missing, check each connection step; do not create a duplicate workout to force delivery.",
  ];
  return <details className="rounded-lg border border-slate-200 p-3 mb-3 text-sm text-slate-700">
    <summary className="cursor-pointer font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ocean-600">
      {es ? "Garmin mediante Intervals.icu: configuración y límites" : "Garmin through Intervals.icu: setup and limits"}
    </summary>
    {!configured && <p className="mt-3 text-amber-800">{es
      ? "Esta conexión aún no está disponible en JMM. Puedes revisar estos pasos, pero la configuración en Intervals.icu por sí sola no activa la sincronización con JMM."
      : "This connection is not available in JMM yet. You can review these steps, but setup in Intervals.icu alone does not activate JMM synchronization."}</p>}
    <ol className="list-decimal pl-5 mt-3 space-y-2">{steps.map(step => <li key={step}>{step}</li>)}</ol>
    <p className="mt-3">{es
      ? "Qué se importa: resúmenes de actividades y bienestar disponible, con una consulta inicial de hasta 180 días. Depende de los datos presentes en Intervals.icu y de tus permisos. No incluye el perfil completo de Garmin, zonas o umbrales, ni todos los puntos GPS, vueltas o muestras. Revisa tus zonas y objetivos en JMM; no se completan automáticamente mediante esta conexión. Se bloquean actividades de Strava, de origen desconocido y reenviadas de Garmin Connect mientras el permiso para JMM siga sin verificar. Una respuesta con estas actividades deja la importación incompleta y conserva el historial."
      : "What imports: activity summaries and available wellness data, with an initial lookback of up to 180 days. This depends on data present in Intervals.icu and your permissions. It does not include your complete Garmin profile, zones or thresholds, or all GPS points, laps and samples. Review your zones and goals in JMM; this connection does not fill them automatically. Strava, unknown-origin and Garmin Connect relay activities are blocked while onward JMM permission remains unverified. A response containing them leaves import incomplete and preserves history."}</p>
    <p className="mt-3 font-medium">{es
      ? "Una publicación aceptada confirma la recepción en Intervals.icu. JMM no recibe confirmación de entrega de Garmin Connect ni del reloj."
      : "An accepted publication confirms receipt by Intervals.icu. JMM does not receive delivery confirmation from Garmin Connect or your watch."}</p>
    <a href="https://forum.intervals.icu/t/upload-planned-workouts-to-garmin-connect/1521" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 mt-3 text-ocean-700 underline">
      {es ? "Guía de Intervals.icu para Garmin" : "Intervals.icu Garmin guide"}<ExternalLink className="w-3 h-3" aria-hidden="true" />
    </a>
  </details>;
}

function IntervalsPreferences({ lang }: { lang: Lang }) {
  const [value, setValue] = useState<{ enabled: boolean; available: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const es = lang === "es";
  useEffect(() => {
    setError("");
    fetch("/api/connectors/intervals/preferences").then(async r => {
      if (!r.ok) throw new Error(es ? "No se pudo cargar la opción de envío automático." : "Could not load the automatic publication setting.");
      setValue(await r.json());
    }).catch(e => setError(e.message));
  }, [es]);
  return <div className="rounded-lg border p-3 mb-3 text-sm">
    <label className="flex gap-2 items-start">
      <input type="checkbox" checked={value?.enabled ?? false} disabled={busy || !value || (!value.available && !value.enabled)}
        onChange={async e => {
          setBusy(true); setError(""); setSaved(false);
          try {
            const r = await fetch("/api/connectors/intervals/preferences", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: e.target.checked }) });
            const d = await r.json(); if (!r.ok) throw new Error(d.error || (es ? "No se pudo guardar la opción." : "Could not save the setting."));
            setValue(v => v ? { ...v, enabled: d.enabled } : v); setSaved(true);
          } catch (e: any) { setError(e.message); } finally { setBusy(false); }
        }} />
      {lang === "es" ? "Publicar automáticamente mis sesiones aprobadas de carrera y bicicleta" : "Automatically publish my approved run and bike workouts"}
    </label>
    <p className="text-xs text-slate-500 mt-2">{lang === "es" ? "Al desactivar se detienen las publicaciones nuevas. Las sesiones publicadas siguen programadas y reciben actualizaciones o cancelaciones de seguridad. La recepción en el reloj no está confirmada." : "Turning this off stops new publications. Published sessions stay scheduled and receive safety updates or cancellations. Watch receipt is not confirmed."}</p>
    {value && !value.available && <p className="text-xs text-amber-700 mt-2">{lang === "es" ? "La publicación automática aún no está activada en este servidor." : "Automatic publication is not enabled on this server yet."}</p>}
    <p role="status" className="text-xs text-slate-700 mt-2">{busy ? (es ? "Guardando…" : "Saving…") : saved ? (es ? "Opción guardada. Revisa y aprueba cada nueva versión en Hoy." : "Setting saved. Review and approve each new version in Today.") : !value && !error ? (es ? "Cargando opción…" : "Loading setting…") : null}</p>
    {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
  </div>;
}
