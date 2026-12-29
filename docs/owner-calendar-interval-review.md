# Owner calendar and interval review

## Release and rollback

Baseline deb0d23. The existing calendar accepts planned:read and settings:read. The legacy results worker requires a webhook and conflicts with Team enrollment. Never enable that worker to get Team reads.

1. Review the Team App's permitted scopes, Garmin use, consent, retention and revocation policy before rollout. Use the isolated owner enrollment and keep publishing and reminders off. No schema migration.
2. JMM_NOLIO_TEAM_RESULTS=true offers a separate, optional OAuth transaction on /connectors/nolio-team. It requests exactly planned:read, settings:read and real:read. Only the enrolled account can use it. A successful consent replaces the encrypted calendar grant. A declined grant must leave the previous database row intact. The original one-read preview and planned-only flow remain separate.
3. On Focus compare author, local date, sport, durations, steps and revision with the provider in both languages. Inspect Week and both sessions on double days. Check that revised, moved and deleted items disappear from their former slots. The day endpoint verifies the list twice and compares the account before returning. Completed summaries are transient. An unmatched activity cannot complete a scheduled session. A time zone mismatch or incomplete day leaves results unavailable. Check race evidence separately. Do not attach athlete records to GitHub.
4. NEXT_PUBLIC_INTERVAL_REVIEW=true at build exposes a local comparison inside Focus for explicit running and cycling blocks. Check both flags independently. Run npm test, npx tsc --noEmit, npm run build and scripts/focus-mobile.cjs against loopback port 3181 with the same public flag.
5. Roll back by reconnecting planned-only before disabling the Team flag. Verify reduced provider consent, revoke any superseded grant if necessary and check Today again. A broader grant fails closed if the flag is off. Rebuild without the public flag to remove the comparison. No workout rollback or message replay.

## Recovery evidence and limits

All studies below measured acute exercise responses in small male samples. None establishes an optimal recovery duration, long-term adaptation, or transfer to swimming, strength or multisport sessions.

- Nine men performed 60 s knee-extension bouts. With 18, 30 and 48 s passive pauses, mean tolerable time was 304, 516 and 847 s respectively. [Chidnok et al., 2013](https://doi.org/10.1152/ajpregu.00406.2013)
- Seven men cycled to exhaustion. Relative to constant severe exercise, work above critical power increased 46%, 98% and 220% with heavy, moderate and light recovery. [Chidnok et al., 2012](https://doi.org/10.1249/MSS.0b013e31823ea28a)
- Twelve men alternated 15 s at 120% maximal aerobic speed with 15 s recovery. Mean exhaustion times were 445 s with running at 50% and 745 s with passive rest. This format cannot determine the best pause for longer repeats. [Dupont and Berthoin, 2004](https://doi.org/10.1139/h2004-054)
- Nine men performed two six-minute heavy cycling bouts. The larger primary oxygen uptake amplitude persisted through 45 minutes of rest but was absent at 60 minutes. This does not set a ten-minute recovery limit. [Burnley et al., 2006](https://doi.org/10.1152/japplphysiol.00475.2006)

## Scope of the comparison

The plan retains original step text, units, cue, target, LAP and timing. Only explicit work and recovery phases supply review data. The recovery movement is an interpretation of supported English and Spanish cues. Ambiguous or absent movement remains unclassified. The program never derives intent from heart rate or creates CP, FTP, VT1, VT2, LT1 or LT2 values. No new threshold store or threshold conversions. No modification of chat, exports, scheduling or provider writes.

The athlete supplies the goal and two distinct dates for comparable sessions, on-target counts, RPE and recovery feedback. Optional per-rep values use seconds/km or watts. Range requires a full series. Self-report does not verify provider telemetry. Two observations are a product safeguard. Only repeated misses and short-recovery feedback on quality work can prompt a conversation about an already allowed standing option. Preserve the entire prescribed pause. Athlete and coach must agree separately before any material change.

## Validation still required

On a consenting owner's compatible phone and watch, verify course and workout separately, including timed recoveries and physical HR alerts. Confirm provider identity, consent, actual-to-plan links, lap triggers, sport, sequence, units and coverage before automating comparisons. A session-end lap alone is insufficient. No automatic lap pairing, threshold reconciliation or longitudinal outcomes are claimed.

For a voluntary within-athlete comparison, use only already scheduled comparable sessions where both recovery modes are approved. Alternate order across pairs with the same work targets, recovery time, weekly volume and hard-day count. Record conditions, completion, target hits, split range, session load, RPE, symptoms and next-day fatigue. Stop the comparison for pain or worsening fatigue and seek coach review. Check the next comparable performance separately. Report missing observations, selection effects and order effects. Do not infer chronic benefit from acute tolerance.
