# Repository Overview

`GET /v1/repositories/overview` returns HTTP 200 with the
[repository overview](repository-overview.schema.json) from `ledger:CON-0024`.
The Cockpit validates the response and preserves the fields, values and order.
The ledger supplies the oldest covering sync completion, repository states
(the [state table](https://github.com/please-behave/ledger/blob/main/why/contracts/read/repository-overview.md#heartbeat-and-status)),
observed heads and latest reported checks. Every entry carries `archived` and
the `monitoring` mode with its metadata and `viewer_administers`, whether the
signed-in viewer administers the repository (REQ-0044). The optional `include_archived` query
parameter is forwarded unchanged: archived repositories appear only when it is
`true`, and the ledger rejects a malformed value. A rejected query returns HTTP
400 with `{"code":"invalid_query"}`. An empty inventory without attestations
returns an empty `repositories` array.

The [session, headers and errors](session.md#session-headers-and-errors) apply.
