import { now, ruleSource } from './base.mjs'

const daysAhead = (days) =>
  new Date(now + days * 86_400_000).toISOString().slice(0, 10)

const rule = (id, status, version = '1.0') => ({
  source: ruleSource,
  path: `checks/${id}`,
  id,
  version,
  status,
})

const named = (entries, total = entries.length) => ({ total, entries })

const licence = rule('license-file', 'FAIL', '2.0')
const manyFailures = named(
  [
    // A result without rule metadata carries its reported ID alone.
    {
      ...rule('unrecorded-rule', 'ERROR'),
      source: '',
      path: '',
      version: '',
    },
    licence,
    ...Array.from({ length: 8 }, (_, index) =>
      rule(`generated-check-${index + 1}`, 'FAIL'),
    ),
  ],
  14,
)

/** The rules that keep a Rule Set of a repository from passing in full; none when its version is not registered. */
const members = {
  'github.com/acme/return-navigation release': named([
    rule('dependency-audit-with-a-long-name', 'ERROR'),
  ]),
  'github.com/acme/policy-outdated licensing': named([
    licence,
    rule('notice-file', 'WARN'),
    { ...rule('third-party-list', 'PASS'), verification: 'mismatch' },
  ]),
  'github.com/acme/policy-failing baseline': named([]),
}

const set = (id) => ({ source: ruleSource, path: `sets/${id}`, id })

/** Changes behind the next one of a repository, which `policy_next` does not name. */
const laterChanges = {
  'github.com/acme/policy-stage-soon': [
    [30, 'stage', 'security', '2.0', 'met'],
    [60, 'stage', 'documentation', '1.0', 'missing'],
  ],
  'github.com/acme/policy-stage-ready': [
    [60, 'stage', 'documentation', '1.0', 'met'],
  ],
  'github.com/acme/policy-waived': [
    [60, 'stage', 'documentation', '1.0', 'outdated'],
    [196, 'waiver_end', 'privacy', '1.0', 'failing'],
  ],
}

function policyChanges({ repository, policy, policy_next: next }) {
  if (!next) {
    return []
  }
  const outcomes = new Map(
    next.reasons
      .filter(({ outcome }) => outcome !== 'waived')
      .map((reason) => [reason.set.id, reason.outcome]),
  )
  const ending = (policy?.reasons ?? [])
    .filter(({ expires }) => expires === next.date)
    .map((reason) => reason.set.id)
  const starting = [...outcomes.keys()].filter((id) => !ending.includes(id))
  if (ending.length === 0 && starting.length === 0) {
    starting.push('baseline')
  }
  const change = (date, kind, id, version, outcome) => ({
    date,
    kind,
    set: set(id),
    minimum_version: version,
    outcome,
    ready: outcome === 'met',
  })
  return [
    ...ending.map((id) =>
      change(next.date, 'waiver_end', id, '1.0', outcomes.get(id) ?? 'met'),
    ),
    ...starting.map((id) =>
      change(next.date, 'stage', id, '3.0', outcomes.get(id) ?? 'met'),
    ),
    ...(laterChanges[repository] ?? []).map(([days, ...rest]) =>
      change(daysAhead(days), ...rest),
    ),
  ]
}

const judged = (state, required, met, waived = 0) => ({
  state,
  required,
  met,
  waived,
})

function headVerdict({ policy, head }) {
  if (!head.direct_evidence) {
    return judged('not_knowable', null, null, null)
  }
  const reasons = policy?.reasons ?? []
  if (!policy) {
    return judged('full', 0, 0)
  }
  const waived = reasons.filter(({ outcome }) => outcome === 'waived').length
  const met = 2
  return judged(
    waived === reasons.length ? 'full' : 'not_full',
    met + reasons.length,
    met,
    waived,
  )
}

const unread = new Set(['github.com/acme/widget', 'github.com/acme/pending'])

/** An overview as a ledger returns it that names rules, properties, later changes and head verdicts. */
export const withDetails = (overview) => ({
  ...overview,
  repositories: overview.repositories.map((entry) => ({
    ...entry,
    properties_coverage: unread.has(entry.repository) ? 'unknown' : 'known',
    latest_check: entry.latest_check && {
      ...entry.latest_check,
      failed_rules: {
        PASS: named([]),
        ERROR: named([rule('dependency-audit', 'ERROR')]),
        FAIL: manyFailures,
      }[entry.latest_check.overall],
    },
    policy: entry.policy && {
      ...entry.policy,
      reasons: entry.policy.reasons.map((reason) =>
        reason.outcome === 'failing'
          ? {
              ...reason,
              members:
                members[`${entry.repository} ${reason.set.id}`] ??
                named([licence]),
            }
          : reason,
      ),
    },
    policy_changes: policyChanges(entry),
    head: entry.head && { ...entry.head, verdict: headVerdict(entry) },
  })),
})

/** The response without the fields that only a parameter of the read asks for. */
export const asRequested = (searchParams, response) =>
  response.status === 200
    ? {
        ...response,
        body: {
          ...response.body,
          repositories: response.body.repositories.map(
            ({ policy_changes: changes, head, ...entry }) => {
              const { verdict, ...rest } = head ?? {}
              return {
                ...entry,
                head:
                  head && verdict && searchParams.get('verdict') === 'true'
                    ? head
                    : head && rest,
                ...(changes && searchParams.get('policy_changes') === 'true'
                  ? { policy_changes: changes }
                  : {}),
              }
            },
          ),
        },
      }
    : response
