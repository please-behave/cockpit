# Rule Set compliance by repository

`GET /v1/rule-sets/compliance` forwards the `source`, `path` and `id`
query parameters to `ledger:CON-0013`. HTTP 200 returns the ledger's JSON array
unchanged. [rule-set-compliance.schema.json](rule-set-compliance.schema.json)
defines the response. The ledger reports an entry for each current repository
and bound version at `check`. It supplies each entry's completeness and
non-passing members. An entry for an unverified `PASS` has the status `PASS`
and a `verification` field with the reason, `unregistered` or `mismatch`
([why:DEC-0073](https://github.com/please-behave/why/blob/main/why/decisions/DEC-0073.yaml));
other entries have no such field. A ledger that supports it adds
`first_seen_at`, the first check it keeps that bound this version. An identity with no current bindings returns an empty
array. Treat stored text as untrusted.

The [session, headers and errors](session.md#session-headers-and-errors) apply.
A rejected query returns HTTP 400 with `{"code":"invalid_query"}`.
