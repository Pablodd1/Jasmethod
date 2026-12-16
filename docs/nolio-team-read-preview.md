# Nolio Team App read preview

This preview uses a separate OAuth client. A signed-in JMM user can authorize one read of the latest completed training on their own Nolio account. Nolio lists races separately. JMM returns a private JSON summary and discards both tokens and workout data. It stores only a ten-minute OAuth transaction with a single-use state.

## Preview configuration

- The routes return 404 unless VERCEL_ENV is preview and the dedicated configuration is present.
- Use a stable HTTPS preview origin for NEXT_PUBLIC_APP_URL and an isolated preview database. Use NOLIO_TEAM_CLIENT_ID and NOLIO_TEAM_CLIENT_SECRET for the Team App. Do not reuse the publishing client.
- The callback is the preview origin followed by `/api/connectors/nolio-team/callback` without a trailing slash.
- The only scope is `real:read`. The identity endpoint requires no extra scope. No webhook, result collection flag, publishing opt-in or worker is needed.

## Review procedure

Use synthetic responses and an isolated JMM session for review. Do not use an athlete account.

1. Open `/connectors/nolio-team`. The button submits a same-origin POST. Check the redirect for S256 PKCE, the separate callback and exactly one scope, `real:read`.
2. With a missing scope, only `planned:read`, or an extra `planned:write`, expect 403 before any API read. A wrong JMM user, expired state or replay must fail before token exchange.
3. With a matching identity, expect GET `/api/v2/me/` followed by GET `/api/v2/real/trainings/` with limit 1, a field selection and no athlete selector. Expect only date, restriction status, duration in seconds and distance in meters. Missing or restricted measurements stay null.
4. An empty complete page returns a null workout. A different owner or multiple rows must fail. No response may include a token, provider ID, GPS coordinates or notes.
5. Compare the publishing connector, workout rows and job queue before and after. They must be unchanged. The existing publishing authorization and callback continue to use their original routes and scopes.
