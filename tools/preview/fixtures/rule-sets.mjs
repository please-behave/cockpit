import {
  archivedLocalRuleIds,
  code,
  compare,
  expectedError,
  json,
  limitFrom,
  markup,
  matchesIdentity,
  ruleSource,
  now,
} from './base.mjs'
import {
  details,
  history,
  latest,
  unverifiedLocalRunId,
  unverifiedRunId,
} from './attestations.mjs'
import { identity, rules, scan } from './rules.mjs'

export const baselineSet = {
  source: ruleSource,
  path: 'sets/baseline',
  id: 'baseline',
  version: '1.0',
  name: 'Repository baseline',
}

const originalBaseline = {
  ...baselineSet,
  version: '0.9',
  name: 'Original repository baseline',
}

export const markupSet = {
  source: ruleSource,
  path: 'sets/markup',
  id: 'markup',
  version: '1.0',
  name: `Publisher baseline ${markup}`,
}

export const securitySet = {
  source: ruleSource,
  path: 'sets/security',
  id: 'security',
  version: '2.0',
  name: 'Security and release readiness for shared repositories with additional compliance requirements',
}

const licensingSet = {
  source: ruleSource,
  path: 'sets/licensing',
  id: 'licensing',
  version: '1.0',
  name: 'Licensing',
}

export const completedRuleSets = [
  {
    repository: latest.find((summary) => summary.repository.includes(markup))
      .repository,
    sets: [markupSet],
  },
  {
    repository: 'github.com/acme/return-navigation',
    sets: [baselineSet, securitySet, licensingSet],
  },
  {
    repository: 'github.com/acme/pending',
    sets: [originalBaseline],
  },
]

const sets = [
  { registration: markupSet, members: ['markup'] },
  {
    registration: baselineSet,
    members: [
      'license-file',
      'design-review',
      'rule-with-a-very-long-identifier-that-needs-to-wrap-on-narrow-screens',
    ],
    description: 'Common repository checks and reviews.',
  },
  { registration: securitySet, members: ['license-file', 'no-secrets'] },
  { registration: licensingSet, members: ['license-file'] },
  {
    registration: {
      source: ruleSource,
      path: 'sets/unbound',
      id: 'unbound',
      version: '1.0',
      name: 'Unbound set',
    },
    members: [],
  },
  {
    registration: {
      source: ruleSource,
      path: 'sets/retired',
      id: 'retired',
      version: '1.0',
      name: 'Retired set',
    },
    members: ['retired-check'],
    description: 'Replaced by the repository baseline.',
    archived: true,
  },
]

export const setScan = {
  through: Date.UTC(2026, 10, 25) * 1000,
  registrations: sets.length + 1,
}

export const nonPassingRule = rules
  .find(([first]) => first.id === 'design-review')
  .at(-1)

const unverifiedMember = (id, status, verification) => {
  const { source, path, version } = rules
    .find(([first]) => first.id === id)
    .at(-1)
  return { source, path, id, version, status, verification }
}

/** Passing members that the ledger reports as unverified, one for each reason. */
export const unverifiedMembers = [
  unverifiedMember('license-file', 'PASS', 'unregistered'),
  unverifiedMember('no-secrets', 'PASS', 'mismatch'),
]

const removedFromBaseline = rules
  .find(([first]) => first.id === 'indentation-style')
  .at(-1)

const failedBaseline = {
  repository: 'github.com/acme/failed-baseline',
  version: originalBaseline.version,
  registered: true,
  complete: false,
  non_passing_members: [
    {
      source: nonPassingRule.source,
      path: nonPassingRule.path,
      id: nonPassingRule.id,
      version: nonPassingRule.version,
      status: 'WARN',
    },
  ],
}

/** A repository whose evidence has only unverified passing members missing. */
export const unverifiedRepository = 'github.com/acme/unverified-baseline'

const unverifiedBaseline = {
  repository: unverifiedRepository,
  version: originalBaseline.version,
  registered: true,
  complete: false,
  non_passing_members: unverifiedMembers,
}

