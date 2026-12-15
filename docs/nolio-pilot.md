# Nolio pilot release checklist

This change needs a separate release decision. Keep the pilot to one consenting athlete until the full round trip has evidence. JMM owns the original plan, effective prescription and approvals. A provider link, a verified publication, a delivery receipt and a completed activity prove different things.

## Before enabling

- Verify partner authorization, approved processing, retention and callback for the intended application. Use the athlete's own OAuth grant. Never reuse an assistant connection or a personal token.
- Apply the reviewed database migration before serving the new worker. Verify the observation table has row security enabled and no client access. Test expiry even with collection turned off.
- Leave `ENABLE_NOLIO_RECONCILIATION` off until permission to store the coach-reviewed plan and audit history is confirmed. Turning it on permits single-session previews and confirmed imports. The comparison itself is read-only.
- Leave `ENABLE_NOLIO_RESULTS` off until permitted sources, retention, deletion and logging have been reviewed. Configure the webhook signing secret and token encryption through the operator. Reauthorize with `real:read` for the completed-workout feature. Confirm the actual signed event format on a test account.
- Publication uses the existing connector independently. Review each athlete's per-sport opt-in and pause it before any manual calendar repair. Check outstanding submissions before changing delivery routes.
- With result access, the import and replacement paths query the exact planned ID on preview and confirmation. A linked result stops the change. Without that grant, same-day imports are preview-only and same-day or past replacements are held. Check unlinked activities separately.

## One round trip

1. As the athlete, open Connectors and compare seven days. Record both time zones and distinguish an empty day, rest, a calendar notice and an unlinked workout. Confirm the planned session remains visible before check-in.
2. As a coach with a current, consented assignment, open the same comparison. As a revoked coach and as an unassigned administrator, confirm provider comparison and import are refused.
3. Preview one timed session with supported, explicit RPE steps. Compare the full title, sport, purpose, indoor setting, time or slot, instructions, dose and recovery. Inspect the other sessions and calendar notices. Confirm wrong owner, stale revision, conflicting time, unsupported targets, protected history and expired confirmations all stop the operation.
4. After approval of that comparison, bind once. Reload both views. Confirm one provisional JMM session, one calendar event, preserved original and audit history, and unchanged provider data. A binding has no publication receipt. Edits and outbound replacement of an imported session remain held. Re-review an eligible changed provider revision through comparison.
5. Verify a fresh compatible check-in preserves every reviewed step. A conflicting budget or safety decision must hold the session. Check the original, effective plan and decision history again after scheduled processing.
6. For an approved JMM-authored session, compare the publisher preview to the selected calendar. Verify the provider detail after sending. Recheck edits, interrupted writes, pause, duplicate dispatch and the direct Garmin route independently. A verified provider copy does not establish device receipt.
7. Check the revision on each authorized channel, then inspect the physical device, steps and alerts. Verify one permitted completed activity returns with its actual source. Replay the signed event and test restriction, deletion, disconnection and expiry. The private observation remains separate from completed training and model context.
8. Repeat with a second matched and consenting athlete before expanding the pilot. Keep evidence private. Track unsupported exercises, mixed endpoints, other sports and devices separately.

## Stop conditions

Pause publishing on unexpected provider changes or ambiguous delivery. Inspect the original remote record and local receipt before any retry. Disable imports and collection if ownership or permission is uncertain. Retain the cleanup worker and authenticated revocation handling while records remain. Review provider-derived plan and audit retention separately. Never treat a feature flag as rollback of a remote calendar write.
