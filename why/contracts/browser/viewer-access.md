# Viewer Access

`GET /v1/viewer/access` returns HTTP 200 with the JSON object from
`ledger:CON-0028` unchanged. See the
[response schema](viewer-access.schema.json).

`time_zone` is the IANA name of the time zone in which the ledger counts every
calendar day, the same for all viewers. A ledger before 3.2.0 omits it and
counts days in UTC. `ledger_version` is the version of the ledger release that
answers, without a leading `v`; a build that is no release and an older ledger
omit it. `eligible` states whether the viewer may sign in; the
cockpit's server evaluates it at sign-in, and pages ignore it.

The [session, headers and errors](session.md#session-headers-and-errors) apply.
