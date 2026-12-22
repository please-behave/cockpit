# Registered policy state

`GET /v1/policy-registrations/detail?source=…&path=…&ref=…&registration=…`
returns one [registered policy state](policy-registration.schema.json) whole
from `ledger:CON-0049`: the source, directory and branch as registered, the
identifier of the state in `registration`, the optional `version` or `null`,
the commit that first registered the content, the digest and time of the
registration and the policy document with its classes, assignments with their
stages and waivers.

Every read that names a policy state carries its `registration`, `version`,
`commit` and `registered_at` in this form.

A malformed query returns HTTP 400 with `{"code":"invalid_query"}`. An unknown
source or registration, and a source the viewer cannot see, return HTTP 404 with
`{"code":"policy_state_not_found"}`. A response that does not match the
schema returns HTTP 503 with `{"code":"ledger_unavailable"}`. The read is not
cached.

The [session, headers and errors](session.md#session-headers-and-errors)
apply. The viewer ID comes from the session (REQ-0044).