const unregisteredBaseline = {
  repository: 'github.com/acme/legacy-baseline',
  version: '0.8',
  registered: false,
  complete: false,
  non_passing_members: [],
}

function setVersion(registration, memberRules, description, knowledge) {
  return {
    ...registration,
    ...(description ? { description } : {}),
    ...(knowledge ? { knowledge } : {}),
    digest: `v1:sha256:${'d'.repeat(64)}`,
    commit: 'e'.repeat(40),
    registered_at: '2026-11-24T12:00:00Z',
    members: memberRules.map((rule) => {
      const { source, path, id, version, digest } = rule
      return {
        source,
        path,
        id,
        version,
        digest,
        enabled:
          rule.enabled ?? !id.startsWith('rule-with-a-very-long-identifier'),
        execution_points: rule.execution_points ?? ['pre-commit', 'check'],
        ...(id === nonPassingRule.id && { file_change_triggers: true }),
      }
    }),
  }
}

export const setHistories = sets.map(
  ({ registration, members, description }) => {
    const memberRules = members.map((id) =>
      rules.find(([first]) => first.id === id).at(-1),
    )
    if (registration.id === 'baseline') {
      return [
        setVersion(
          originalBaseline,
          // Disabled and at pre-commit only, which the newer version changes.
          [
            {
              ...nonPassingRule,
              enabled: false,
              execution_points: ['pre-commit'],
            },
            removedFromBaseline,
          ],
          'Early baseline for shared reviews.',
          {
            purpose: 'Establish the first review checks.',
            future: { ignored: true },
          },
        ),
        setVersion(registration, memberRules, description, {
          purpose: 'Establish a common standard for repository maintenance.',
          audience: 'Repositories maintained by more than one team.',
          commonality: 'These rules protect shared maintenance work.',
          rules: [
            {
              rule: 'license-file',
              role: 'Keep the license visible at the repository root.',
            },
            {
              rule: 'design-review',
              role: 'Record the reason for design decisions.',
            },
          ],
          admission: [
            'Applies across languages and build systems.',
            'Reports an actionable result.',
          ],
          execution_points:
            'Run in CI so each repository reports its current state.',
          references: [
            `https://example.test/standards/${'long-reference-'.repeat(12)}`,
          ],
        }),
      ]
    }
    if (registration.id === 'markup') {
      return [
        setVersion(
          registration,
          memberRules,
          `Registered description ${markup}`,
          {
            purpose: `Registered purpose ${markup}`,
            rules: [{ rule: 'markup', role: `Registered role ${markup}` }],
          },
        ),
      ]
    }
    return [setVersion(registration, memberRules, description)]
  },
)

export const missingSet = {
  ...identity('sets/missing', 'unregistered-set'),
  version: '1.0',
}

export const missingRule = identity('checks/missing', 'missing')

const fixtureBindings = [baselineSet, securitySet, markupSet, missingSet].map(
  ({ source, path, id, version }) => {
    const registration = setHistories
      .flat()
      .find(
        (set) =>
          set.source === source &&
          set.path === path &&
          set.id === id &&
          set.version === version,
      )
    return {
      source,
      path,
      id,
      version,
      execution_points: ['deploy'],
      ...(registration?.description
        ? { description: registration.description }
        : {}),
    }
  },
)

details.get(history[0].id).rule_sets = fixtureBindings

details.get(history[1].id).rule_sets = []

details.get(history[6].id).rule_sets = fixtureBindings.filter(
  (binding) => binding.id === securitySet.id,
)

for (const id of [unverifiedRunId, unverifiedLocalRunId]) {
  details.get(id).rule_sets = fixtureBindings.filter(
    (binding) => binding.id === securitySet.id,
  )
}
// Its review has file-change triggers and no result in this run.
details
  .get(unverifiedRunId)
  .rule_sets.push(
    fixtureBindings.find((binding) => binding.id === baselineSet.id),
  )

const ruleVersionKey = ({ source, path, id, version }) =>
  JSON.stringify([source, path, id, version])

const memberships = new Map()

