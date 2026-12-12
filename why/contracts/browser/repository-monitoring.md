# Repository monitoring writes

`POST /v1/repositories/monitoring` sets a repository's monitoring mode and
note. `POST /v1/repositories/monitoring/clear` returns the repository to full
monitoring. Both forward to the ledger's internal write routes in
`ledger:CON-0027` and answer HTTP 204 without a body on success. The
[request schema](repository-monitoring.schema.json) defines the JSON body:
`repository` is the exact repository key and a set also carries `mode`
(`lenient` or `ignored`) and `note`. A clear carries only `repository`. Any
other field is rejected.

The actor is taken from the session: the immutable provider user ID and the
display name of the signed-in viewer. A request cannot name one. Only an administrator
of the repository may write (DEC-0027); the ledger decides. Cockpit forwards no
history; repeating a request is idempotent as defined by the ledger.

## Session, headers and errors

The [session, headers and errors](session.md#session-headers-and-errors) apply,
with these additions. A write also requires `Sec-Fetch-Site: same-origin`
(REQ-0041).

| Status | JSON body | Meaning |
| --- | --- | --- |
| 400 | `{"code":"invalid_monitoring"}` | The body is not valid JSON of the schema, the repository key, mode or note is invalid, or the ledger rejected the write. |
| 403 | `{"code":"forbidden"}` | The request is not marked as initiated by the cockpit's own origin. |
| 403 | `{"code":"not_administrator"}` | The ledger rejected the write because the viewer does not administer the repository. |
| 404 | `{"code":"repository_not_found"}` | The ledger knows no repository with that key. |
