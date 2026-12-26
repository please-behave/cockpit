import { code, compare, json, now, ruleSource, sha } from './base.mjs'
import { releaseRepository } from './releases.mjs'
import { unverifiedMembers, unverifiedRepository } from './rule-sets.mjs'
import {
  daysAgo,
  daysAhead,
  policyNexts,
  policySummaries,
  requestedAside,
  unrecordedWaiverRepository,
  untrustedSetId,
} from './repositories.mjs'

const assignmentParameters = [
  'policy_source',
  'policy_path',
  'policy_ref',
  'assignment',
]

// Answers the assignment filter with as many active fixture repositories as the summary counts.
function assignmentScope(searchParams, repositories) {
  const [source, path, ref, position] = assignmentParameters.map((name) =>
    searchParams.get(name),
  )
  const assignment = policySummaryFixture.assignments.find(
    (entry) =>
      String(entry.position) === position &&
      policySummaryFixture.source === source &&
      policySummaryFixture.path === path &&
      policySummaryFixture.ref === ref,
  )
  const scope = repositories
    .filter((entry) => !entry.archived)
    .slice(0, assignment?.repositories ?? 0)
  const outcome = searchParams.get('outcome')
  if (outcome === null || !assignment?.outcomes) {
    return outcome === null ? scope : []
  }
  const counts = Object.entries(assignment.outcomes)
  const start = counts
    .slice(
      0,
      counts.findIndex(([name]) => name === outcome),
    )
    .reduce((sum, [, count]) => sum + count, 0)
  return scope.slice(start, start + assignment.outcomes[outcome])
}

const classParameters = ['class_source', 'class_path', 'class_ref', 'class_id']

/** Members that the class of the same name holds first, so that the class links of their pages list them. */
const namedMembers = {
  critical: [releaseRepository, 'github.com/acme/policy-missing'],
  services: [releaseRepository, 'github.com/acme/policy-met'],
}

/** The members of a class: as many active repositories of the policy's owner as the summary counts. */
export function classScope(searchParams, repositories) {
  const members = classMembers(
    ...classParameters.map((name) => searchParams.get(name)),
  )
  const named = namedMembers[searchParams.get('class_id')] ?? []
  return repositories
    .filter(
      (entry) =>
        !entry.archived &&
        entry.platform === 'github' &&
        entry.repository.startsWith(
          `github.com/${policyOwners.administrator}/`,
        ),
    )
    .sort(
      (a, b) =>
        Number(named.includes(b.repository)) -
        Number(named.includes(a.repository)),
    )
    .slice(0, members)
}

export function overviewResponse(searchParams, overview) {
  const classNamed = classParameters.filter((name) => searchParams.has(name))
  if (classNamed.length > 0) {
    return classNamed.length === classParameters.length &&
      classNamed.every((name) => searchParams.get(name))
      ? json(200, {
          ...overview,
          repositories: classScope(searchParams, overview.repositories),
        })
      : code(400, 'invalid_query')
  }
  const named = assignmentParameters.filter((name) => searchParams.has(name))
  const outcome = searchParams.get('outcome')
  if (
    ['include_archived', 'include_deleted', 'include_unverified'].some(
      (name) => !['true', 'false', null].includes(searchParams.get(name)),
    ) ||
    (named.length > 0 && named.length < assignmentParameters.length) ||
    (outcome !== null &&
      (named.length === 0 ||
        ![
          'no_evidence',
          'missing',
          'outdated',
          'failing',
          'waived',
          'met',
        ].includes(outcome)))
  ) {
    return code(400, 'invalid_query')
  }
  if (named.length > 0) {
    return json(200, {
      ...overview,
      repositories: assignmentScope(searchParams, overview.repositories),
    })
  }
  const listed =
    searchParams.get('include_archived') === 'true'
      ? overview.repositories
      : overview.repositories.filter((entry) => !entry.archived)
  const aside = searchParams.has('property') ? [] : requestedAside(searchParams)
  return json(200, {
    ...overview,
    repositories:
      aside.length > 0
        ? [...listed, ...aside].sort((left, right) =>
            compare(left.repository, right.repository),
          )
        : listed,
  })
}

