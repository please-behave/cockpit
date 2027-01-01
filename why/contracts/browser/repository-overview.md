# Repository Overview

`GET /v1/repositories/overview` returns HTTP 200 with the
[repository overview](repository-overview.schema.json) from `ledger:CON-0024`.
The Cockpit validates the response and preserves the fields, values and order.
The ledger supplies the oldest covering sync completion, repository states
(the [state table](https://github.com/please-behave/ledger/blob/main/why/contracts/read/repository-overview.md#heartbeat-and-status)),
observed heads and latest reported checks. Every entry carries `archived` and
the `monitoring` mode with its metadata and `viewer_administers`, whether the
signed-in viewer administers the repository (REQ-0044). Every entry that is not
archived, deleted or unverified carries `conditions`, the state the ledger
determines for the repository under each monitoring mode with its reason and
since when it holds (why:DEC-0083,
[conditions](https://github.com/please-behave/ledger/blob/main/why/contracts/read/repository-overview.md#conditions));
the Cockpit derives no state itself (REQ-0065). A ledger response with such an
entry without `conditions` comes from a ledger older than the Cockpit requires
and returns HTTP 503 with `{"code":"ledger_unavailable"}`, like a response that
fails validation. An entry may carry
`viewer_permission`, the highest level the stored access lists for the viewer
(`pull`, `triage`, `push`, `maintain` or `admin`), `null` when no current stored
access lists them and for a repository marked gone (ledger:CON-0024); the
Cockpit preserves it and computes nothing from it except the scope of
REQ-0062. An entry may carry
`viewer_administers_owner`, whether the viewer administers the owner of its
repository; the Cockpit links the organization policies page for it under
REQ-0046 and derives the default scope of REQ-0062 from it. An entry may carry
`ownership_file`, the repository-relative path of its CODEOWNERS file on the default
branch (`.github/CODEOWNERS`, `CODEOWNERS` or `docs/CODEOWNERS`), `null` when
there is none or none has been reported yet; the repository page links it
under REQ-0033 and DEC-0011 and nothing else is derived from it. An entry may carry
`policy`, the ledger's summary against the governance policies bound to its
owner: `null` when no Rule Set is in force, otherwise the worst `outcome` and
the `reasons` (Rule Set and outcome) of each required set that is not met; a
waived set also carries its `reason` and `expires` date and is no finding.
`policy` may carry `unmet_since`, the time since which its failing, missing
and outdated sets are unmet, or `null` when the ledger does not know it. An
entry may also carry `policy_next`, the next change of that summary with its
`date`, `outcome` and `reasons`, also when `policy` is `null`; the repository
page hints at it under REQ-0042. The Cockpit preserves both unchanged and does
not compute them (why:DEC-0066). An entry may carry `since`, the time since which its status holds, or `null` when
the ledger's history has no interval for it; the Cockpit shows it as given. The
optional `include_archived` query
parameter is forwarded unchanged: archived repositories appear only when it is
`true`, and the ledger rejects a malformed value. The optional
`include_deleted` and `include_unverified` parameters are forwarded in the same
way. With the first the ledger adds the deleted repositories the viewer may see,
each with `deleted_at`, the time since which the collector no longer finds it,
and with `repository_id` only when its name leads to another repository now, so
that two entries can have the same `repository`. With the second it adds the
repositories that reports name and no collector has found, each with
`unverified: true`. The other fields of both describe no current state. A ledger
before release 4.0.0 rejects both parameters, so the Cockpit sends them only for
a viewer who asks for these repositories (REQ-0093) and for the page of a
repository that the overview does not hold without them (REQ-0094). The optional
`policy_source`, `policy_path`, `policy_ref`, `assignment` and `outcome`
parameters of the
[policy assignment filter](https://github.com/please-behave/ledger/blob/main/why/contracts/read/repository-overview.md#policy-assignment-filter)
are forwarded unchanged as well: the ledger then returns only the
repositories in the scope of that assignment of CON-0021, narrowed to one
outcome when `outcome` is given, among them `waived`. The optional
`class_source`, `class_path`, `class_ref` and `class_id` parameters of the
[class filter](https://github.com/please-behave/ledger/blob/main/why/contracts/read/repository-overview.md#class-and-property-filters)
are forwarded unchanged: the ledger then returns only the repositories that
the class of that policy selects today, the members that the policy summary of
CON-0021 counts, never archived ones. The optional `property` and `value`
parameters of the same section name a custom property value of the code host
and are forwarded unchanged as well: the ledger then returns only the
repositories whose property has that value today, archived ones only with
`include_archived=true`. The filters combine with AND.

A ledger that supports them adds these fields, and the Cockpit shows a page of
an older ledger without what rests on them. `latest_check.failed_rules` and the
`members` of a failing reason of `policy` name at most ten rules that did not
pass, with the `total`; a `total` of zero members means that the version in use
is not registered. `properties_coverage` states whether the custom properties
of the repository are known. With `policy_changes=true` every entry carries
`policy_changes`, all later changes of its requirements by date, and with
`verdict=true` every `head` carries the `verdict` of its commit. Both cost the
ledger more than the read itself, so a page asks for them apart from its first
view and only where it shows them. A rejected query returns HTTP
400 with `{"code":"invalid_query"}`. An empty inventory without attestations
returns an empty `repositories` array.

The [session, headers and errors](session.md#session-headers-and-errors) apply.
