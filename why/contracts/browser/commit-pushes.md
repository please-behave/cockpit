# Commit Pushes

`GET /v1/commits/pushes?repository=<repository>&commit=<commit>` returns
HTTP 200 and the JSON array from `ledger:CON-0040` unchanged. The array
contains up to 3 push records whose outgoing commits contain the commit,
newest first. Each record lists the outgoing commits of a pre-push run in push
order with their run counts per execution point, the pre-push run, and each
reference update with the check at its new tip. `truncated` is `null` when the
truncation of an older record is unknown. A record states which commits a
pre-push run sent out, not that the remote accepted them (ledger:CON-0039). An
unknown repository or commit returns an empty array. See the
[response schema](commit-pushes.schema.json).

The query rules of the [commit detail](commit-detail.md) apply. A query
rejected by the ledger returns HTTP 400 with `{"code":"invalid_query"}`.
The [session, headers and errors](session.md#session-headers-and-errors) apply.