const policyApi = '/v1/policy-bindings'

const policyBranch = /^refs\/heads\/\S+$/u

export const policyOwners = {
  administrator: 'acme',
  viewer: 'policy-viewer',
  empty: 'policy-empty',
  large: 'policy-large',
  pending: 'policy-pending',
  met: 'policy-met',
  unbound: 'policy-unbound',
  hidden: 'policy-hidden',
}

/** The owners the preview viewer administers. */
const administeredOwners = [policyOwners.administrator, policyOwners.unbound]

export const policySource = {
  source: 'github.com/acme/governance',
  ref: 'refs/heads/governance/main',
  path: 'policies/release checks',
}

/** A registered policy of another organization whose repository the viewer cannot see. */
export const hiddenPolicy = {
  source: 'github.com/holding/policies',
  ref: 'refs/heads/main',
  path: 'baseline',
}

const pendingPolicy = { ...policySource, ref: 'refs/heads/main', path: '.' }

const formerPolicy = { ...policySource, path: 'policies/legacy' }

const policyHistory = [
  {
    id: '4',
    event: 'bound',
    policy: pendingPolicy,
    actor: '1002',
    actor_name: 'Jamie Patel',
    occurred_at: '2026-10-04T10:00:00Z',
  },
  {
    id: '3',
    event: 'unbound',
    policy: formerPolicy,
    actor: '1002',
    actor_name: 'Jamie Patel',
    occurred_at: '2026-10-03T10:00:00Z',
  },
  {
    id: '2',
    event: 'bound',
    policy: policySource,
    actor: '1001',
    actor_name: 'Morgan Lee',
    occurred_at: '2026-10-02T10:00:00Z',
  },
  {
    id: '1',
    event: 'bound',
    policy: formerPolicy,
    actor: '1001',
    actor_name: 'Morgan Lee',
    occurred_at: '2026-10-01T10:00:00Z',
  },
]

const hiddenPolicyHistory = [
  {
    id: '1',
    event: 'bound',
    policy: hiddenPolicy,
    actor: '1001',
    actor_name: 'Morgan Lee',
    occurred_at: '2026-10-02T10:00:00Z',
  },
]

const policyKey = ({ source, path, ref }) => JSON.stringify([source, path, ref])

const registeredPolicies = [policySource, hiddenPolicy].map(policyKey)

// The state registered last declares no version; an earlier one still does.
const policyRegistration = {
  registration: '2',
  version: null,
  commit: sha('a'),
  registered_at: '2026-10-05T10:00:00Z',
}

const requiredPolicy = (ref = policySource.ref) => ({
  ...policySource,
  ref,
  ...policyRegistration,
})

const isoDaysAgo = (days) => new Date(now - days * 86_400_000).toISOString()

const requiredSet = (id, rest) => ({
  set: { source: ruleSource, path: `sets/${id}`, id },
  minimum: null,
  bound_version: null,
  outcome: null,
  non_passing_members: [],
  waiver: null,
  announced: [],
  ...rest,
})

const inForce = (version, date) => ({
  version,
  date,
  policy: requiredPolicy(),
  assignment: 0,
})

const failingLint = {
  source: ruleSource,
  path: 'checks/lint',
  id: 'lint',
  version: '1.0',
  status: 'FAIL',
}

