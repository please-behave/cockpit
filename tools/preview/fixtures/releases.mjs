import {
  baselineSet,
  completedRuleSets,
  markupSet,
  nonPassingRule,
  securitySet,
  unverifiedMembers,
  unverifiedRepository,
} from './rule-sets.mjs'
import {
  code,
  compare,
  json,
  limitFrom,
  longName,
  longOwner,
  markup,
  matchesParameter,
  matchesSearch,
  runsUpTo,
  sha,
  validFilterValues,
} from './base.mjs'
import {
  crowdedCommitId,
  crowdedReleaseRepository,
  evidenceRun,
} from './attestations.mjs'

export const releaseRepository = 'github.com/acme/return-navigation'

const longHistoryRepository = 'github.com/acme/long-history'

const longHistorySize = 12

export const releaseFacts = [
  release(releaseRepository, '2.0', 1, 'PASS', {
    ruleSets: [baselineSet, securitySet],
  }),
  release(releaseRepository, '1.11', 8, 'ERROR'),
  release(releaseRepository, '1.9', 10, 'PASS'),
  release(releaseRepository, '1.8', 12, null),
  release(
    releaseRepository,
    '1.7.0-release-candidate-2026.09.14-build.4711+retention-audit-hotfix',
    14,
    null,
  ),
  release('github.com/acme/missing-evidence', '1.0', 2, null),
  release('github.com/acme/failing-evidence', '1.0', 3, 'FAIL'),
  release('github.com/acme/evidence-error', '1.0', 4, 'ERROR'),
  release(`github.com/${longOwner}/${longName}`, '1.0', 6, 'FAIL', {
    ruleSets: [securitySet],
  }),
  release(
    completedRuleSets[0].repository,
    `release-${markup}-${'v'.repeat(190)}`,
    5,
    'PASS',
    { ruleSets: [markupSet], authMethod: 'api_key' },
  ),
  release('github.com/acme/gadget', '1.0', 7, 'PASS', {
    ruleSets: [baselineSet],
  }),
  // Nothing was required of it on its day, and its commit has a CI run.
  release('github.com/acme/unrequired', '1.0', 13, 'PASS'),
  // Its CI run is older than the newest runs of its commit that the commit read returns.
  release(crowdedReleaseRepository, '1.0', 11, 'FAIL', {
    commit: crowdedCommitId,
  }),
  // A passing run whose passing members the ledger cannot verify.
  release(unverifiedRepository, '1.0', 9, 'PASS'),
  ...Array.from({ length: longHistorySize }, (_, index) =>
    release(longHistoryRepository, `3.${index}`, 130 + index, 'PASS'),
  ),
  ...Array.from({ length: 103 }, (_, index) =>
    release(
      `github.com/acme/project-${String(index + 1).padStart(3, '0')}`,
      '1.0',
      20 + index,
      'PASS',
    ),
  ),
].sort(
  (a, b) =>
    compare(b.received_at, a.received_at) ||
    compare(b.repository, a.repository) ||
    compare(b.version, a.version),
)

/** The CI run that evidences each release with evidence, fixed once so every read names the same run. */
const evidenceRunIds = new Map(
  releaseFacts
    .filter((fact) => fact.evidence !== null)
    .map((fact) => [fact, evidenceRun(fact)]),
)

/**
 * The Rule Sets required of a repository on the day of its release, for the release page: gadget met
 * every requirement, missing-evidence had two, one of them waived, and no CI run, and nothing was
 * required of unrequired.
 */
export const releaseDayRequirements = new Map(
  [
    ['github.com/acme/gadget', [baselineSet]],
    [
      'github.com/acme/missing-evidence',
      [
        baselineSet,
        {
          ...securitySet,
          waiver: {
            reason: 'The scanner is replaced next month',
            expires: '2099-01-31',
          },
        },
      ],
    ],
    ['github.com/acme/unrequired', []],
  ].map(([repository, sets]) => [
    repository,
    {
      date: releaseFacts
        .find((fact) => fact.repository === repository)
        .received_at.slice(0, 10),
      sets,
    },
  ]),
)

