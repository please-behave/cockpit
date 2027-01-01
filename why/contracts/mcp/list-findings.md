# List findings

The tool `list_findings` of the MCP endpoint `/mcp` lists the findings across
the repositories the viewer of the token can see (REQ-0098, why:DEC-0083). It
is read-only. Its arguments follow the
[input schema](list-findings.input.schema.json) and its structured content the
[result schema](list-findings.schema.json); the server publishes both as the
tool's `inputSchema` and `outputSchema`.

A repository has a finding when the condition of its monitoring mode in
`ledger:CON-0024` is `to_fix` or `not_checked`. Repositories that are in order,
exempt, archived, deleted or unverified have none. All filters combine with
AND. `organization` and `repository` ignore letter case. `rule_set` selects
repositories that do not meet that Rule Set, and `source` and `path` narrow an
`id`. `reason` is a reason of the conditions, or the outcome `missing`,
`outdated` or `failing` of an unmet requirement, which with `rule_set` is the
outcome of that Rule Set.

`repositories` holds at most 100 entries, oldest `since` first, those without
one last and equal ones by name; `total`, `to_fix` and `not_checked` count all
that match. `unmet_rule_sets` names every Rule Set the repository does not meet
today, waived ones left out, so it also holds `no_evidence`.

`rule_sets` counts, over the repositories of the same selection that are
neither ignored nor set aside, how many do not meet each Rule Set, in total and
per outcome, as the block "Most often not met" of the overview does (REQ-0019):
most repositories first, then by the ID.

A failed read is a result with `isError` and a text that says the ledger is
unavailable, without details from the ledger. Arguments that do not follow the
input schema are a result with `isError` too.