const explicitRequiredSetFixtures = {
  [releaseRepository]: [
    requiredSet('baseline', {
      minimum: inForce('2.0', daysAgo(15)),
      bound_version: '2.1',
      outcome: 'met',
      since: isoDaysAgo(15),
      announced: [
        { date: daysAhead(16), minimum_version: '3.0', ready: true },
        { date: daysAhead(106), minimum_version: '4.0', ready: false },
      ],
    }),
    requiredSet('security', {
      minimum: inForce('1.5', daysAgo(45)),
      bound_version: '1.2',
      outcome: 'outdated',
      since: isoDaysAgo(12),
    }),
    requiredSet('release', {
      minimum: inForce('2.0', daysAgo(1)),
      bound_version: '2.0',
      outcome: 'failing',
      since: isoDaysAgo(1),
      non_passing_members: [
        {
          source: ruleSource,
          path: 'checks/lint',
          id: 'lint',
          version: '1.1',
          status: 'FAIL',
        },
        {
          source: ruleSource,
          path: 'checks/audit',
          id: 'audit',
          version: '1.0',
          status: 'ERROR',
        },
      ],
    }),
    requiredSet(untrustedSetId, {
      minimum: inForce('1.0', daysAgo(106)),
      outcome: 'missing',
      since: isoDaysAgo(106),
    }),
    requiredSet('documentation', {
      minimum: inForce('1.0', daysAhead(0)),
      outcome: 'no_evidence',
      since: null,
    }),
    requiredSet('upcoming', {
      announced: [{ date: daysAhead(1), minimum_version: '1.0', ready: false }],
    }),
  ],
  [unverifiedRepository]: [
    requiredSet('baseline', {
      minimum: inForce('2.0', daysAgo(15)),
      bound_version: '2.0',
      outcome: 'failing',
      since: isoDaysAgo(2),
      non_passing_members: unverifiedMembers,
    }),
  ],
  'github.com/acme/never-synced': [
    requiredSet('baseline', {
      minimum: inForce('2.0', daysAgo(15)),
      bound_version: '2.0',
      outcome: 'met',
    }),
  ],
  'github.com/acme/policy-waiver-soon': [
    requiredSet('security', {
      minimum: inForce('1.0', daysAgo(76)),
      bound_version: '1.0',
      outcome: 'waived',
      non_passing_members: [failingLint],
      waiver: {
        reason: 'The scanner is replaced next month',
        expires: daysAhead(20),
        policy: requiredPolicy(),
        ready: false,
      },
    }),
  ],
  'github.com/acme/policy-waiver-expired': [
    // A waiver that has expired no longer applies: the set shows its outcome again.
    requiredSet('retention', {
      minimum: inForce('1.0', daysAgo(76)),
      outcome: 'missing',
    }),
  ],
  'github.com/acme/policy-waived': [
    requiredSet('licensing', {
      minimum: inForce('1.0', daysAgo(31)),
      bound_version: '0.9',
      outcome: 'waived',
      waiver: {
        reason: 'Vendored component is replaced in the next quarter',
        expires: daysAhead(46),
        policy: requiredPolicy(),
        ready: false,
      },
    }),
    // Required by a second policy, so that the rows name different sources.
    requiredSet('privacy', {
      minimum: {
        ...inForce('1.0', daysAgo(15)),
        policy: { ...requiredPolicy(), path: 'privacy', commit: sha('d') },
      },
      bound_version: '1.0',
      outcome: 'waived',
      waiver: {
        reason: 'Covered by the audit of the parent project',
        expires: daysAhead(196),
        policy: requiredPolicy(),
        ready: true,
      },
    }),
  ],
}

const announcedMinimum = '2.0'

const derivedRequiredSets = (repository) => {
  const requiredById = new Map()
  const setOf = (id) => {
    if (!requiredById.has(id)) {
      requiredById.set(id, requiredSet(id, {}))
    }
    return requiredById.get(id)
  }
  const current = policySummaries[repository]
  const next = policyNexts[repository]
  for (const { set, outcome, reason, expires } of current?.reasons ?? []) {
    Object.assign(setOf(set.id), {
      minimum: inForce('1.0', daysAgo(30)),
      bound_version: { outdated: '0.9', failing: '1.0' }[outcome] ?? null,
      outcome,
      waiver: expires
        ? {
            reason,
            expires,
            policy: requiredPolicy(),
            ready: next?.outcome === 'met',
          }
        : null,
      non_passing_members: outcome === 'failing' ? [failingLint] : [],
    })
  }
  if (current?.outcome === 'met') {
    Object.assign(setOf('baseline'), {
      minimum: inForce('1.0', daysAgo(30)),
      bound_version: '1.0',
      outcome: 'met',
    })
  }
  const announcedIds = next?.reasons.length
    ? next.reasons.map(({ set }) => set.id)
    : ['baseline']
  for (const id of next ? announcedIds : []) {
    setOf(id).announced.push({
      date: next.date,
      minimum_version: announcedMinimum,
      ready: next.outcome === 'met',
    })
  }
  return [...requiredById.values()]
}

