# Latest Releases

`GET /v1/releases/latest` returns HTTP 200 and the JSON array from
`ledger:CON-0017` unchanged. The ledger selects the latest release of every
repository with a release by receipt time, then applies the filters and
pages the results. Repositories without a matching latest release are absent.
See the [response schema](releases.schema.json).

Supply `limit` and `before` as in [repository release history](release-history.md).
The [shared release filters](release-history.md#filters) apply. The latest
read also accepts repeatable `repository` values that match exact stored
repository identities.

The [session, headers and errors](session.md#session-headers-and-errors) apply.
A rejected query returns HTTP 400 with `{"code":"invalid_query"}`.
