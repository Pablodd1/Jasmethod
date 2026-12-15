"use client";
import { useState } from "react";
type Choice = { id: string; name: string };

export function NolioPublish({
  id,
  revision,
  athleteId,
  es,
}: {
  id: string;
  revision: string;
  athleteId: string;
  es: boolean;
}) {
  const [sports, setSports] = useState<Choice[]>([]),
    [sport, setSport] = useState("");
  const [sessions, setSessions] = useState<Choice[]>([]),
    [existing, setExisting] = useState("");
  const [preview, setPreview] = useState<{
    confirm: string;
    expires: number;
    preferenceOnly?: boolean;
    summary: string;
    description: string;
    replaces?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [auto, setAuto] = useState(false);
  const url = "/api/workout/nolio?athleteId=" + encodeURIComponent(athleteId);
  async function request(mode: "load" | "preview" | "publish") {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(
        url,
        mode === "load"
          ? { cache: "no-store" }
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                id,
                revision,
                sport,
                auto,
                existingId: existing || undefined,
                expires: mode === "publish" ? preview?.expires : undefined,
                confirm: mode === "publish" ? preview?.confirm : undefined,
              }),
            },
      );
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Request failed.");
      if (mode === "load") setSports(value.sports);
      else if (value.status === "choose_existing") {
        setPreview(null);
        setSessions(value.sessions);
        setMessage(
          es
            ? "Ya hay entrenamientos en esta fecha. Selecciona la sesión que quieres actualizar."
            : "This date already has training. Select the matching session to update.",
        );
      } else if (value.status === "preview") setPreview(value);
      else if (value.status === "verified") {
        setPreview(null);
        if(value.preferenceUnchanged){
          setMessage(es?"Copia verificada. Revisa de nuevo para activar futuros envíos.":"Copy verified. Preview again to enable future publishing.");
          return;
        }
        setMessage(
          es
            ? "Entrenamiento verificado en Nolio. Recepción en Garmin sin confirmar."
            : "Workout verified in Nolio. Garmin receipt is unconfirmed.",
        );
      }
    } catch (error) {
      setPreview(null);
      setMessage(error instanceof Error ? error.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>{es ? "Publicar en Nolio" : "Publish to Nolio"}</summary>
      {!sports.length ? (
        <button type="button" disabled={busy} onClick={() => request("load")}>
          {es ? "Ver deportes conectados" : "Load connected sports"}
        </button>
      ) : (
        <>
          <label>
            {es ? "Deporte en Nolio" : "Nolio sport"}{" "}
            <select
              value={sport}
              disabled={busy}
              onChange={(e) => {
                setSport(e.target.value);
                setPreview(null);
                setSessions([]);
                setExisting("");
              }}
            >
              <option value="">—</option>
              {sports.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {!!sessions.length && (
            <label>
              {es ? "Sesión existente" : "Existing session"}{" "}
              <select
                value={existing}
                disabled={busy}
                onChange={(e) => {
                  setExisting(e.target.value);
                  setPreview(null);
                }}
              >
                <option value="">—</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            <input
              type="checkbox"
              checked={auto}
              disabled={busy}
              onChange={(e) => {
                setAuto(e.target.checked);
                setPreview(null);
              }}
            />
            {es
              ? " Publicar también los futuros entrenamientos aprobados de este deporte"
              : " Also publish future approved workouts of this sport"}
          </label>
          <button
            type="button"
            disabled={busy || !sport}
            onClick={() => request("preview")}
          >
            {es
              ? "Validar pasos y orientación en Nolio"
              : "Preview steps and fueling guidance in Nolio"}
          </button>
        </>
      )}
      {preview && (
        <>
          {preview.replaces && (
            <details>
              <summary>
                {es ? "Sesión que se sustituirá" : "Session being replaced"}
              </summary>
              <pre className="whitespace-pre-wrap">{preview.replaces}</pre>
            </details>
          )}
          <pre className="whitespace-pre-wrap">
            {preview.description + "\n\n" + preview.summary}
          </pre>
          <button
            type="button"
            disabled={busy}
            onClick={() => request("publish")}
          >
            {preview.preferenceOnly
              ? es ? "Activar envíos futuros sin volver a publicar" : "Enable future publishing without resending"
              : es
              ? auto ? "Publicar y sincronizar próximas revisiones aprobadas" : "Publicar esta versión en Nolio"
              : auto ? "Publish and sync future approved revisions" : "Publish this revision to Nolio"}
          </button>
        </>
      )}
      <p role="status">{message}</p>
    </details>
  );
}
