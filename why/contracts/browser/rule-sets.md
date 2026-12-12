# Registered Rule Sets

`GET /v1/rule-sets` returns HTTP 200 and the JSON array from
`ledger:CON-0011` unchanged. [rule-sets.schema.json](rule-sets.schema.json)
defines the response. The ledger provides one summary per identity, with the
latest version, display name and total member count, including disabled
members. An empty page returns an empty array. Treat stored text as untrusted.

Every summary carries `archived`: no repository binds any version of the set
any more. Cockpit forwards `include_archived` with `limit` and `before` as in
[Registered rules](rules.md); archived sets appear only when it is `true`.
Build the next cursor from the last Rule Set summary's identity, version and
scan. Use the Rule Set scan for Rule Set pages.

The [session, headers and errors](session.md#session-headers-and-errors) apply.
A rejected query returns HTTP 400 with `{"code":"invalid_query"}`.
