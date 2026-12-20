# Repository Release History

`GET /v1/releases?repository=<repository>` returns HTTP 200 and the JSON
array from `ledger:CON-0018` unchanged, newest receipt first. An unknown
repository or exhausted page returns an empty array. The
[response schema](releases.schema.json) defines the summaries. A release
with no qualifying evidence has `evidence: null`. Treat stored text as
untrusted and present the evidence as reported.

Both release reads forward the optional `limit` (1–200, default 100) and
exclusive `before` cursor. For a next page, URL-encode the last summary's
repository and version as a JSON object with keys `repository` and
`version`. The cursor belongs to a requested repository when the query
selects one or more repositories. Keep the same filters for subsequent pages.

Both reads forward `verdict=true`, given at most once. With it, each entry
also carries the `verdict` of the [release detail](release-detail.md),
evaluated for the whole page; without it, entries have no `verdict`.

## Filters

| Query parameter | Meaning |
| --- | --- |
| `sender` | Exact stored release sender. Repeatable. |
| `evidence` | Selected evidence's overall status (`PASS`, `FAIL` or `ERROR`), or `none` for null evidence. Repeatable. |
| `q` | Whitespace-separated terms that must all occur as case-insensitive substrings in the repository, version or release sender. Repeatable. |

Repeated values for one parameter match any of those values. Different
parameters must all match. Cockpit forwards the query unchanged, and the ledger
applies filters before the page limit. See `ledger:CON-0018` for the parameter
limits. The history read requires a single `repository`.

The [session, headers and errors](session.md#session-headers-and-errors) apply.
A rejected query returns HTTP 400 with `{"code":"invalid_query"}`.
