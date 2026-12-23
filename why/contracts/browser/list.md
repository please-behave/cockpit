# Attestation list

`GET /v1/attestations` returns HTTP 200 and the JSON array reported by the
ledger under `ledger:CON-0004`. [list.schema.json](list.schema.json) defines the
summary array. The summaries are ordered from newest to oldest and the array is
empty when nothing matches. Fields, values and order are preserved as reported.
The array includes attestations from every execution point. A summary omits
`commit` when the run reported none and carries the sender's `agent` when
reported and the optional `context` that tells apart runs of one execution
point at one commit. Each entry can also carry the optional `linked_commit`
described in [Attestation](attestation.md). The `sender`, `agent` and `context`
are untrusted text.

| Query parameter | Meaning |
| --- | --- |
| `platform`, `host`, `owner` | One owner by its platform, host and name, all three together. Only attestations of its repositories match. |
| `mine` | `true`: only attestations of repositories where the viewer has at least push access. |
| `from`, `to` | Days as `YYYY-MM-DD` in the time zone of the ledger, both or neither, at most 400 and `to` not after today. Only attestations received on these days match. |
| `limit` | The greatest number of summaries to return, an integer from 1 to 200. The ledger defaults it to 100. |
| `before` | A UUID. Only attestations with a smaller identifier are returned. Without it the page starts at the newest attestation. |
| `repository` | A URL-encoded normalized repository identity. Only attestations with the exact stored identity match. Omit it to include all repositories. |
| `sender` | The exact stored sender. Repeatable. |
| `overall` | `PASS`, `FAIL` or `ERROR`. Repeatable. |
| `execution_point` | Matches attestations whose execution points include the value. Repeatable. |
| `context` | The exact stored context. Repeatable. |
| `q` | Text whose whitespace-separated terms must all occur, ignoring case, in the repository or sender. Repeatable. |
| `rule_source`, `rule_path`, `rule_id` | One rule identity, all three together; source and path may be empty. Only attestations with a result of this rule match. |
| `rule_version` | With the rule identity: only results of this exact rule version. |
| `rule_status` | With the rule identity: only results with this status, `PASS`, `FAIL`, `ERROR`, `NOT_RUN` or `WARN`. |

A repeatable parameter given more than once matches any of its values, and
different parameters must all match. A rule parameter without the complete
rule identity, or given more than once, is an invalid query. The ledger applies the filters before
the page limit.

[Attestation count](count.md) gives the number of attestations that match the
same filters.

Cockpit forwards the query to the ledger unchanged and does not validate it. A
reader pages by passing the identifier of the last summary it received as
`before` and retaining the same filters when present. A page
with fewer summaries than `limit` is the last one.

The [session, headers and errors](session.md#session-headers-and-errors) apply
to this endpoint. An authorized request can also receive this response.

| Status | JSON body | Meaning |
| --- | --- | --- |
| 400 | `{"code":"invalid_query"}` | The ledger rejected the query. |
