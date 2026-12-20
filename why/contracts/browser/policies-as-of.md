# Policies of an organization as of a day

`GET /v1/policy-bindings/as-of?platform=…&host=…&owner=…&date=…` returns
[what the policies of an owner required](policies-as-of.schema.json) at the end
of the UTC day `date` from `ledger:CON-0053`, with the owner addressed as on
the [compliance summary](policy-summary.md).

`bindings_recorded_since` is the day of the owner's first recorded binding
event, or `null` without one. Each policy whose binding was in force at the end
of the day is at the highest version registered by then, with its class
definitions, its assignments and its waivers. An assignment names its Rule Set
and classes, `required_since` (the date of its first stage), the `stage` in
force on the day or `null` before the first, and every stage of the version
with `started`. A waiver states with `in_force` whether it had not yet expired
on the day. The read says what was required, not how repositories stood:
it has no counts.

An unknown or invisible owner and an owner without bindings return an empty
`policies` list and a `bindings_recorded_since` of `null`. A missing or invalid
parameter returns HTTP 400 with `{"code":"invalid_query"}`. A response that
does not match the schema returns HTTP 503 with
`{"code":"ledger_unavailable"}`.

The [session, headers and errors](session.md#session-headers-and-errors)
apply. The viewer ID comes from the session (REQ-0044).