export const latestReleases = [
  ...new Set(releaseFacts.map((fact) => fact.repository)),
].map((repository) =>
  releaseFacts.find((fact) => fact.repository === repository),
)

// The age becomes a two-digit hex commit suffix, so minutesAgo must stay at or below 255.
function release(
  repository,
  version,
  minutesAgo,
  overall,
  {
    ruleSets = [],
    authMethod = 'github_oidc',
    commit = sha('c').slice(0, -2) + minutesAgo.toString(16).padStart(2, '0'),
  } = {},
) {
  return {
    repository,
    version,
    commit,
    sender: 'ci@example.com',
    auth_method: authMethod,
    received_at: new Date(runsUpTo - minutesAgo * 60_000).toISOString(),
    evidence:
      overall === null ? null : { overall, completed_rule_sets: ruleSets },
  }
}

const notKnowable = {
  state: 'not_knowable',
  required: null,
  met: null,
  waived: null,
}

// The policy of the release days, as the point in time fixtures of those days name it.
const releasePolicy = {
  source: 'github.com/acme/governance',
  path: 'policies/release checks',
  ref: 'refs/heads/governance/main',
  registration: '2',
  version: null,
  commit: sha('a'),
  registered_at: '2026-10-05T10:00:00Z',
}
/** The state before it, which still declares a version. */
const formerReleasePolicy = {
  ...releasePolicy,
  registration: '1',
  version: '1.2',
  commit: sha('d'),
  registered_at: '2026-10-02T12:00:00Z',
}

/** A required Rule Set of a release verdict; `bound` is what the CI run bound of it, or null. */
const requiredSet = (
  { source, path, id },
  minimum,
  {
    bound = null,
    met = false,
    waiver = null,
    policy = releasePolicy,
    members,
  } = {},
) => ({
  set: { source, path, id },
  minimum_version: minimum,
  policy,
  waiver,
  met,
  bound,
  ...(members && { non_passing_members: members }),
})

const passedInFull = (version) => ({ version, complete: true })
const failingMember = (status) => {
  const { source, path, id, version } = nonPassingRule
  return { source, path, id, version, status }
}

const setOf = ({ source, path, id }) => ({ source, path, id })

const notPassedInFull = (version) => ({ version, complete: false })
const documentationSet = {
  ...baselineSet,
  path: 'sets/documentation',
  id: 'documentation',
}
const releaseSet = { ...baselineSet, path: 'sets/release', id: 'release' }
const markupRequired = { ...markupSet, path: `sets/${markup}`, id: markup }

/** The verdict over the required Rule Sets, as the ledger counts them. */
function stated(sets) {
  const met = sets.filter((entry) => entry.met).length
  const waived = sets.filter((entry) => !entry.met && entry.waiver).length
  const state = met + waived === sets.length ? 'full' : 'not_full'
  return { state, required: sets.length, met, waived, sets }
}

/**
 * The verdicts the ledger states for the releases whose day the point in time fixtures record, with
 * the required Rule Sets behind their counts; every other release lacks a CI run or a recorded state on
 * its day and is not knowable. 2.0 shows every outcome the page names.
 */
