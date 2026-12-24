import { json, now, ruleSource, sha } from './base.mjs'
import { repositoryEntry } from './repositories.mjs'
import { rules } from './rules.mjs'

const isoDaysAgo = (days) => new Date(now - days * 86_400_000).toISOString()
const daysFrom = (days) => isoDaysAgo(-days).slice(0, 10)

const memberRules = [
  'license-file',
  'no-secrets',
  'docs-review',
  'design-review',
  'indentation-style',
  ...Array.from(
    { length: 9 },
    (_, index) => `sample-${String(index + 1).padStart(2, '0')}`,
  ),
].map((id) => rules.find(([first]) => first.id === id).at(-1))

const memberOf = ({ source, path, id, version, digest }) => ({
  source,
  path,
  id,
  version,
  digest,
  enabled: true,
  execution_points: ['pre-push', 'check'],
})

const failing = (index, status = 'FAIL') => {
  const { source, path, id, version } = memberRules[index]
  return { source, path, id, version, status }
}

/** Published in this order; a policy asks for the first, and a newer one is available. */
const published = [
  ['3.16', 12, 70],
  ['3.22', 12, 31],
  ['3.24', 12, 12],
  ['3.25', 14, 3],
]

/** One repository per entry: its name, the version it uses, the outcome and, when it is not met, since how many days and by which rules. */
const cases = {
  'rule-set-behind': {
    id: 'quality',
    name: 'Baseline quality',
    repositories: [
      ['checkout', '3.25', 'met'],
      ['invoices', '3.24', 'met'],
      ['ledger-export', '3.24', 'met'],
      ['notifications', '3.22', 'failing', 6, [failing(3)]],
      ['search', '3.22', 'met'],
      ['storefront', '3.16', 'met'],
    ],
  },
  'rule-set-met': {
    id: 'delivery',
    name: 'Delivery',
    repositories: [
      ['checkout', '3.25', 'met'],
      ['invoices', '3.16', 'met'],
      ['search', '3.16', 'met'],
    ],
  },
  'rule-set-many': {
    id: 'platform',
    name: 'Platform',
    next: { date: daysFrom(21), minimum_version: '3.22' },
    repositories: [
      ['payment-gateway', '3.14', 'outdated', 41],
      ['mobile-app', undefined, 'missing', 90],
      ['data-warehouse', undefined, 'no_evidence'],
      [
        'customer-portal-with-a-name-that-is-longer-than-most-others',
        '3.22',
        'failing',
        18,
        [failing(0), failing(1, 'ERROR'), failing(4), failing(6), failing(7)],
      ],
      ['identity', '3.16', 'failing', 2, [failing(2)]],
      ['reporting', '3.14', 'outdated', 41],
      ['translations', '3.16', 'failing', null, [failing(5)]],
      ...Array.from({ length: 33 }, (_, index) => [
        `service-${String(index + 1).padStart(2, '0')}`,
        published[index % published.length][0],
        'met',
      ]),
    ],
  },
}

const setOf = ({ id }) => ({ source: ruleSource, path: `sets/${id}`, id })

/** The identity of the Rule Set of a case with the parameter that selects its repositories and policy. */
export const requiredSetQuery = (preview) =>
  new URLSearchParams({ ...setOf(cases[preview]), preview })

const versionsOf = (entry) =>
  published.map(([version, members, days], index) => ({
    ...setOf(entry),
    version,
    name: entry.name,
    description: 'What every maintained repository checks.',
    digest: `v1:sha256:${'d'.repeat(64)}`,
    commit: sha('e'),
    registered_at: isoDaysAgo(days),
    members: memberRules.slice(0, members).map(memberOf),
    ...(index === published.length - 1
      ? { knowledge: { purpose: 'One standard for the quality of a change.' } }
      : {}),
  }))

const complianceOf = ({ repositories }) =>
  repositories
    .filter(([, version]) => version !== undefined)
    .map(([name, version, outcome, days, members = []], index) => ({
      repository: `github.com/acme/${name}`,
      version,
      registered: published.some(([known]) => known === version),
      complete: outcome === 'met',
      non_passing_members: members,
      first_seen_at: isoDaysAgo((days ?? 4) + index),
    }))

const overviewOf = (entry) => ({
  heartbeat: { completed_at: isoDaysAgo(0), stale: false },
  repositories: entry.repositories.map(
    ([name, , outcome, days, members = []], index) => ({
      ...repositoryEntry(
        [
          `github.com/acme/${name}`,
          outcome === 'no_evidence' ? 'never_integrated' : 'current',
          outcome === 'no_evidence' ? undefined : 'PASS',
        ],
        5000 + index,
      ),
      policy:
        outcome === 'met'
          ? { outcome, reasons: [] }
          : {
              outcome,
              reasons: [
                {
                  set: setOf(entry),
                  outcome,
                  ...(outcome === 'failing' && {
                    members: { total: members.length, entries: members },
                  }),
                },
              ],
              unmet_since:
                days === undefined || days === null ? null : isoDaysAgo(days),
            },
    }),
  ),
})

function summaryOf(entry) {
  const outcomes = {
    no_evidence: 0,
    missing: 0,
    outdated: 0,
    failing: 0,
    waived: 0,
    met: 0,
  }
  for (const [, , outcome] of entry.repositories) {
    outcomes[outcome] += 1
  }
  const repositories = entry.repositories.length
  const ready = complianceOf(entry).filter(
    ({ version, complete }) => complete && version !== '3.16',
  ).length
  return {
    policies: [
      {
        source: 'github.com/acme/governance',
        path: 'policies/quality',
        ref: 'refs/heads/main',
        registration: '2',
        version: null,
        commit: sha('a'),
        registered_at: isoDaysAgo(60),
        classes: [{ id: 'all', type: 'all', members: repositories }],
        assignments: [
          {
            position: 0,
            set: setOf(entry),
            classes: ['all'],
            stage: { date: daysFrom(-15), minimum_version: '3.16' },
            repositories,
            outcomes,
            next: entry.next
              ? { ...entry.next, ready, not_ready: repositories - ready }
              : null,
          },
        ],
      },
    ],
  }
}

function filteredOverview(entry, outcome) {
  const overview = overviewOf(entry)
  return outcome === null
    ? overview
    : {
        ...overview,
        repositories: overview.repositories.filter(
          ({ policy }) => policy.outcome === outcome,
        ),
      }
}

/** Answers the reads of a Rule Set page whose Rule Set a policy requires in an older version than the newest. */
export function requiredSetResponse({ pathname, searchParams }) {
  const id = searchParams.get('id')
  const read = Object.values(cases).find(
    (known) =>
      known.id === id && setOf(known).path === searchParams.get('path'),
  )
  if (read && pathname === '/v1/rule-sets/detail') {
    return json(200, versionsOf(read))
  }
  if (read && pathname === '/v1/rule-sets/compliance') {
    return json(200, complianceOf(read))
  }
  const preview = searchParams.get('preview')
  const entry = Object.hasOwn(cases, preview ?? '') ? cases[preview] : undefined
  if (entry && pathname === '/v1/repositories/overview') {
    return json(200, filteredOverview(entry, searchParams.get('outcome')))
  }
  if (entry && pathname === '/v1/policy-bindings/summary') {
    return json(200, summaryOf(entry))
  }
}
