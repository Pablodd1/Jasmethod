import test from "node:test";
import assert from "node:assert/strict";
import { bridgeView, clock, cursor, nativeView, timed } from "./athlete-focus";
const day = "2026-01-02",
  id = "a";
const step = {
  name: "Run",
  phase: "work",
  seconds: 120,
  endpoint: { type: "time", seconds: 120 },
  zone: "z2",
};
const session = {
  id: "one",
  revision: "v1",
  sport: "run",
  title: "Session",
  durationMin: 2,
  verdict: "ready",
  prescription: { verdict: "full", targets: {}, steps: [step] },
};
const data = {
  userId: id,
  date: day,
  timezone: "UTC",
  sessions: [session],
  connectors: [],
  recovery: { mode: "training", safetyStatus: "clear" },
};
test("Focus checks day, owner and clearance before enabling timed workouts", () => {
  const view = (value: unknown) =>
    nativeView(value, id, day, false).sessions[0];
  assert.ok(view(data).canTime);
  for (const change of [{ userId: "b" }, { date: "2026-01-03" }])
    assert.throws(() => view({ ...data, ...change }));
  for (const change of [
    { recovery: { mode: "hold" } },
    { sessions: [{ ...session, completed: true }] },
    { sessions: [{ ...session, verdict: "blocked" }] },
    {
      sessions: [
        {
          ...session,
          prescription: {
            ...session.prescription,
            steps: [{ ...step, endpoint: { type: "distance", meters: 400 } }],
          },
        },
      ],
    },
  ])
    assert.equal(view({ ...data, ...change }).canTime, false);
});
test("Focus Nolio view rejects another account, date or malformed day and never times manual steps", () => {
  const w = {
    id: "s",
    revision: "v",
    name: "Run",
    header: "Training",
    steps: [{ phase: "work", text: "Run", seconds: 60, timed: true }],
  };
  const input = { userId: id, day, sessions: [w] };
  assert.ok(bridgeView(input, id, day)[0].canTime);
  for (const change of [
    { userId: "b" },
    { day: "2026-01-03" },
    { sessions: null },
  ])
    assert.throws(() => bridgeView({ ...input, ...change }, id, day));
  for (const change of [
    { actual: "Garmin" },
    { steps: [] },
    { steps: [{ ...w.steps[0], timed: false }] },
  ])
    assert.equal(
      bridgeView({ ...input, sessions: [{ ...w, ...change }] }, id, day)[0]
        .canTime,
      false,
    );
});
test("timer uses elapsed time across delayed renders", () => {
  const steps = [
    { label: "A", seconds: 60, phase: "work" },
    { label: "B", seconds: 90, phase: "rest" },
  ];
  assert.equal(cursor(steps, 60)?.label, "B");
  assert.equal(cursor(steps, 149)?.left, 1);
  assert.equal(cursor(steps, 150), null);
  assert.equal(clock(3690), "1:01:30");
  assert.equal(timed([]), false);
});
test("verified short review authorizes only that ready session, never another or a hold", () => {
  const review = {
    ...data,
    sessions: [session, { ...session, id: "other" }],
    recovery: {
      mode: "training",
      safetyStatus: "unknown",
      reviewedSessionId: session.id,
    },
  };
  const result = nativeView(review, id, day, false);
  assert.deepEqual(
    result.sessions.map((w) => w.canTime),
    [true, false],
  );
  assert.equal(result.notice, "");
  for (const change of [
    { mode: "hold" },
    { safetyStatus: "urgent" },
    { reviewedSessionId: "stale" },
  ]) {
    assert.ok(
      nativeView(
        { ...review, recovery: { ...review.recovery, ...change } },
        id,
        day,
        false,
      ).sessions.every((w) => !w.canTime),
    );
  }
});
