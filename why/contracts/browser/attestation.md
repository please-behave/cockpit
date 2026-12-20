# Attestation

`GET /v1/attestations/{id}` takes the attestation UUID in the path. HTTP 200
returns the JSON object reported by the ledger under `ledger:CON-0003`.
[attestation.schema.json](attestation.schema.json) defines its structure.
The object contains the summary fields, the bound Rule Sets and the results
in reported order. The summary omits `commit` when the run reported none and
carries the sender's `agent` and `context`, untrusted texts, when reported. The
`context` is an opaque string of 1 to 128 characters that names what differs
between runs of one execution point at one commit; the ledger gives it no
meaning ([why:DEC-0034](https://github.com/please-behave/why/blob/main/why/decisions/DEC-0034.yaml)). The optional
`linked_commit` is the full Git commit ID resolved by the ledger from the
sender's local post-commit link. The summary's `auth_method` states how the
gateway authenticated the sender (`github_oidc` or `api_key`) and is `null`
or absent for runs stored before the ledger recorded it. The detail's
`ci_run_url` is the HTTPS address of the CI run that produced the
attestation, `null` or absent when none was stored. Cockpit preserves the ledger's fields and
values, including the `received_at` timestamp, which follows
[why:DEC-0027](https://github.com/please-behave/why/blob/main/why/decisions/DEC-0027.yaml).
Each binding in `rule_sets` contains the set's `source`, `path`, `id`, `version` and
`execution_points`, including bindings whose set version is unregistered.
Older responses can omit the array. The ledger returns an empty array when
it has no bindings for an attestation. A binding's optional `description` is
the stored description of the matching registered Rule Set version.

Each result carries the ledger's `verification` object. The status is
`verified` or `unverified`. An unverified result includes the ledger's reason,
`unregistered` or `mismatch`. Verification describes the match to a registered
rule version and is separate from the reported outcome in the result's `status`.
When the ledger includes a `rule` object, it carries the source, path, and local
rule ID, plus the version if reported. The result's top-level `id` is the
run-scoped identifier. The optional top-level `name` is untrusted text from
the matching registered rule version, when that registration has a name. The
optional top-level `description` comes from the same registration, independent
of whether its digest matches the result. Both kinds of description are passed
through in full, omitted when the matching registration has no description or
is absent, and must be rendered as untrusted text.

The [session, headers and errors](session.md#session-headers-and-errors) apply
to this endpoint. An authorized request can also receive these responses.

| Status | JSON body | Meaning |
| --- | --- | --- |
| 400 | `{"code":"invalid_identifier"}` | The path identifier is malformed. |
| 404 | `{"code":"attestation_not_found"}` | The ledger has no attestation with that identifier. |