const knownVerdicts = new Map(
  [
    [
      releaseRepository,
      '2.0',
      [
        requiredSet(baselineSet, '2.0', {
          bound: passedInFull('1.0'),
          waiver: {
            reason:
              'The move to the new baseline waits for the next build image.',
            expires: '2026-12-31',
          },
        }),
        requiredSet(securitySet, '1.5', {
          bound: passedInFull('2.0'),
          met: true,
        }),
        requiredSet(releaseSet, '2.0', { bound: passedInFull('1.0') }),
        requiredSet(markupRequired, '1.0'),
        requiredSet(documentationSet, '1.0', {
          bound: notPassedInFull('1.0'),
          members: [failingMember('FAIL'), ...unverifiedMembers],
        }),
      ],
    ],
    [
      releaseRepository,
      '1.11',
      [
        requiredSet(baselineSet, '2.0', { bound: notPassedInFull('2.0') }),
        requiredSet(securitySet, '1.5', { bound: notPassedInFull('2.0') }),
        requiredSet(releaseSet, '2.0'),
        requiredSet(markupRequired, '1.0'),
        requiredSet(documentationSet, '1.0'),
      ],
    ],
    [
      releaseRepository,
      '1.9',
      [
        requiredSet(baselineSet, '2.0', {
          bound: passedInFull('2.0'),
          met: true,
        }),
        requiredSet(securitySet, '1.5', { bound: passedInFull('1.0') }),
        requiredSet(releaseSet, '2.0'),
        requiredSet(markupRequired, '1.0'),
        requiredSet(documentationSet, '1.0'),
      ],
    ],
    [
      'github.com/acme/gadget',
      '1.0',
      [
        requiredSet(baselineSet, '1.0', {
          bound: passedInFull('1.0'),
          met: true,
          policy: formerReleasePolicy,
        }),
      ],
    ],
    ['github.com/acme/unrequired', '1.0', []],
  ].map(([repository, version, sets]) => [
    `${repository} ${version}`,
    stated(sets),
  ]),
)

/** The verdict of a release detail, with the required Rule Sets. */
const detailVerdictOf = (fact) =>
  knownVerdicts.get(`${fact.repository} ${fact.version}`) ?? {
    ...notKnowable,
    sets: null,
  }

/** The verdict as the release lists state it, with the counts only. */
export const verdictOf = (fact) => {
  const { sets: _, ...counts } = detailVerdictOf(fact)
  return counts
}

/** A release as the release lists return it, with its verdict when the read asked for it. */
const listed = (fact, withVerdict) =>
  withVerdict ? { ...fact, verdict: verdictOf(fact) } : fact

export function releaseDetail(params) {
  const repository = params.get('repository')
  const version = params.get('version')
  if (params.size !== 2 || !repository || !version) {
    return code(400, 'invalid_query')
  }
  const fact = releaseFacts.find(
    (candidate) =>
      candidate.repository === repository && candidate.version === version,
  )
  if (!fact) {
    return code(404, 'release_not_found')
  }
  if (fact.evidence === null) {
    return json(200, { ...fact, verdict: detailVerdictOf(fact) })
  }
  const { overall, completed_rule_sets } = fact.evidence
  const complete = completed_rule_sets.map((set) => ({
    ...set,
    registered: true,
    complete: true,
    non_passing_members: [],
  }))
  const incomplete = incompleteRuleSets(repository, overall)
  return json(200, {
    ...fact,
    evidence: {
      id: evidenceRunIds.get(fact),
      overall,
      received_at: fact.received_at,
      sender: fact.sender,
      auth_method: fact.auth_method,
      rule_sets: [...complete, ...incomplete],
    },
    verdict: detailVerdictOf(fact),
  })
}

function incompleteRuleSets(repository, overall) {
  if (repository === unverifiedRepository) {
    return [incompleteSet(unverifiedMembers)]
  }
  if (overall === 'PASS') {
    return []
  }
  const { source, path, id, version } = nonPassingRule
  return [incompleteSet([{ source, path, id, version, status: overall }])]
}

const incompleteSet = (members) => ({
  ...baselineSet,
  registered: true,
  complete: false,
  non_passing_members: members,
})

function matchesRelease(fact, params) {
  return (
    matchesParameter(
      params,
      'repository',
      (value) => fact.repository === value,
    ) &&
    matchesParameter(params, 'sender', (value) => fact.sender === value) &&
    matchesParameter(
      params,
      'evidence',
      (value) => (fact.evidence?.overall ?? 'none') === value,
    ) &&
    matchesSearch(params, [fact.repository, fact.version, fact.sender])
  )
}

