# Commit Verdict

`GET /v1/repositories/commit-verdict?repository=<repository>&commit=<commit>`
returns HTTP 200 and the JSON object from `ledger:CON-0057` unchanged. See the
[response schema](commit-verdict.schema.json). It states the verdict that a
release of exactly this commit would get if the ledger received it on `day`:
`state`, `required`, `met`, `waived` and `sets` in the shape of the
[release detail](release-detail.md). A set that failed also names its
`non_passing_members`. A ledger that supports it adds `next`: the next `date` on
which the requirements change, the `changes` and the `state` of this commit on
that date, or `null` when nothing changes later. The `state` is `not_knowable` also for a repository the
viewer cannot see and for an unknown one. The read is information for people
and no gate. Treat stored text as untrusted and present it as reported.

| Status | Body | Meaning |
|---|---|---|
| 400 | `{"code":"invalid_query"}` | The ledger rejected the query. |

The [session, headers and errors](session.md#session-headers-and-errors) apply.
