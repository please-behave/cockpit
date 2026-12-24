# Reports

Eleven session-protected reads return HTTP 200 and the JSON object of the
ledger's report read unchanged (why:DEC-0067):

| Read | Ledger contract | Response schema |
| --- | --- | --- |
| `GET /v1/reports/compliance` | `ledger:CON-0042` | [compliance-report.schema.json](compliance-report.schema.json) |
| `GET /v1/reports/violations` | `ledger:CON-0043` | [violation-report.schema.json](violation-report.schema.json) |
| `GET /v1/reports/exemptions` | `ledger:CON-0044` | [exemption-report.schema.json](exemption-report.schema.json) |
| `GET /v1/reports/rule-effectiveness` | `ledger:CON-0046` | [rule-effectiveness-report.schema.json](rule-effectiveness-report.schema.json) |
| `GET /v1/reports/hook-friction` | `ledger:CON-0047` | [hook-friction-report.schema.json](hook-friction-report.schema.json) |
| `GET /v1/reports/hook-coverage` | `ledger:CON-0048` | [hook-coverage-report.schema.json](hook-coverage-report.schema.json) |
| `GET /v1/reports/point-in-time` | `ledger:CON-0045` | [point-in-time-report.schema.json](point-in-time-report.schema.json) |
| `GET /v1/reports/releases` | `ledger:CON-0051` | [releases-report.schema.json](releases-report.schema.json) |
| `GET /v1/reports/deployments` | `ledger:CON-0058` | [deployments-report.schema.json](deployments-report.schema.json) |
| `GET /v1/reports/state-changes` | `ledger:CON-0052` | [state-changes-report.schema.json](state-changes-report.schema.json) |
| `GET /v1/reports/rule-set-versions` | `ledger:CON-0054` | [rule-set-versions-report.schema.json](rule-set-versions-report.schema.json) |

The query is forwarded as given. The scoped reads name either exactly one
object, a `repository`, a policy (`policy_source`, `policy_path`,
`policy_ref`) or a Rule Set (`rule_set_source`, `rule_set_path`,
`rule_set_id`), or a selection of filters combined with AND: `all=true` alone
for every visible repository, an owner (`platform`, `host`, `owner`),
`mine=true` for the viewer's repositories with at least push access, a class
(`class_source`, `class_path`, `class_ref`, `class_id`) or a custom property
(`property`, `value`). A selection counts the repositories that belong to it
today, also for past days. Every scoped read but the point in time leaves out
the repositories archived today unless `include_archived=true`; `false` is the
default, and any other value is refused with the invalid query error. A class
never selects an archived repository. Every read names a period `from` to
`to` of calendar dates in the time zone of the ledger, both included, at most 400 days and not after
today. The rule effectiveness read also takes the parameters `rule_source`,
`rule_path`, `rule_id`, `rule_version` and `execution_point`, all five or none,
to select the series of one rule version, and `rank`: `failures`, the
default, or `errors`, which lists in `failed` only the rule versions with an
`ERROR` result, ranked by them. A failure is a `FAIL` or an `ERROR` result,
and `errors` states how many of the `failures` are `ERROR` results, in each
entry of `failed` and each day of the series. The violation read also takes
`outcomes`: `failing`, the default, returns the intervals in which a required
Rule Set failed; `unmet`, allowed with the `repository` scope and with a
selection that names `platform`, `host` and `owner` (alone or with a class, a
property or `mine`), returns the intervals of `no_evidence`, `missing`,
`outdated` and `failing`; `all`, allowed only with the `repository` scope,
returns the intervals of every outcome. Any other scope with `unmet` or `all`
is refused with the invalid query error. Each interval carries its `outcome` and, once it
ended, the `next_outcome` that followed it, `not_required` when no stage
required the Rule Set any more; `next_outcome` is null while the interval is
open. The point in time takes `repository` and `date`; its `check` names the
check attestation in force at the end of the day (`id`, `commit`, `overall`,
`received_at`), the one the repository overview would have named as
`latest_check` then, or `null` when none had been recorded by then. The releases read takes
the scope and period of the compliance read, but no policy or Rule Set
scope, and lists the releases received in the period newest first, at most
500, with `total` stating how many there are; each entry has the release
metadata without `evidence` and its `verdict`. The deployments read takes the
same query and lists the deployments received in the period in the same way,
also those replaced since, each with `current`, false once another one replaced
it on its target, and its `verdict`. The state changes read takes
the same scope as the releases read and compares the two days `from` and `to`
alone: it states in `total` how many repositories in scope have another
state at the end of `to` than at the end of `from` (`in_order`, `to_fix`,
`not_checked`, `exempt`, or `null` without a state), counts them per pair of
states in `transitions` and names at most 500 of them in `entries`, those
that became `to_fix` first, then by repository. The Rule Set versions read
takes only the Rule Set scope (`rule_set_source`, `rule_set_path`,
`rule_set_id`) and the period of the compliance read. It lists each version
that a visible repository used on a day of the period, oldest first, with the
first and last day it was seen, which may lie outside the period, and per day
of the period how many visible repositories used it. A repository counts as
using a version on every day from the first to the last check that bound it,
so it counts throughout a pause and for two versions on the day it moved.

Every response but the releases, deployments and Rule Set versions reads states in `repositories` how many repositories in scope the
viewer can see, and the compliance, violation, exemption and rule
effectiveness reports state in `recorded_since` the first day recorded for
them, for rule effectiveness the earliest first run of a rule in them, null
when nothing is recorded. The compliance report states it also for each entry
of `owners`, over that owner's repositories in scope. A scope the viewer cannot see, including an unknown one,
returns `0` and empty results. Violations and exemptions are not paged;
rankings hold at most 100 entries and state their total. Notes, reasons and
names are untrusted text and are escaped when displayed.

A query rejected by the ledger returns HTTP 400 with
`{"code":"invalid_query"}`. A response that does not match the schema returns
HTTP 503 with `{"code":"ledger_unavailable"}`. The [session, headers and
errors](session.md#session-headers-and-errors) apply. The viewer ID comes from
the session (REQ-0044).