export const requiredSetFixtures = {
  ...explicitRequiredSetFixtures,
  ...Object.fromEntries(
    [...Object.keys(policySummaries), ...Object.keys(policyNexts)]
      .filter((repository) => !(repository in explicitRequiredSetFixtures))
      .map((repository) => [repository, derivedRequiredSets(repository)]),
  ),
}

const summarySet = (id) => ({ source: ruleSource, path: `sets/${id}`, id })

/** How many repositories of the policy's owner belong to a class of the policy, by the summary. */
function classMembers(source, path, ref, id) {
  const matching =
    policySummaryFixture.source === source &&
    policySummaryFixture.path === path &&
    policySummaryFixture.ref === ref
  return matching
    ? (policySummaryFixture.classes.find((entry) => entry.id === id)?.members ??
        0)
    : 0
}

const policySummaryFixture = {
  ...policySource,
  ...policyRegistration,
  classes: [
    { id: 'all', type: 'all', members: 9 },
    { id: 'critical', type: 'repositories', members: 3 },
    { id: 'retired', type: 'repositories', members: 0 },
    { id: 'services', type: 'attribute', members: 4, unknown: 2 },
    { id: 'tooling', type: 'attribute', members: 0, unknown: 2 },
  ],
  assignments: [
    {
      position: 0,
      set: summarySet('baseline'),
      classes: ['all'],
      stage: { date: daysAgo(15), minimum_version: '2.0' },
      repositories: 9,
      outcomes: {
        no_evidence: 1,
        missing: 1,
        outdated: 2,
        failing: 1,
        waived: 1,
        met: 3,
      },
      next: {
        date: daysAhead(16),
        minimum_version: '3.0',
        ready: 5,
        not_ready: 4,
      },
    },
    {
      position: 1,
      set: summarySet('security'),
      classes: ['services', 'critical'],
      stage: { date: daysAgo(45), minimum_version: '1.5' },
      repositories: 6,
      outcomes: {
        no_evidence: 0,
        missing: 0,
        outdated: 1,
        failing: 0,
        waived: 0,
        met: 5,
      },
      next: null,
    },
    {
      position: 2,
      set: summarySet(untrustedSetId),
      classes: ['tooling', 'retired'],
      stage: null,
      repositories: 0,
      outcomes: null,
      next: {
        date: daysAhead(47),
        minimum_version: '1.0',
        ready: 0,
        not_ready: 0,
      },
    },
  ],
}

const largeSetIds = [
  'releasable-open-source-software',
  'baseline',
  'security',
  'supply-chain-provenance-attestation',
  'licensing',
  'documentation',
  'accessibility',
  'releasable-container-images',
  'dependency-hygiene',
  'incident-readiness',
]

const largePolicyFixture = {
  ...policySummaryFixture,
  assignments: largeSetIds.map((id, position) => ({
    position,
    set: summarySet(id),
    classes: ['all'],
    stage: { date: daysAgo(15), minimum_version: '2.0' },
    repositories: 16,
    outcomes: {
      no_evidence: 1,
      missing: 1,
      outdated: 2,
      failing: 1,
      waived: 1,
      met: 10,
    },
    next: {
      date: daysAhead(16),
      minimum_version: '3.16',
      ready: 7,
      not_ready: 9,
    },
  })),
}

// Every requirement in force is met by every repository and none is upcoming.
const metPolicyFixture = {
  ...policySummaryFixture,
  classes: policySummaryFixture.classes.slice(0, 2),
  assignments: policySummaryFixture.assignments.slice(0, 2).map((entry) => ({
    ...entry,
    outcomes: {
      no_evidence: 0,
      missing: 0,
      outdated: 0,
      failing: 0,
      waived: 0,
      met: entry.repositories,
    },
    next: null,
  })),
}

