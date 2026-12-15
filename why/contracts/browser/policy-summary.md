# Organization policy compliance summary

`GET /v1/policy-bindings/summary?platform=…&host=…&owner=…` returns the
[compliance summary](policy-summary.schema.json) of the policies an owner
binds from `ledger:CON-0038`. Each policy lists its classes with their member
counts, and an attribute class also the number of repositories whose
properties are unknown. Each assignment names its Rule Set, its classes, the
stage in force, the number of repositories in its scope, their counts per
outcome against that stage (`waived` counts the repositories whose unexpired
waiver replaces the outcome) and the readiness counts for the next stage.

An unknown or invisible owner and an owner without bindings return an empty
`policies` list. A malformed query returns HTTP 400 with
`{"code":"invalid_query"}`. A response that does not match the schema returns
HTTP 503 with `{"code":"ledger_unavailable"}`.

The [session, headers and errors](session.md#session-headers-and-errors)
apply. The viewer ID comes from the session (REQ-0044).