export function releasePage(
  params,
  latestOnly,
  facts = releaseFacts,
  latestFacts = latestReleases,
) {
  const limit = limitFrom(params)
  const repositories = params.getAll('repository')
  const single = latestOnly
    ? ['limit', 'before', 'verdict']
    : ['limit', 'before', 'repository', 'verdict']
  const repeatable = ['repository', 'sender', 'evidence', 'q']
  if (
    limit === undefined ||
    (!latestOnly && repositories.length !== 1) ||
    [...params.keys()].some(
      (key) =>
        !(single.includes(key) || repeatable.includes(key)) ||
        (single.includes(key) && params.getAll(key).length !== 1),
    ) ||
    (params.has('verdict') && params.get('verdict') !== 'true') ||
    !repeatable.every((key) => validFilterValues(params, key))
  ) {
    return code(400, 'invalid_query')
  }
  const repositoryFacts = facts.filter((fact) =>
    matchesParameter(
      params,
      'repository',
      (value) => fact.repository === value,
    ),
  )
  const page = (latestOnly ? latestFacts : repositoryFacts).filter((fact) =>
    matchesRelease(fact, params),
  )
  const withVerdict = params.has('verdict')
  const before = params.get('before')
  if (before === null) {
    return json(
      200,
      page.slice(0, limit).map((fact) => listed(fact, withVerdict)),
    )
  }
  try {
    const cursor = JSON.parse(before)
    const index = repositoryFacts.findIndex(
      (fact) =>
        fact.repository === cursor.repository &&
        fact.version === cursor.version,
    )
    if (index === -1 || Object.keys(cursor).length !== 2) {
      return code(400, 'invalid_query')
    }
    const older = new Set(repositoryFacts.slice(index + 1))
    return json(
      200,
      page
        .filter((fact) => older.has(fact))
        .slice(0, limit)
        .map((fact) => listed(fact, withVerdict)),
    )
  } catch {
    return code(400, 'invalid_query')
  }
}

export const deployOwner = 'github.com/acme/infrastructure'

const latestReleaseOf = (repository) =>
  latestReleases.find((fact) => fact.repository === repository)

export const deploymentFixtures = [
  { name: 'production', fact: latestReleaseOf(releaseRepository) },
  {
    name: 'production',
    fact: latestReleaseOf('github.com/acme/missing-evidence'),
  },
  {
    name: 'production',
    fact: latestReleaseOf('github.com/acme/failing-evidence'),
  },
  {
    name: 'production',
    fact: latestReleaseOf('github.com/acme/evidence-error'),
  },
  {
    name: 'staging',
    fact: latestReleaseOf(releaseRepository),
    commitOnly: true,
  },
  {
    name: 'staging',
    fact: {
      repository: 'github.com/acme/pending',
      commit: sha('a'),
      evidence: null,
    },
    commitOnly: true,
  },
  {
    name: 'production',
    owner: 'github.com/acme/other-infrastructure',
    fact: latestReleaseOf(releaseRepository),
  },
  {
    name: 'staging',
    fact: latestReleaseOf('github.com/acme/failing-evidence'),
    unrecorded: 'v3.0',
  },
  {
    name: 'p'.repeat(64),
    owner: `github.com/${longOwner}/${longName}`,
    fact: latestReleaseOf(`github.com/${longOwner}/${longName}`),
  },
  {
    name: 'demo',
    owner: markup,
    fact: latestReleaseOf(completedRuleSets[0].repository),
  },
  {
    name: 'rollback',
    fact: releaseFacts.find(
      (fact) =>
        fact.repository === releaseRepository && fact.version === '1.11',
    ),
  },
  {
    name: 'canary',
    fact: {
      ...latestReleaseOf(releaseRepository),
      commit: '9'.repeat(40),
      evidence: null,
    },
    commitOnly: true,
  },
  {
    name: 'p'.repeat(64),
    owner: `github.com/${longOwner}/${longName}`,
    fact: latestReleaseOf(releaseRepository),
    unrecorded: `unrecorded-${markup}-${'v'.repeat(190)}`,
  },
  ...Array.from({ length: 102 }, (_, index) => ({
    name: `test-${String(index + 1).padStart(3, '0')}`,
    fact: latestReleaseOf(releaseRepository),
  })),
  ...Array.from({ length: longHistorySize }, (_, index) => ({
    name: `history-${String(index + 1).padStart(2, '0')}`,
    fact: latestReleaseOf(longHistoryRepository),
  })),
  // A commit that was never released and met everything required of it.
  {
    name: 'integration',
    fact: {
      ...latestReleaseOf(releaseRepository),
      commit: '8'.repeat(40),
    },
    commitOnly: true,
    verdict: { state: 'full', required: 2, met: 1, waived: 1 },
  },
]

