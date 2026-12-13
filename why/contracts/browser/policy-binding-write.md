# Organization policy binding writes

`POST /v1/policy-bindings` binds a policy and
`POST /v1/policy-bindings/remove` unbinds it. Both take the same
[JSON request](policy-binding-write.schema.json), identifying the exact
owner and policy source. Cockpit adds the sender label and the session
viewer's immutable ID and display name before forwarding to
`ledger:CON-0035`. The ledger decides owner administration and validates
the owner and source. Repeated requests leave the binding and history
unchanged under the ledger contract.

The [session, headers and errors](session.md#session-headers-and-errors)
apply. Writes require `Sec-Fetch-Site: same-origin` (REQ-0041).

| Status | JSON body | Meaning |
| --- | --- | --- |
| 204 | Empty | The write succeeded. |
| 400 | `{"code":"invalid_policy_binding"}` | Invalid request body, owner or policy source. |
| 403 | `{"code":"forbidden"}` | The request is missing the same-origin mark. |
| 403 | `{"code":"not_administrator"}` | The ledger refused the write because the viewer does not administer this owner. |
| 409 | `{"code":"policy_binding_limit"}` | The owner has reached its binding limit. |
