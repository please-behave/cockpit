# Release Detail

`GET /v1/releases/detail?repository=<repository>&version=<version>` returns
HTTP 200 and the JSON object from `ledger:CON-0019` unchanged. See the
[response schema](release.schema.json). The release carries its version,
commit, receipt time and the sender with its authentication method. Its
`evidence` is `null` when no attestation qualifies; otherwise it names the
selected attestation and every Rule Set bound at `check` with its
completeness and non-passing members; a member with `verification` is a
`PASS` that is unverified
([why:DEC-0055](https://github.com/please-behave/why/blob/main/why/decisions/DEC-0055.yaml)).
Its `verdict` states whether the release was
evidenced in full on the day the ledger received it: `state` is `full`,
`not_full` or `not_knowable`, and `required`, `met` and `waived` count the
Rule Sets required that day, those met by the commit's CI run and those
waived, all `null` when the state is `not_knowable` (`ledger:CON-0051`).
`verdict.sets` lists the required Rule Sets those counts add up from, each
with the Rule Set, its minimum version, the policy that requires it, the
waiver in force, whether it is `met` and what the CI run of the commit
`bound` of it (version and completeness, or `null`); it is empty when nothing
was required and `null` when the state is `not_knowable` (`ledger:CON-0019`).
A ledger that supports it also names the `non_passing_members` of each set that
failed.
Treat stored text as untrusted and
present the evidence as reported.

| Status | Body | Meaning |
|---|---|---|
| 400 | `{"code":"invalid_query"}` | The ledger rejected the query. |
| 404 | `{"code":"release_not_found"}` | The repository and version do not identify a recorded release. |

The [session, headers and errors](session.md#session-headers-and-errors) apply.