const daysBefore = (days) => runsUpTo - days * 86_400_000

const releaseOf = (repository, version) =>
  releaseFacts.find(
    (fact) => fact.repository === repository && fact.version === version,
  )

/** Deployments that another one replaced since, newest first; each verdict is that of its release unless given. */
const replacedFixtures = [
  // Rolled back to 1.11 since.
  {
    name: 'rollback',
    fact: releaseOf(releaseRepository, '2.0'),
    received: daysBefore(1),
  },
  {
    name: 'production',
    fact: releaseOf(releaseRepository, '1.11'),
    received: daysBefore(2),
  },
  {
    name: 'staging',
    fact: {
      ...releaseOf(releaseRepository, '2.0'),
      commit: '7'.repeat(40),
    },
    commitOnly: true,
    verdict: { state: 'full', required: 2, met: 2, waived: 0 },
    received: daysBefore(9),
  },
  {
    name: 'production',
    fact: releaseOf('github.com/acme/failing-evidence', '1.0'),
    unrecorded: '0.9',
    received: daysBefore(12),
  },
  {
    name: 'production',
    fact: releaseOf(releaseRepository, '1.9'),
    received: daysBefore(20),
  },
  {
    name: 'production',
    fact: releaseOf(releaseRepository, '1.8'),
    received: daysBefore(45),
  },
]

function deploymentState(unrecorded, fact) {
  if (unrecorded) {
    return 'release_not_recorded'
  }
  return fact.evidence ? 'evidence' : 'no_evidence'
}

const deployed = (
  { name, owner = deployOwner, fact, commitOnly, unrecorded },
  id,
  received,
) => ({
  id: String(id),
  target: { owner, name },
  repository: fact.repository,
  version: commitOnly ? null : (unrecorded ?? fact.version),
  reported_commit: commitOnly ? fact.commit : null,
  commit: unrecorded ? null : fact.commit,
  sender: owner,
  auth_method: owner === markup ? 'api_key' : 'github_oidc',
  received_at: new Date(received).toISOString(),
  state: deploymentState(unrecorded, fact),
  evidence: unrecorded ? null : fact.evidence,
})

export const currentDeployments = deploymentFixtures.map((fixture, index) =>
  deployed(
    fixture,
    replacedFixtures.length + deploymentFixtures.length - index,
    runsUpTo - index * 60_000,
  ),
)

const replacedDeployments = replacedFixtures.map((fixture, index) =>
  deployed(fixture, replacedFixtures.length - index, fixture.received),
)

const givenVerdicts = new Map(
  [
    [deploymentFixtures, currentDeployments],
    [replacedFixtures, replacedDeployments],
  ].flatMap(([fixtures, entries]) =>
    fixtures.flatMap(({ verdict }, index) =>
      verdict ? [[entries[index].id, verdict]] : [],
    ),
  ),
)

/** The verdict of what a deployment runs: the one given, that of its release, or not knowable. */
function deploymentVerdict({ id, repository, commit }) {
  const released = releaseFacts.find(
    (fact) => fact.repository === repository && fact.commit === commit,
  )
  return givenVerdicts.get(id) ?? (released ? verdictOf(released) : notKnowable)
}

