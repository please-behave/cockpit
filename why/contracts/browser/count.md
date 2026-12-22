# Attestation count

`GET /v1/attestations/count` returns HTTP 200 and the JSON object reported by
the ledger under `ledger:CON-0055`. [count.schema.json](count.schema.json)
defines the object, whose `total` is the number of attestations that match the
query, also beyond one page of the [attestation list](list.md).

The query takes the parameters of the [attestation list](list.md) except
`limit` and `before`; `from` and `to` are required. A reader that passes the
filters of its list gets the number of the runs that list pages through.

Cockpit forwards the query to the ledger unchanged and does not validate it,
and it serves no response from a cache.

The [session, headers and errors](session.md#session-headers-and-errors) apply
to this endpoint. An authorized request can also receive this response.

| Status | JSON body | Meaning |
| --- | --- | --- |
| 400 | `{"code":"invalid_query"}` | The ledger rejected the query. |
