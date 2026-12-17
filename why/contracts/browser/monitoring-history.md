# Repository Monitoring History

`GET /v1/repositories/monitoring-history?repository=<repository>` returns
HTTP 200 and the JSON array from `ledger:CON-0041` unchanged: the changes of
the monitoring setting of one repository, newest first. A `set` event carries
the mode and note that became current, a `clear` event returns the repository
to full monitoring and carries `null` for both. `actor_name` is the display
name of the viewer who made the change. Notes and names are untrusted text
and are escaped when displayed. See the [response
schema](monitoring-history.schema.json).

`limit` (1 to 200) and `before` (the `id` of the last entry of the previous
page) page through the history; they are forwarded as given. A repository the
viewer cannot see and an unknown repository return an empty array.

A query rejected by the ledger returns HTTP 400 with
`{"code":"invalid_query"}`. A response that does not match the schema returns
HTTP 503 with `{"code":"ledger_unavailable"}`. The [session, headers and
errors](session.md#session-headers-and-errors) apply.
