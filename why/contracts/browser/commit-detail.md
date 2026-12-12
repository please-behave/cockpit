# Commit Detail

`GET /v1/commits/detail?repository=<repository>&commit=<commit>` returns
HTTP 200 and the JSON array from `ledger:CON-0026` unchanged. The array contains
up to 100 attestations, newest first, with their summaries and results.
An attestation matches if it reported the commit or the ledger resolved its
link to the commit. An unmatched pair returns an empty array. See the
[response schema](commit-detail.schema.json).

URL-encode the repository identity and use the full 40- or 64-digit
hexadecimal commit ID. A query rejected by the ledger returns HTTP 400 with `{"code":"invalid_query"}`.
The [session, headers and errors](session.md#session-headers-and-errors) apply.