/** Every deployment event the ledger received, newest first, as the report of a period returns it. */
export const deploymentEvents = [
  ...currentDeployments.map((entry) => ({ ...entry, current: true })),
  ...replacedDeployments.map((entry) => ({ ...entry, current: false })),
].map(({ state: _state, evidence: _evidence, ...event }) => ({
  ...event,
  verdict: deploymentVerdict(event),
}))

export function deploymentPage(params, deployments = currentDeployments) {
  const limit = limitFrom(params)
  const repository = params.get('repository')
  const before = params.get('before')
  const allowed = ['limit', 'before', 'repository', 'verdict']
  if (
    limit === undefined ||
    repository === '' ||
    repository?.includes('\0') ||
    (params.has('verdict') && params.get('verdict') !== 'true') ||
    [...params.keys()].some(
      (key) => !allowed.includes(key) || params.getAll(key).length !== 1,
    )
  ) {
    return code(400, 'invalid_query')
  }
  const entries = deployments.filter(
    (entry) => repository === null || entry.repository === repository,
  )
  const index =
    before === null ? -1 : entries.findIndex((entry) => entry.id === before)
  if (before !== null && index === -1) {
    return code(400, 'invalid_query')
  }
  const page = entries.slice(index + 1, index + 1 + limit)
  return json(
    200,
    params.has('verdict')
      ? page.map((entry) => ({ ...entry, verdict: deploymentVerdict(entry) }))
      : page,
  )
}

/**
 * The verdict a release of exactly this commit would get today. A released commit has the rows of its
 * release, `rich` those given for it, and every other commit is judged on its CI run alone.
 */
export function commitVerdict(params, ciRunOf, rich) {
  const repository = params.get('repository')
  const commit = params.get('commit')
  if (
    params.size !== 2 ||
    !repository ||
    repository.includes('\0') ||
    !commit ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(commit)
  ) {
    return code(400, 'invalid_query')
  }
  const day = new Date(runsUpTo).toISOString().slice(0, 10)
  const released = releaseFacts.find(
    (fact) => fact.repository === repository && fact.commit === commit,
  )
  const known = released && detailVerdictOf(released)
  if (known?.sets) {
    return json(200, { day, ...known })
  }
  const run = ciRunOf(repository, commit)
  if (!run) {
    return json(200, { day, ...notKnowable, sets: null })
  }
  const next = rich(commit) ? { next: nextVerdict } : {}
  return json(200, { day, ...stated(rich(commit) ?? judgedOn(run)), ...next })
}

/** A requirement that starts and a waiver that ends on one date. */
const nextVerdict = {
  date: '2027-01-15',
  state: 'not_full',
  changes: [
    { kind: 'stage', set: setOf(baselineSet), minimum_version: '3.0' },
    { kind: 'waiver_end', set: setOf(securitySet), minimum_version: '1.5' },
  ],
}

const judgedOn = ({ overall }) => [
  requiredSet(
    baselineSet,
    '1.0',
    overall === 'PASS'
      ? { bound: passedInFull('1.0'), met: true }
      : {
          bound: notPassedInFull('1.0'),
          members: [failingMember(overall)],
        },
  ),
]

/** The Rule Sets of a commit that is not released, with every outcome the block names. */
export const unreleasedSets = () => [
  requiredSet(baselineSet, '1.0', { bound: passedInFull('1.0'), met: true }),
  requiredSet(securitySet, '1.5', {
    bound: notPassedInFull('2.0'),
    members: [failingMember('FAIL'), ...unverifiedMembers],
  }),
  requiredSet(releaseSet, '2.0', { bound: passedInFull('1.0') }),
  requiredSet(markupRequired, '1.0', {
    waiver: {
      reason:
        'The move to the new markup rules waits for the next build image.',
      expires: '2026-12-31',
    },
  }),
  requiredSet(documentationSet, '1.0'),
]
