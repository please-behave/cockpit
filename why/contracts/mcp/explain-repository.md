# Explain repository

The tool `explain_repository` of the MCP endpoint `/mcp` tells what is known
about one repository that the viewer of the token can see (REQ-0099,
why:DEC-0083). It is read-only. Its arguments follow the
[input schema](explain-repository.input.schema.json) and its structured content
the [result schema](explain-repository.schema.json); the server publishes both
as the tool's `inputSchema` and `outputSchema`.

`repository` is `host/owner/name`, or `owner/name` when one visible repository
has that name, ignoring letter case. Archived, deleted and unverified
repositories are not covered.

`state`, `reason` and `since` are the condition of the monitoring mode in
`ledger:CON-0024`. `unmet_rule_sets` lists each required Rule Set with the
outcome `no_evidence`, `missing`, `outdated` or `failing` of `ledger:CON-0037`.
`latest_ci_run` is the latest check of the overview; its `url` is the
`ci_run_url` of the attestation (`ledger:CON-0003`) and `null` when none was
stored, and `failed_rules` is `null` when the ledger does not name them.
`waivers` are those in force and `announced_stages` those the repository is not
ready for.

An error is a result with `isError` and a JSON text with `error`:

| `error` | Meaning |
| --- | --- |
| `repository_not_found` | No visible repository has the name. A repository the viewer cannot see and one that does not exist are answered alike. |
| `ambiguous_repository` | `owner/name` names several visible repositories, listed in `candidates`. |
| `ledger_unavailable` | A read of the ledger failed; no details of it are passed on. |
| `invalid_arguments` | The arguments do not follow the input schema. |
