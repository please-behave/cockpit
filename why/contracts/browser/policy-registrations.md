# Policy registration history

`GET /v1/policy-registrations?source=…&path=…&ref=…` returns the
[registered states](policy-registrations.schema.json) of one policy source from
`ledger:CON-0034`, the one registered last first, each in the form of the
[registered policy state](policy-registration.md) without its document, and in
`current` the `registration` of the current state or `null`.

An unknown source, and a source the viewer cannot see, return an empty list. A
malformed query returns HTTP 400 with `{"code":"invalid_query"}`. A response
that does not match the schema returns HTTP 503 with
`{"code":"ledger_unavailable"}`. The read is not cached.

The [session, headers and errors](session.md#session-headers-and-errors)
apply. The viewer ID comes from the session (REQ-0044).
