import test from "node:test";
import assert from "node:assert/strict";
import { raceGarmin } from "./race-nolio";

test("Nolio reads own unrestricted Garmin training and competition pages, refusing mixed ownership or lost access", async () => {
  const keys = [
    "ENABLE_NOLIO_RESULTS",
    "NOLIO_WEBHOOK_SECRET",
    "TOKEN_ENCRYPTION_KEY",
  ];
  const before = keys.map((k) => process.env[k]);
  try {
    for (const k of keys) process.env[k] = "true";
    const owner = "usr_test",
      date_start = "2025-01-20",
      scope = "settings:read real:read";
    const row = {
      user: owner,
      date_start,
      id: "trn_a",
      source: "garmin",
      restriction: null,
      distance: { unit: "km", value: 10 },
      duration: { unit: "s", value: 3000 },
    };
    const auth = async () => ({
      token: "fixture",
      owner,
      scope,
      publishing: null,
    });
    const calls: string[] = [];
    const api = {
      auth,
      read: async (_: string, path: string) => {
        calls.push(path);
        if (path === "me/") return { id: owner, timezone: "UTC" };
        if (path.startsWith("real/competitions/"))
          return {
            has_more: false,
            data: [{ ...row, id: "cmp_1", distance: null }],
          };
        if (path.includes("starting_after="))
          return {
            has_more: false,
            data: [
              { ...row, id: "trn_b", restriction: { code: "terms" } },
              { ...row, id: "trn_c", source: "strava" },
            ],
          };
        return { has_more: true, data: [row] };
      },
    };
    const read = () => raceGarmin("fixture", date_start, "UTC", api);
    assert.deepEqual(await read(), [
      { kind: "trainings", date: date_start, seconds: 3000, meters: 10000 },
      { kind: "competitions", date: date_start, seconds: 3000, meters: null },
    ]);
    assert.ok(
      calls.some(
        (x) =>
          x.includes("starting_after=trn_a") &&
          x.includes("date_from=2025-01-14"),
      ),
    );
    row.user = "usr_other";
    await assert.rejects(read, /mismatch/);
    row.user = owner;
    let count = 0;
    api.auth = async () => ({
      ...(await auth()),
      scope: ++count === 1 ? scope : "settings:read",
    });
    await assert.rejects(read, /changed/);
    await assert.rejects(read, /permission/);
    process.env.ENABLE_NOLIO_RESULTS = "false";
    await assert.rejects(read, /disabled/);
  } finally {
    keys.forEach((k, i) => {
      if (before[i] === undefined) delete process.env[k];
      else process.env[k] = before[i];
    });
  }
});
