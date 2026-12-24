# Where a Rule Runs

`GET /v1/rules/usage` takes the rule identity as `rule_source`, `rule_path` and
`rule_id` and returns HTTP 200 with the JSON object from `ledger:CON-0056`
unchanged. Cockpit forwards the query. See the
[response schema](rule-usage.schema.json). `entries` holds, for the newest CI
run of every repository the viewer can see, one entry per version of the rule
with its status, verification, attestation and time; at most 500 are listed,
`total` counts them all and `versions` the repositories per version. A ledger
that supports it adds the first run it keeps of the rule in the repository,
`first_run_at`, and of this version, `version_first_run_at`. An unknown
rule returns empty entries. Treat stored text as untrusted and present it as
reported.

| Status | Body | Meaning |
|---|---|---|
| 400 | `{"code":"invalid_query"}` | The ledger rejected the query. |

The [session, headers and errors](session.md#session-headers-and-errors) apply.