for (const {
  source,
  path,
  id,
  version,
  name,
  members,
} of setHistories.flat()) {
  for (const member of members) {
    const key = ruleVersionKey(member)
    memberships.set(key, [
      ...(memberships.get(key) ?? []),
      { source, path, id, version, name: name || id },
    ])
  }
}

for (const version of rules.flat()) {
  version.rule_sets = memberships.get(ruleVersionKey(version)) ?? []
}

const displayName = (summary) => (summary.name ?? summary.id).toLowerCase()

export const setSummaries = sets
  .map(({ registration, members, description, archived = false }) => ({
    ...registration,
    member_count: members.length,
    archived,
    scan: setScan,
    ...(description ? { description } : {}),
  }))
  .sort((a, b) => compare(displayName(a), displayName(b)))

const setIdentityKey = ({ source, path, id }) =>
  JSON.stringify([source, path, id])

const archivedSets = new Set(
  sets
    .filter(({ archived }) => archived)
    .map(({ registration }) => setIdentityKey(registration)),
)

const sameRule = (left, right) =>
  left.source === right.source &&
  left.path === right.path &&
  left.id === right.id

// A rule is archived once it was in some Rule Set version but its newest version is in no live one.
function ruleArchived(latestVersion) {
  if (archivedLocalRuleIds.has(latestVersion.id)) {
    return true
  }
  const registrations = setHistories.flat()
  const memberOf = (set) =>
    set.members.filter((m) => sameRule(m, latestVersion))
  return (
    registrations.some((set) => memberOf(set).length > 0) &&
    !registrations.some(
      (set) =>
        !archivedSets.has(setIdentityKey(set)) &&
        memberOf(set).some((m) => m.version === latestVersion.version),
    )
  )
}

function ruleSummary(version, latestVersion, archived) {
  const { source, path, id, kind, name, description, owner } = version
  return {
    source,
    path,
    id,
    version: version.version,
    kind,
    scan,
    archived,
    rule_sets:
      version === latestVersion
        ? sets
            .filter((set) => source === ruleSource && set.members.includes(id))
            .map((set) => set.registration)
            .sort((a, b) => compare(a.path, b.path))
        : [],
    ...(version === latestVersion
      ? {}
      : { latest_version: latestVersion.version }),
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    ...(owner === undefined ? {} : { owner }),
  }
}

// Without a term a rule is summarized by its latestVersion version; with one, by the latestVersion version that contains it.
export function ruleSummaries(term) {
  return rules
    .flatMap((versions) => {
      const latestVersion = versions.at(-1)
      const found =
        term === null
          ? latestVersion
          : versions.findLast((version) =>
              [version.name, version.id, version.description].some((field) =>
                field?.toLowerCase().includes(term),
              ),
            )
      return found
        ? [ruleSummary(found, latestVersion, ruleArchived(latestVersion))]
        : []
    })
    .sort(
      (a, b) =>
        compare(displayName(a), displayName(b)) ||
        compare(a.source, b.source) ||
        compare(a.path, b.path) ||
        compare(a.id, b.id),
    )
}

export const volumeRuleScan = {
  ...scan,
  registrations: scan.registrations + 1000,
}

const volumeRules = Array.from({ length: 1000 }, (_, index) => {
  const id = `volume-check-${String(index + 1).padStart(4, '0')}`
  return {
    ...identity(`checks/${id}`, id),
    name: id,
    version: '1.0',
    kind: 'check',
    archived: false,
    rule_sets: [],
    description: 'Check the repository configuration.',
    scan: volumeRuleScan,
  }
})

export function volumeRuleSummaries(term) {
  return [
    ...ruleSummaries(term).map((summary) => ({
      ...summary,
      scan: volumeRuleScan,
    })),
    ...volumeRules.filter(
      (summary) =>
        term === null ||
        [summary.name, summary.description].some((field) =>
          field.toLowerCase().includes(term),
        ),
    ),
  ].sort(
    (a, b) =>
      compare(displayName(a), displayName(b)) ||
      compare(a.source, b.source) ||
      compare(a.path, b.path) ||
      compare(a.id, b.id),
  )
}

function archivedFilter(params) {
  const value = params.get('include_archived')
  if (value === null || value === 'false') {
    return false
  }
  return value === 'true' ? true : undefined
}

