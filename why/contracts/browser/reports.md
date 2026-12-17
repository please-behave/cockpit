# Reports

Four session-protected reads return HTTP 200 and the JSON object of the
ledger's report read unchanged (why:DEC-0048):

| Read | Ledger contract | Response schema |
| --- | --- | --- |
| `GET /v1/reports/compliance` | `ledger:CON-0042` | [compliance-report.schema.json](compliance-report.schema.json) |
| `GET /v1/reports/violations` | `ledger:CON-0043` | [violation-report.schema.json](violation-report.schema.json) |
| `GET /v1/reports/exemptions` | `ledger:CON-0044` | [exemption-report.schema.json](exemption-report.schema.json) |
| `GET /v1/reports/point-in-time` | `ledger:CON-0045` | [point-in-time-report.schema.json](point-in-time-report.schema.json) |

The query is forwarded as given. The first three name exactly one scope, an
owner (`platform`, `host`, `owner`), a `repository`, a policy
(`policy_source`, `policy_path`, `policy_ref`) or a Rule Set
(`rule_set_source`, `rule_set_path`, `rule_set_id`), and a period `from` to
`to` of calendar dates in UTC, both included, at most 400 days and not after
today. The point in time takes `repository` and `date`.

Every response states in `repositories` how many repositories in scope the
viewer can see. A scope the viewer cannot see, including an unknown one,
returns `0` and empty results. Violations and exemptions are not paged. Notes,
reasons and names are untrusted text and are escaped when displayed.

A query rejected by the ledger returns HTTP 400 with
`{"code":"invalid_query"}`. A response that does not match the schema returns
HTTP 503 with `{"code":"ledger_unavailable"}`. The [session, headers and
errors](session.md#session-headers-and-errors) apply. The viewer ID comes from
the session (REQ-0044).