const summaries = new Map([
  [policyOwners.large, largePolicyFixture],
  [policyOwners.met, metPolicyFixture],
  [policyOwners.hidden, { ...policySummaryFixture, ...hiddenPolicy }],
])

function policySummaryResponse(events, searchParams) {
  const owner = searchParams.get('owner')
  if (!(owner && searchParams.get('host') && searchParams.get('platform'))) {
    return code(400, 'invalid_query')
  }
  // Every organization requires the same Rule Sets by a policy of its own.
  if (searchParams.get('preview') === 'rules-organizations') {
    return json(200, {
      policies: [
        {
          ...policySummaryFixture,
          source: `${searchParams.get('host')}/${owner}/governance`,
        },
      ],
    })
  }
  const registered = latestPolicyBindings(events.get(owner) ?? []).some(
    (entry) => entry.registration,
  )
  return json(200, {
    policies: registered ? [summaries.get(owner) ?? policySummaryFixture] : [],
  })
}

const classDefinitions = {
  all: { type: 'all' },
  critical: {
    type: 'repositories',
    repositories: ['github.com/acme/widget', 'github.com/acme/gadget'],
  },
  retired: { type: 'repositories', repositories: ['github.com/acme/archived'] },
  services: { type: 'attribute', name: 'tier', values: ['service'] },
  tooling: { type: 'attribute', name: 'tier', values: ['tooling'] },
}

/** The waivers in effect, as the overview entries of their repositories state them. */
const waiversInEffect = Object.entries(policySummaries)
  .filter(([repository]) => repository !== unrecordedWaiverRepository)
  .flatMap(([repository, { reasons }]) =>
    reasons
      .filter(({ outcome }) => outcome === 'waived')
      .map(({ set, reason, expires }) => ({
        repository,
        rule_set: set,
        reason,
        expires,
      })),
  )

/** The waivers of the registered policy: those in effect, one declared for later and one expired. */
export const policyWaivers = [
  ...waiversInEffect,
  {
    repository: 'github.com/acme/widget',
    rule_set: summarySet('security'),
    reason: 'The security scanner is replaced next quarter',
    expires: daysAhead(60),
  },
  {
    repository: 'github.com/acme/gadget',
    rule_set: summarySet('baseline'),
    reason: 'Expired exception',
    expires: daysAgo(5),
  },
]

/** The registered state of the policy whole, its stages taken from the summary. */
export const policyRegistrationFixture = {
  ...policySource,
  ...policyRegistration,
  digest: `v2:sha256:${'c'.repeat(64)}`,
  document: {
    kind: 'please-behave/policy',
    format: 2,
    classes: classDefinitions,
    assignments: policySummaryFixture.assignments.map((entry) => ({
      rule_set: entry.set,
      classes: entry.classes,
      stages: [entry.stage, entry.next]
        .filter(Boolean)
        .map(({ date, minimum_version }) => ({ date, minimum_version })),
    })),
    waivers: policyWaivers,
  },
}

/**
 * The days of the policies as of a day: one before the first binding, and one on which the state in force was
 * later replaced and a stage of it had not started yet.
 */
export const policyDays = {
  beforeBindings: '2026-09-30',
  replaced: '2026-10-04',
}

/** The registered states of the policy in the order of their registration; the second replaced the first. */
const policyStates = [
  {
    registration: '1',
    version: '2.0',
    commit: sha('d'),
    registered_at: '2026-10-02T12:00:00Z',
    document: {
      classes: {
        all: classDefinitions.all,
        critical: classDefinitions.critical,
      },
      assignments: [
        {
          rule_set: summarySet('baseline'),
          classes: ['all'],
          stages: [
            { date: '2026-10-01', minimum_version: '1.0' },
            { date: daysAgo(15), minimum_version: '2.0' },
          ],
        },
        {
          rule_set: summarySet('security'),
          classes: ['critical'],
          stages: [{ date: daysAgo(45), minimum_version: '1.5' }],
        },
      ],
      waivers: [
        {
          repository: 'github.com/acme/widget',
          rule_set: summarySet('baseline'),
          reason: 'Migration to the new build in progress',
          expires: '2026-10-03',
        },
      ],
    },
  },
  {
    ...policyRegistration,
    document: policyRegistrationFixture.document,
  },
]

