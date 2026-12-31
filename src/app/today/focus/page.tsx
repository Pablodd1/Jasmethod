"use client";
import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth";
import { ProtectedPage } from "@/components/gate";
import { dateKey, addDaysKey } from "@/lib/dates";
import {
  bridgeView,
  nativeView,
  clock,
  cursor,
  type FocusSession,
} from "@/lib/athlete-focus";
import { readTrainingJson } from "@/components/daily-training/training-read";
import dynamic from "next/dynamic";
import "./focus.css";

const IntervalPanel = dynamic(()=>import("./interval-panel").then(m=>m.IntervalPanel));

export default function Focus() {
  const { user } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (user && !user.onboarded) router.replace("/onboard");
  }, [user, router]);
  return (
    <ProtectedPage immersive>
      {user?.onboarded && (
        <Home
          key={[user.id, user.nolioBridge, user.timezone, user.language].join(
            ":",
          )}
          user={user}
        />
      )}
    </ProtectedPage>
  );
}
type Athlete = NonNullable<ReturnType<typeof useAuth>["user"]>;
function Home({ user }: { user: Athlete }) {
  const es = user.language === "es",
    bridge = !!user.nolioBridge;
  const t = (en: string, sp: string) => (es ? sp : en);
  const [tab, select] = useState(0),
    [day, setDay] = useState(() => dateKey(new Date(), user.timezone));
  const [attempt, retry] = useState(0),
    [choice, choose] = useState("");
  const [data, set] = useState<{
    review?: {status:string;separate:string[]};
    sessions: FocusSession[];
    notice: string;
  } | null>(null);
  const [error, fail] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    const refresh = async () => {
      const current = dateKey(new Date(), user.timezone);
      if (current !== day) {
        set(null);
        setDay(current);
        return;
      }
      try {
        const value = await readTrainingJson(
          bridge ? "/api/nolio/day?day=" + day : "/api/today",
          {
            signal: abort.signal,
            label: "Training",
            validate: (v): v is object => !!v && typeof v === "object",
          },
        );
        const next = bridge
          ? { sessions: bridgeView(value, user.id, day), notice: "", review: (value as {review?: NonNullable<typeof data>["review"]}).review }
          : nativeView(value, user.id, day, es);
        if (!abort.signal.aborted) {
          set(next);
          fail(false);
        }
      } catch {
        if (!abort.signal.aborted) {
          set(null);
          fail(true);
        }
      }
    };
    let pending = false;
    function update() {
      if (!document.hidden && !pending) {
        pending = true;
        void refresh().finally(() => {
          pending = false;
        });
      }
    }
    update();
    const timer = setInterval(update, 120000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      abort.abort();
      clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [user.id, user.timezone, day, bridge, es, attempt]);
  const w =
    data?.sessions.find((x) => x.id === choice) ??
    data?.sessions.find((x) => !x.done) ??
    data?.sessions[0];
  const detail = bridge
    ? "/today?day=" + day
    : w
      ? "/today?sessionId=" + encodeURIComponent(w.id)
      : "/today";
  const tabs = [
    t("Today", "Hoy"),
    t("Week", "Semana"),
    t("Race", "Carrera"),
    t("Coach", "Entrenador"),
  ];
  const manage = ["admin", "coach"].includes(user.role);
  const nav = (
    <nav aria-label={t("Training", "Entrenamiento")}>
      {tabs.map((name, i) => (
        <button
          key={name}
          aria-current={tab === i ? "page" : undefined}
          onClick={() => {
            select(i);
            window.scrollTo(0, 0);
          }}
        >
          {name}
        </button>
      ))}
    </nav>
  );
  const name = user.name?.trim().split(/\s+/)[0];
  return (
    <div className="focus-app">
      <header>
        <div>
          <strong>
            JMM<span>.</span>
          </strong>
          {nav}
          <Link href="/settings" aria-label={t("Profile", "Perfil")}>
            {user.name
              ?.split(" ")
              .map((x) => x[0])
              .join("")
              .slice(0, 2) || "JMM"}
          </Link>
        </div>
      </header>
      <main>
        <h1>{tab ? tabs[tab] : t("Hi", "Hola") + (name ? ", " + name : "")}</h1>
        {tab === 0 && (
          <>
            <div className="fx-row">
              <span>
                {bridge ? "Nolio" : "JMM"} · {day}
              </span>
              <button
                onClick={() => {
                  retry((n) => n + 1);
                  fail(false);
                }}
              >
                {t("Refresh", "Actualizar")}
              </button>
            </div>
            {error ? (
              <p role="alert">
                {t(
                  "Unable to verify the schedule.",
                  "No se pudo verificar el plan.",
                )}{" "}
                <Link href="/connectors">
                  {t("Check connection", "Revisar conexión")}
                </Link>
              </p>
            ) : !data ? (
              <p role="status">
                {t("Checking today’s plan…", "Verificando el plan…")}
              </p>
            ) : (
              <>
                {data.sessions.length > 1 && (
                  <label>
                    {t("Session", "Sesión")}{" "}
                    <select
                      value={w?.id}
                      onChange={(e) => choose(e.target.value)}
                    >
                      {data.sessions.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {data.notice && <p role="status">{data.notice}</p>}
                {data.review?.status === "consent" && <Link href="/connectors/nolio-team">
                  {t("Connect completed workouts (optional)", "Conectar actividades completadas (opcional)")}
                </Link>}
                {data.review?.status === "unavailable" && <p role="status">
                  {t("Completed activities unavailable. Check connection and time zone.", "Actividades completadas no disponibles. Revisa la conexión y la zona horaria.")}
                </p>}
                {data.review?.status === "verified" && data.review.separate.length > 0 && <aside>
                  <strong>{t("Completed separately · no confirmed plan match", "Completado por separado · sin vínculo confirmado con el plan")}</strong>
                  {data.review.separate.map((summary,i)=><p key={i}>{summary}</p>)}
                </aside>}
                <section className="fx-hero">
                  <div>
                    <b>{w?.result || t("Today", "Hoy")}</b>
                    <h2>
                      {w?.title ||
                        data.notice ||
                        t("No scheduled workout", "Sin sesión programada")}
                    </h2>
                    <p>{w?.summary}</p>
                    {w?.canTime ? (
                      <Timer
                        key={[day, w.id, w.revision].join(":")}
                        w={w}
                        es={es}
                      />
                    ) : (
                      <Link className="fx-action" href={detail}>
                        {t("Review day", "Revisar día")}
                      </Link>
                    )}
                  </div>
                </section>
                {w && (
                  <section className="fx-panel">
                    <div className="fx-row">
                      <h3>{t("Session plan", "Plan de sesión")}</h3>
                      <Link href={bridge ? detail : "/coach"}>
                        {bridge
                          ? t("Details", "Detalles")
                          : t("Adjust session", "Ajustar sesión")}
                      </Link>
                    </div>
                    {w.steps.length > 0 && (
                      <>
                        {w.steps.every((s) => s.seconds > 0) && (
                          <div className="fx-bars" aria-hidden>
                            {w.steps.map((s, i) => (
                              <span
                                key={i}
                                style={{ flex: s.seconds }}
                                data-kind={
                                  /recovery|rest/i.test(s.phase)
                                    ? "easy"
                                    : /active|work/i.test(s.phase)
                                      ? "work"
                                      : "other"
                                }
                              />
                            ))}
                          </div>
                        )}
                        <details>
                          <summary>
                            {t("Step by step", "Paso a paso")} ·{" "}
                            {w.steps.length}
                          </summary>
                          <ol>
                            {w.steps.map((s, i) => (
                              <li key={i}>{s.label}</li>
                            ))}
                          </ol>
                        </details>
                        {bridge && process.env.NEXT_PUBLIC_INTERVAL_REVIEW === "true" &&
                          <IntervalPanel key={day+w.id+w.revision} steps={w.steps} es={es} today={day}/>}
                      </>
                    )}
                    {w.note && (
                      <details>
                        <summary>
                          {t("Coach notes", "Notas del entrenador")}
                        </summary>
                        <p style={{ whiteSpace: "pre-line" }}>{w.note}</p>
                      </details>
                    )}
                    {!w.canTime && !w.done && (
                      <p>
                        {t(
                          "Timer unavailable. Review the session status and step types.",
                          "Temporizador no disponible. Revisa el estado y los tipos de paso.",
                        )}
                      </p>
                    )}
                    <Link href={detail}>
                      {bridge
                        ? t("Full Nolio session", "Sesión completa de Nolio")
                        : t(
                            "Workout, devices & results",
                            "Sesión, dispositivos y resultados",
                          )}
                    </Link>
                  </section>
                )}
              </>
            )}
          </>
        )}
        {tab === 1 && <Week key={day} day={day} user={user} />}
        {tab === 2 && <Race es={es} />}
        {tab === 3 && (
          <section className="fx-panel">
            <h3>{t("Change your training", "Ajustar el entrenamiento")}</h3>
            <p>
              {bridge
                ? t(
                    "Your schedule comes from Nolio. Review changes there with your coach.",
                    "Tu plan viene de Nolio. Revisa los cambios allí con tu entrenador.",
                  )
                : t(
                    "Review your availability and discuss changes with your coach.",
                    "Revisa tu disponibilidad y consulta los cambios con tu entrenador.",
                  )}
            </p>
            <Link href="/coach">{t("Open coach", "Abrir entrenador")}</Link>
            {!bridge && (
              <Link href="/checkin">
                {t("Update readiness", "Actualizar estado")}
              </Link>
            )}
            {manage && (
              <>
                <h3>{t("Coach workspace", "Espacio del entrenador")}</h3>
                <Link href="/admin">
                  {t("Manage athletes", "Gestionar atletas")}
                </Link>
                <Link href="/races/scenarios">
                  {t(
                    "Race scenarios & route intervals",
                    "Escenarios e intervalos de ruta",
                  )}
                </Link>
              </>
            )}
          </section>
        )}
        <footer>
          <Link href="/settings">{t("Profile", "Perfil")}</Link>
          <Link href="/connectors">{t("Connections", "Conexiones")}</Link>
          <Link href="/today">{t("Detailed view", "Vista detallada")}</Link>
        </footer>
      </main>
    </div>
  );
}
function Timer({ w, es }: { w: FocusSession; es: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [start, setStart] = useState(0),
    [saved, save] = useState(0),
    [now, setNow] = useState(0);
  const position = cursor(
    w.steps,
    Math.floor((saved + (start ? Math.max(0, now - start) : 0)) / 1000),
  );
  const running = !!start && !!position;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [running]);
  function resume() {
    const t = Date.now();
    setNow(t);
    setStart(t);
  }
  function reset() {
    setStart(0);
    save(0);
  }
  return (
    <>
      <button
        className="fx-action"
        onClick={() => {
          dialog.current?.showModal();
          resume();
        }}
      >
        {es ? "Iniciar temporizador" : "Start timer"}
      </button>
      <dialog
        ref={dialog}
        onClose={reset}
        aria-label={es ? "Temporizador" : "Session timer"}
      >
        <p>
          {position?.label ?? (es ? "Tiempo finalizado" : "Timer finished")}
        </p>
        {position && (
          <>
            <strong>{clock(position.left)}</strong>
            <button
              onClick={() => {
                if (start) {
                  save(saved + Math.max(0, Date.now() - start));
                  setStart(0);
                } else resume();
              }}
            >
              {start ? (es ? "Pausa" : "Pause") : es ? "Reanudar" : "Resume"}
            </button>
          </>
        )}
        <button onClick={reset}>{es ? "Reiniciar" : "Reset"}</button>
        <button onClick={() => dialog.current?.close()}>
          {es ? "Cerrar y borrar" : "Close and reset"}
        </button>
        <p>
          {es
            ? "Solo visual. No registra resultados."
            : "Visual only. Results aren’t saved."}
        </p>
      </dialog>
    </>
  );
}
function Week({ day, user }: { day: string; user: Athlete }) {
  const es = user.language === "es";
  const [rows, set] = useState<{ date: string; title: string }[] | null>(null);
  const [error, fail] = useState(false);
  useEffect(() => {
    if (user.nolioBridge) return;
    const c = new AbortController();
    readTrainingJson("/api/calendar?month=auto", {
      signal: c.signal,
      label: "Week",
      validate: (
        v,
      ): v is { displayWorkouts: { date: string; title: string; userId: string }[] } =>
        !!v && Array.isArray((v as { displayWorkouts: unknown }).displayWorkouts),
    })
      .then((v) => {
        if (c.signal.aborted) return;
        set(
          v.displayWorkouts.map((w) => {
            if (w.userId !== user.id) throw Error();
            return {
              title: w.title,
              date: dateKey(new Date(w.date), user.timezone),
            };
          }),
        );
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    return () => c.abort();
  }, [user.id, user.nolioBridge, user.timezone]);
  return (
    <section className="fx-panel">
      <h3>{es ? "Próximos siete días" : "Next seven days"}</h3>
      {!user.nolioBridge && !rows && (
        <p role="status">
          {error
            ? es
              ? "Calendario no disponible"
              : "Calendar unavailable"
            : "…"}
        </p>
      )}
      {Array.from({ length: 7 }, (_, i) => addDaysKey(day, i)).map((d) => (
        <div className="fx-row" key={d}>
          {new Date(d + "T12:00Z").toLocaleDateString(es ? "es" : "en", {
            weekday: "short",
            month: "short",
            day: "numeric",
            timeZone: "UTC",
          })}
          {user.nolioBridge ? (
            <Link href={"/calendar?day=" + d}>
              {es ? "Ver en Nolio" : "View Nolio plan"}
            </Link>
          ) : (
            rows && (
              <span>
                {rows
                  .filter((r) => r.date === d)
                  .map((r) => r.title)
                  .join(" · ") || (es ? "Sin sesión" : "No session")}
              </span>
            )
          )}
        </div>
      ))}
      <Link href="/calendar">
        {es ? "Calendario completo" : "Full calendar"}
      </Link>
    </section>
  );
}
function Race({ es }: { es: boolean }) {
  const [km, set] = useState(21.0975),
    [pace, adjust] = useState(240);
  return (
    <section className="fx-panel">
      <h3>{es ? "Simulador de ritmo constante" : "Even-pace simulator"}</h3>
      <p>
        {es
          ? "Valores de ejemplo. Sin ajustes por clima o condición física."
          : "Example inputs. No weather or fitness adjustments."}
      </p>
      {[5, 10, 21.0975, 42.195].map((d) => (
        <button key={d} aria-pressed={d === km} onClick={() => set(d)}>
          {d} km
        </button>
      ))}
      <label>
        {es ? "Ritmo" : "Pace"} · {clock(pace)} /km
        <input
          type="range"
          min={180}
          max={540}
          value={pace}
          onChange={(e) => adjust(Number(e.target.value))}
        />
      </label>
      <output>{clock(Math.round(pace * km))}</output>
      <Link href="/races">{es ? "Mis carreras" : "My races"}</Link>
    </section>
  );
}
