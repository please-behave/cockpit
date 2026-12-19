# Session, headers and errors

Cockpit serves the browser API to browsers on its own origin. The compatibility
version is recorded in [api.yaml](api.yaml) and appears in the path.

## Session, headers and errors

All endpoints require a live Cockpit session for a currently allowed user.
Responses carry `Content-Type: application/json`, `Cache-Control: no-store`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and the
Content Security Policy specified by REQ-0004.

| Status | JSON body | Meaning |
| --- | --- | --- |
| 401 | `{"code":"unauthorized"}` | The session is missing, invalid, expired or no longer authorized. |
| 405 | `{"code":"method_not_allowed"}` | The endpoint does not support the requested method. |
| 503 | `{"code":"ledger_unavailable"}` | The ledger request failed, timed out or returned an unexpected response. |

Errors carry no redirect or upstream details. HEAD uses the same status and
headers as GET with an empty body.

## Cached reads

`GET /v1/repositories/overview`, the reads under `/v1/reports/` and
`GET /v1/rules/failures` may be
answered from the cockpit's memory (REQ-0066). Their successful responses
carry the standard `Age` header with the seconds since the cockpit read the
ledger, `Age: 0` when it just did. A request with `Cache-Control: no-cache`
reads the ledger and renews the kept response. Other endpoints carry no `Age`
and ignore the request header.

Unknown routes under `/v1` return HTTP 404 with `{"code":"route_not_found"}`
regardless of session state. The [frontend API client](../../../frontend/src/api/client.ts)
defines the TypeScript types for the endpoint responses. Update those types
with any change to the response schemas.
