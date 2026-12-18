# Repository policy

`GET /v1/repositories/policy?repository=…` returns the [required Rule Sets
of one repository](repository-policy.schema.json) from `ledger:CON-0037`. The
`repository` parameter is the canonical repository name. Each entry names a
Rule Set, the minimum version in force with its date and the policy it comes
from, the bound version, the outcome with its non-passing members (a member with `verification` is a
`PASS` that is unverified, [why:DEC-0051](https://github.com/please-behave/why/blob/main/why/decisions/DEC-0051.yaml)), its waiver
(reason, expiry date, policy and readiness for the expiry, or `null`) and the
announced stages with their readiness. `since` is the time since which the
outcome holds, or `null` when the ledger's history has no interval for it. A Rule Set that only an announced stage
requires has no minimum, bound version or outcome.

A repository the viewer cannot see, an unknown repository, an archived
repository and a repository without a binding policy return an empty `sets`
list. A malformed query returns HTTP 400 with `{"code":"invalid_query"}`. A
response that does not match the schema returns HTTP 503 with
`{"code":"ledger_unavailable"}`.

The [session, headers and errors](session.md#session-headers-and-errors)
apply. The viewer ID comes from the session (REQ-0044).