const isCalendarDay = (value) =>
  /^\d{4}-\d{2}-\d{2}$/u.test(value ?? '') && !Number.isNaN(Date.parse(value))

/** The registered state of the policy at the end of a day as the ledger replays it. */
function policyAsOf(day, end) {
  const registered = policyStates.filter(
    (entry) => Date.parse(entry.registered_at) <= end,
  )
  const latest = registered.at(-1)
  if (!latest) {
    return []
  }
  const { document, ...state } = latest
  const { classes, assignments, waivers = [] } = document
  return [
    {
      ...policySource,
      ...state,
      classes: Object.entries(classes)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([id, definition]) => ({ id, ...definition })),
      assignments: assignments.map(
        ({ rule_set, classes: ids, stages }, position) => ({
          position,
          set: rule_set,
          classes: ids,
          required_since: stages[0].date,
          stage: stages.filter(({ date }) => date <= day).at(-1) ?? null,
          stages: stages.map((stage) => ({
            ...stage,
            started: stage.date <= day,
          })),
        }),
      ),
      waivers: waivers
        .map(({ rule_set, ...waiver }) => ({
          ...waiver,
          set: rule_set,
          in_force: waiver.expires >= day,
        }))
        .sort(
          (left, right) =>
            left.repository.localeCompare(right.repository) ||
            left.set.id.localeCompare(right.set.id),
        ),
    },
  ]
}

/** The hidden policy as the ledger returns it when the viewer sees none of the repositories it names. */
const withoutHiddenNames = (policy) => ({
  ...policy,
  ...hiddenPolicy,
  classes: policy.classes.map((entry) =>
    entry.type === 'repositories' ? { ...entry, repositories: [] } : entry,
  ),
  waivers: [],
})

function policiesAsOfResponse(events, searchParams) {
  const owner = searchParams.get('owner')
  const day = searchParams.get('date')
  if (
    !(owner && searchParams.get('host') && searchParams.get('platform')) ||
    !isCalendarDay(day) ||
    day > new Date(now).toISOString().slice(0, 10)
  ) {
    return code(400, 'invalid_query')
  }
  const end = Date.parse(`${day}T23:59:59.999Z`)
  const ownerHistory = events.get(owner) ?? []
  const bound = latestPolicyBindings(
    ownerHistory.filter((entry) => Date.parse(entry.occurred_at) <= end),
  ).map((entry) => policyKey(entry.policy))
  const first = ownerHistory.at(-1)
  return json(200, {
    bindings_recorded_since: first ? first.occurred_at.slice(0, 10) : null,
    policies: [
      ...(bound.includes(policyKey(policySource)) ? policyAsOf(day, end) : []),
      ...(bound.includes(policyKey(hiddenPolicy))
        ? policyAsOf(day, end).map(withoutHiddenNames)
        : []),
    ],
  })
}

function policyRegistrationResponse(searchParams) {
  const keys = ['source', 'path', 'ref', 'registration']
  if (keys.some((key) => !searchParams.get(key))) {
    return code(400, 'invalid_query')
  }
  return keys.every(
    (key) => searchParams.get(key) === policyRegistrationFixture[key],
  )
    ? json(200, policyRegistrationFixture)
    : code(404, 'policy_state_not_found')
}

/** The states of the governance policy; the other sources have registered none. */
function policyRegistrationsResponse(searchParams) {
  const keys = ['source', 'path', 'ref']
  if (keys.some((key) => !searchParams.get(key))) {
    return code(400, 'invalid_query')
  }
  const { registration, version, commit, digest, registered_at } =
    policyRegistrationFixture
  return keys.every(
    (key) => searchParams.get(key) === policyRegistrationFixture[key],
  )
    ? json(200, {
        current: registration,
        registrations: [
          { registration, version, commit, digest, registered_at },
          {
            registration: '1',
            version: '1.0',
            commit: sha('b'),
            digest,
            registered_at: '2026-10-01T10:00:00Z',
          },
        ],
      })
    : json(200, { current: null, registrations: [] })
}

