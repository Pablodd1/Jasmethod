# Race scenarios and route-aware running | Developer review

## Release map

- [#155](https://github.com/Pablodd1/Jasmethod/pull/155), merged at e6d77bf. GPX headings, time-dependent wind, swim current, bike power, brick comparisons, training replay and local GPS. Production checks covered the scenario page, shipped bundle and anonymous API denials. Authenticated athlete accuracy remains unverified.
- [#156](https://github.com/Pablodd1/Jasmethod/pull/156), review at 37a0317. Bilingual command edits, measured setup comparisons, humid air density with surface pressure, bike/run carbohydrate and energy intake, 90-day fuel/GI evidence and owner-only seven-day Nolio Garmin summaries. Recheck the fixes for stale power pairs on shoe changes, GPS resets on language/unit changes and historical exact watts. PSI, experience and shoe labels alone provide no time credit. Intake is distinct from energy expenditure. The dialog supports specific commands only.
- This independent branch starts at e6d77bf. Check both PRs together before release. No database migration, athlete calendar change, provider write, direct Garmin sync or Connect IQ installation. Run the tests below before promotion.

## Coach acceptance

1. Open /races/scenarios as coach or administrator. Expand Route-aware running intervals. Verify anonymous, athlete and cross-origin POST denial. Requests use the JMM server, with no database storage or external map requests. Keep route coordinates out of logs and PRs.
2. Load a single GPX track or FIT course. Optional Overpass JSON should include highway ways and their nodes. Enter additional hazards in metres from origin. Inspect both directions of a loop. A junction shared by two ways may just be a change in road tagging. Signals and crossings can be missing. No live traffic data.
3. Verify the first feasible start with all distances unchanged. Hazard nodes within 25 m of short segments are projected onto each traversal. Active intervals exclude a 50 m margin on both sides of each marker. These are design choices, not validated safety thresholds. Recovery and warm-up can cross hazards. Check grade and signed headwind with known inputs. Distances alone cannot establish physiological load.
4. Confirm start coordinates and all crossings. Change any field and verify approval clears. The server recomputes the preview and checks the submitted revision. This is a coach confirmation, not a durable signature or separate athlete consent. No fit must block export.
5. Decode FIT and inspect TCX separately. FIT is an open-target distance workout. TCX provides course points and synthetic timestamps using one planning pace. Begin at the displayed offset. Establish device behavior for simultaneous navigation, drift, pauses, missed cues and rerouting on each model before field use. Never rely on a cue for right of way.
6. The standalone timed run tests only step transitions. Check 12 steps totaling 45 minutes. No personal records are required. For later validation, confirm Nolio real:read and ENABLE_NOLIO_RESULTS, check Garmin provenance and duplicate handling across completed training and races, then compare held-out errors against actual splits. Never infer race accuracy from synthetic tests.

## Reproduce

- Run `node --import tsx --test src/lib/route-run.test.ts src/lib/race-comparison.test.ts`, `npx tsc --noEmit`, `npm test` and `npm run build`.
- Review src/lib/route-run.ts, src/components/route-run.tsx and src/app/api/race-scenarios/route-run/route.ts. Synthetic coverage includes SDK round trips, invalid inputs, repeated visits, no fit, changed revisions and mocked roles. TCX XML validation does not establish device compatibility.

## Phase two research

- Garmin [workouts](https://developer.garmin.com/fit/articles/file-types/workout.html) and [courses](https://developer.garmin.com/fit/file-types/course/) describe different files. No verified coordinate trigger for native workout steps. Treat course point alerts as model-dependent. Ask Garmin about simultaneous course and workout behavior on target watches and Edge models.
- Investigate an active [data field](https://developer.garmin.com/connect-iq/api-docs/Toybox/WatchUi/DataField.html) with explicit position access and device-specific permission checks. [ActivityPrompts](https://developer.garmin.com/connect-iq/api-docs/Toybox/ActivityPrompts.html) can suppress native prompts. Verify audio routing, [tones and vibration](https://developer.garmin.com/connect-iq/api-docs/Toybox/Attention.html) and supported devices before promising speech. [Background services](https://developer.garmin.com/connect-iq/articles/core-topics/Backgrounding.html) are event-driven. Do not schedule continuous guidance through a periodic background task. Follow [store review](https://developer.garmin.com/connect-iq/submit-an-app/) for distribution.
- Test [GPS uncertainty](https://support.garmin.com/en-US/?faq=aZc8RezeAb9LjCDpJplTY7), missed [OSM signals](https://wiki.openstreetmap.org/wiki/Traffic_signal), parallel streets and stale data. Suppress cues when position is ambiguous. Confirm licensing and attribution before redistributing extracts. The reel is a design brief only.
