# Newest attestations by execution point and context

`GET /v1/attestations/newest-by-point?repository=<repository>` returns HTTP
200 and the JSON array reported by the ledger under `ledger:CON-0030` for the
URL-encoded canonical repository name. [newest-by-point.schema.json](newest-by-point.schema.json)
defines the summary array. There is one summary per execution point and
context of that repository: the newest attestation of the combination, with
or without a commit. An attestation with several execution points appears
once for each of them; its `execution_point` names the point of the entry and
`execution_points` lists all of its points. Attestations without an execution
point form one group whose entries have no `execution_point`. An entry has no
`context` when none was reported. Entries keep the ledger order, fields and
values. A repository without attestations, or one the viewer may not see,
returns an empty array.

The [session, headers and errors](session.md#session-headers-and-errors) apply.
A missing, empty or repeated `repository` or any other query parameter returns
HTTP 400 with `{"code":"invalid_query"}`.