function latestPolicyBindings(ownerHistory) {
  const latestByKey = new Map()
  for (const { id: _id, event, ...entry } of ownerHistory) {
    const key = policyKey(entry.policy)
    if (!latestByKey.has(key)) {
      latestByKey.set(
        key,
        event === 'unbound'
          ? null
          : {
              ...entry,
              registration: registeredPolicies.includes(key)
                ? policyRegistration
                : null,
            },
      )
    }
  }
  return [...latestByKey.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([, entry]) => (entry ? [entry] : []))
}

function policyHistoryResponse(events, searchParams) {
  const owner = searchParams.get('owner')
  const ownerHistory =
    searchParams.get('host') === 'github.com' &&
    searchParams.get('platform') === 'github'
      ? (events.get(owner) ?? [])
      : []
  const before = searchParams.get('before')
  const cursor = before
    ? ownerHistory.findIndex((entry) => entry.id === before)
    : -1
  const older = before && cursor === -1 ? [] : ownerHistory.slice(cursor + 1)
  const limit = Number(searchParams.get('limit') ?? 100)
  const page = older.slice(0, limit)
  return json(200, {
    bindings: latestPolicyBindings(ownerHistory),
    history: page,
    next_before: older.length > page.length ? (page.at(-1)?.id ?? null) : null,
    viewer_administers_owner:
      administeredOwners.includes(owner) && ownerHistory === events.get(owner),
  })
}

function validPolicySource({ source = '', ref = '', path = '' }) {
  return (
    source.startsWith('github.com/') &&
    policyBranch.test(ref) &&
    path.length > 0 &&
    !path.split('/').includes('..')
  )
}

function policyChangeResponse(events, pathname, body) {
  const { owner, policy } = body ?? {}
  if (
    !administeredOwners.includes(owner?.owner) ||
    owner.host !== 'github.com' ||
    owner.platform !== 'github'
  ) {
    return code(403, 'not_administrator')
  }
  if (!validPolicySource(policy ?? {})) {
    return code(400, 'invalid_policy_binding')
  }
  const ownerHistory = events.get(owner.owner)
  const previous = ownerHistory.find(
    (entry) => policyKey(entry.policy) === policyKey(policy),
  )
  const event = pathname.endsWith('/remove') ? 'unbound' : 'bound'
  if ((previous?.event === 'bound') !== (event === 'bound')) {
    ownerHistory.unshift({
      id: String(Number(ownerHistory[0]?.id ?? 0) + 1),
      event,
      policy,
      actor: '42',
      actor_name: 'Preview Administrator',
      occurred_at: new Date(now).toISOString(),
    })
  }
  return json(204, null)
}

export function createPolicyFixture() {
  const events = new Map([
    [policyOwners.administrator, [...policyHistory]],
    [policyOwners.viewer, [...policyHistory]],
    [policyOwners.empty, []],
    [policyOwners.large, [...policyHistory]],
    [policyOwners.pending, policyHistory.slice(0, 1)],
    [policyOwners.met, policyHistory.slice(2, 3)],
    [policyOwners.unbound, []],
    [policyOwners.hidden, hiddenPolicyHistory],
  ])
  return (url, method = 'GET', body = null) => {
    if (
      method === 'GET' &&
      url.pathname === '/v1/policy-registrations/detail'
    ) {
      return policyRegistrationResponse(url.searchParams)
    }
    if (method === 'GET' && url.pathname === '/v1/policy-registrations') {
      return policyRegistrationsResponse(url.searchParams)
    }
    if (method === 'GET' && url.pathname === `${policyApi}/as-of`) {
      return policiesAsOfResponse(events, url.searchParams)
    }
    if (method === 'GET' && url.pathname === `${policyApi}/summary`) {
      return policySummaryResponse(events, url.searchParams)
    }
    if (method === 'GET' && url.pathname === policyApi) {
      return policyHistoryResponse(events, url.searchParams)
    }
    if (
      method === 'POST' &&
      [policyApi, `${policyApi}/remove`].includes(url.pathname)
    ) {
      return policyChangeResponse(events, url.pathname, body)
    }
  }
}
