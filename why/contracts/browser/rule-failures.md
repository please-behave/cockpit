# Where a rule failed

`GET /v1/rules/failures` takes the rule identity as `rule_source`, `rule_path`
and `rule_id`, the period as `from` and `to` (dates, at most 400 days, not
after today) and optionally `rule_version` and `execution_point`. Cockpit
forwards the query to `ledger:CON-0050` unchanged.

HTTP 200 returns [rule-failures.schema.json](rule-failures.schema.json) as the
ledger reports it: `repositories` counts the repositories the viewer can see
in which the rule ran in the period, and `entries` names up to 100 of the
`total` repositories in which it failed or could not run, ranked by failures,
then by the newest failure, then by repository. Each entry has its runs, its
failures (FAIL and ERROR results), the errors among them, the time of its
newest failure, the newest attestation with a FAIL result and, only when there
is none, the newest attestation with an ERROR result. When `total` is at most
100, the failures sum to the failures of the rule effectiveness report for
the same rule, period and every visible repository. A rule that is unknown or
never failed returns empty entries.

A missing, repeated, unknown or invalid parameter returns HTTP 400 with
`{"code":"invalid_query"}`. A response that does not match the schema returns
HTTP 503 with `{"code":"ledger_unavailable"}`. The read is cached like the
reports ([cached reads](session.md#cached-reads)).

The [session, headers and errors](session.md#session-headers-and-errors)
apply. The viewer ID comes from the session (REQ-0044).
