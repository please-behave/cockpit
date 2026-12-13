# Organization policy bindings

`GET /v1/policy-bindings?platform=…&host=…&owner=…` returns the [bindings
and history](policy-bindings.schema.json) from `ledger:CON-0036`. The
browser may pass `before` and `limit` to page through history, newest first.
Active bindings always come back in full. An unknown or invisible owner
returns empty collections and no maintenance permission. A malformed query
returns HTTP 400 with `{"code":"invalid_query"}`.

The [session, headers and errors](session.md#session-headers-and-errors)
apply. The viewer ID comes from the session (REQ-0044).