export function registryRead(params, summaries, bound, searchable) {
  const includeArchived = archivedFilter(params)
  const term = params.get('q')
  if (
    includeArchived === undefined ||
    (term !== null && (!searchable || term.length === 0 || term.length > 256))
  ) {
    return code(400, 'invalid_query')
  }
  return registryList(
    params,
    summaries(term?.toLowerCase() ?? null).filter(
      (summary) => includeArchived || !summary.archived,
    ),
    bound,
  )
}

function registryList(params, summaries, listScan) {
  const limit = limitFrom(params)
  if (limit === undefined) {
    return code(400, 'invalid_query')
  }
  const before = params.get('before')
  let start = 0
  if (before !== null) {
    try {
      const cursor = JSON.parse(before)
      const { source, path, id, version, scan: bound } = cursor
      if (
        Object.keys(cursor).length !== 5 ||
        !bound ||
        Object.keys(bound).length !== 2 ||
        bound.through !== listScan.through ||
        bound.registrations !== listScan.registrations
      ) {
        return code(400, 'invalid_query')
      }
      const index = summaries.findIndex(
        (item) =>
          item.source === source &&
          item.path === path &&
          item.id === id &&
          item.version === version,
      )
      if (index === -1) {
        return code(400, 'invalid_query')
      }
      start = index + 1
    } catch {
      return code(400, 'invalid_query')
    }
  }
  return json(200, summaries.slice(start, start + limit))
}

/** Many repositories that still use the archived Rule Set, which no list ranks, all but the last two passing it in full. */
const retiredBindings = Array.from({ length: 32 }, (_, index) => {
  const complete = index < 30
  const { source, path, id, version } = rules
    .find(([first]) => first.id === 'retired-check')
    .at(-1)
  return {
    repository: `github.com/acme/service-${String(index + 1).padStart(2, '0')}`,
    version: '1.0',
    registered: true,
    // The ledger keeps no check of the version for one repository.
    first_seen_at:
      index === 2
        ? null
        : new Date(now - (12 + index * 17) * 86_400_000).toISOString(),
    complete,
    non_passing_members: complete
      ? []
      : [{ source, path, id, version, status: 'FAIL' }],
  }
})

export function setCompliance(params, adoptionPreview) {
  const [source, path, id] = ['source', 'path', 'id'].map((name) =>
    params.get(name),
  )
  if (params.size !== 3 || !source || !path || !id) {
    return code(400, 'invalid_query')
  }
  const bindings = completedRuleSets.flatMap(
    ({ repository, sets: repositorySets }) =>
      repositorySets
        .filter(
          (set) => set.source === source && set.path === path && set.id === id,
        )
        .map(({ version }) => ({
          repository,
          version,
          registered: true,
          complete: true,
          non_passing_members: [],
        })),
  )
  if (
    source === baselineSet.source &&
    path === baselineSet.path &&
    id === baselineSet.id
  ) {
    bindings.push(failedBaseline, unverifiedBaseline, unregisteredBaseline)
    if (adoptionPreview) {
      // The same repository applies two versions, only one of which it meets.
      bindings.push({
        ...failedBaseline,
        repository: 'github.com/acme/return-navigation',
      })
    }
  }
  if (matchesIdentity(identity('sets/retired', 'retired'), source, path, id)) {
    bindings.push(...retiredBindings)
  }
  return json(
    200,
    bindings.sort((a, b) => compare(a.repository, b.repository)),
  )
}

export function ruleDetail(params) {
  const [source, path, id] = ['source', 'path', 'id'].map((name) =>
    params.get(name),
  )
  if (source === null || path === null || id === null) {
    return code(400, 'invalid_rule_identity')
  }
  const versions = rules.find(
    (candidate) =>
      candidate[0].source === source &&
      candidate[0].path === path &&
      candidate[0].id === id,
  )
  if (matchesIdentity(missingRule, source, path, id)) {
    return expectedError(404, 'rule_not_found', 'Missing rule')
  }
  return versions ? json(200, versions) : code(404, 'rule_not_found')
}
