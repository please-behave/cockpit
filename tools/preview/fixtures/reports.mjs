import { history } from './attestations.mjs'
import { code, expectedError, json, markup, uuid } from './base.mjs'
import { classMembers, policySource, requiredSetFixtures } from './policies.mjs'
import {
  releaseDayRequirements,
  releaseFacts,
  releaseRepository,
  verdictOf,
} from './releases.mjs'
import { createHookReports } from './report-hooks.mjs'
import { repositoryOverview } from './repositories.mjs'
import {
  createStateChanges,
  dayState,
  unmetOutcomes,
  withCheckInForce,
} from './repository-states.mjs'
import { identity } from './rules.mjs'

const day = 86_400_000

function startOfToday() {
  const now = new Date()
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
}

const dateOf = (time) => new Date(time).toISOString().slice(0, 10)
const daysAgo = (days) => new Date(Date.now() - days * day).toISOString()
const dateIn = (days) => dateOf(startOfToday() + days * day)

/** The history of every report repository begins this many days ago, except the later one below. */
export const historyDaysAgo = 30
const laterHistory = { repository: 'github.com/acme/gadget', daysAgo: 20 }

export const reportOwner = {
  platform: 'github',
  host: 'github.com',
  owner: 'acme',
}
export const invisibleOwner = { ...reportOwner, owner: 'nobody' }
export const reportRuleSet = identity('sets/baseline', 'baseline')
export const reportRepository = 'github.com/acme/widget'
const releaseSet = identity('sets/release', 'release-checks')
const securitySet = identity('sets/security', 'security')
const reportPolicy = { ...policySource, version: '1.2' }

/** The repositories of the report owner's scope; every one is also in the repository overview. */
export const acmeRepositories = [
  'github.com/acme/widget',
  'github.com/acme/gadget',
  'github.com/acme/pending',
  'github.com/acme/policy-failing',
  'github.com/acme/policy-waived',
  'github.com/acme/policy-lenient',
  'github.com/acme/stale-sync',
  'github.com/acme/policy-met',
]
/** A repository that a bound policy selects through none of its classes. */
export const unclassifiedRepository = 'github.com/acme/overdue-final'
/** The classes through which the policy selects a repository outside the report scope, as of today. */
const classesOf = (repository) => {
  if (repository === unclassifiedRepository) {
    return []
  }
  return repository.endsWith('/return-navigation')
    ? ['critical', 'services']
    : ['critical']
}
const classified = [
  unclassifiedRepository,
  ...Object.keys(requiredSetFixtures),
].filter((repository) => !acmeRepositories.includes(repository))

/** The policy scope adds a fleet whose violations exceed what the timeline and the table show. */
const fleetRepositories = Array.from(
  { length: 60 },
  (_, index) =>
    `github.com/fleet/service-${String(index + 1).padStart(2, '0')}`,
)

/** Repositories whose page reads their history, with the days since it began; only the repository scope names them. */
const pageHistories = {
  [releaseRepository]: 120,
  'github.com/acme/policy-outdated': 4,
}
/** The repository page with a history of every kind of change. */
export const historyRepository = releaseRepository
/** The repository page whose history is younger than a week. */
export const youngHistoryRepository = 'github.com/acme/policy-outdated'

const historyStart = (repository) =>
  startOfToday() -
  (pageHistories[repository] ??
    (youngRepositories.includes(repository) ? youngDaysAgo : undefined) ??
    (repository === laterHistory.repository
      ? laterHistory.daysAgo
      : historyDaysAgo)) *
    day

/** The first day recorded for the repositories in scope, or null when none is visible. */
const recordedSince = (repositories) =>
  repositories.length === 0
    ? null
    : dateOf(Math.min(...repositories.map(historyStart)))

function hash(text) {
  let value = 7
  for (const character of text) {
    value = (value * 31 + character.charCodeAt(0)) % 1_000_003
  }
  return value
}

const objectGroups = [
  ['repository'],
  ['policy_source', 'policy_path', 'policy_ref'],
  ['rule_set_source', 'rule_set_path', 'rule_set_id'],
]
const attributeFilters = [
  ['all'],
  ['platform', 'host', 'owner'],
  ['mine'],
  ['class_source', 'class_path', 'class_ref', 'class_id'],
  ['property', 'value'],
]
/** The custom property value of the code host that the fixtures know, and its repositories. */
export const propertyFixture = { name: 'team', value: 'core' }

/** The repositories whose custom property has the value today; only the fixture property has any. */
export const propertyHolders = (name, value) =>
  name === propertyFixture.name && value === propertyFixture.value
    ? acmeRepositories.slice(0, 3)
    : []

/**
 * The repositories the ledger reports on for the scopes of the overview, all, mine and an owner:
 * exactly those of the repository overview, so that today's day of a report agrees with it.
 */
const overviewEntries = repositoryOverview.repositories.filter(
  (entry) => !entry.archived,
)
/** The viewer's own repositories: at least push access, as the cockpit's `mine` filter reads it. */
const mineRepositories = overviewEntries
  .filter((entry) =>
    ['push', 'maintain', 'admin'].includes(entry.viewer_permission),
  )
  .map((entry) => entry.repository)
const ownerRepositories = ({ platform, host, owner }) =>
  overviewEntries
    .filter(
      (entry) =>
        entry.platform === platform &&
        entry.repository.startsWith(`${host}/${owner}/`),
    )
    .map((entry) => entry.repository)
/** An owner whose history began five days ago, too young for the overview trend to draw. */
export const youngOwner = {
  platform: 'github',
  host: 'github.com',
  owner: 'unpolicied',
}
const youngRepositories = ['github.com/unpolicied/service']
const youngDaysAgo = 5

/** The repositories of an attribute selection, the filters combined with AND. */
function selectedRepositories(values) {
  let repositories = overviewEntries.map((entry) => entry.repository)
  if (values.all !== undefined) {
    return repositories
  }
  if (values.owner !== undefined) {
    repositories = ownerRepositories(values)
  }
  if (values.class_id !== undefined) {
    const members = acmeRepositories.slice(
      0,
      classMembers(
        values.class_source,
        values.class_path,
        values.class_ref,
        values.class_id,
      ),
    )
    repositories = repositories.filter((repository) =>
      members.includes(repository),
    )
  }
  if (values.property !== undefined) {
    const holders = propertyHolders(values.property, values.value)
    repositories = repositories.filter((repository) =>
      holders.includes(repository),
    )
  }
  return values.mine === undefined
    ? repositories
    : repositories.filter((repository) => mineRepositories.includes(repository))
}

const matches = (values, fixture) =>
  Object.entries(fixture).every(([key, value]) => values[key] === value)

/** The repositories in scope, as the ledger checks the query: exactly one scope, or undefined for a rejected one. */
function reportScope(params, periodKeys) {
  const keys = [...params.keys()]
  const objects = objectGroups.filter((candidate) =>
    candidate.some((key) => params.has(key)),
  )
  const filters = attributeFilters.filter((candidate) =>
    candidate.some((key) => params.has(key)),
  )
  const named = [...objects, ...filters]
  if (
    named.length === 0 ||
    (objects.length > 0 && named.length !== 1) ||
    (params.has('all') && named.length !== 1) ||
    !named.every((filter) => filter.every((key) => params.get(key))) ||
    ['all', 'mine'].some(
      (key) => params.has(key) && params.get(key) !== 'true',
    ) ||
    keys.length !== new Set(keys).size ||
    keys.some((key) => !named.flat().includes(key) && !periodKeys.includes(key))
  ) {
    return
  }
  const values = Object.fromEntries(
    named.flat().map((key) => [key, params.get(key)]),
  )
  const [group] = named
  if (objects.length === 0) {
    return {
      repositories: selectedRepositories(values),
      wide: values.all !== undefined,
    }
  }
  if (group[0] === 'repository') {
    const repository = [
      ...acmeRepositories,
      ...fleetRepositories,
      ...Object.keys(pageHistories),
    ].find(
      (candidate) =>
        candidate.toLowerCase() === values.repository.toLowerCase(),
    )
    return { repositories: repository ? [repository] : [] }
  }
  if (group[0] === 'policy_source') {
    return matches(
      {
        source: values.policy_source,
        path: values.policy_path,
        ref: values.policy_ref,
      },
      policySource,
    )
      ? {
          repositories: [...acmeRepositories, ...fleetRepositories],
          partial: true,
          wide: true,
        }
      : { repositories: [], partial: true }
  }
  return matches(
    {
      source: values.rule_set_source,
      path: values.rule_set_path,
      id: values.rule_set_id,
    },
    reportRuleSet,
  )
    ? { repositories: acmeRepositories, set: reportRuleSet, partial: true }
    : { repositories: [], partial: true }
}

const calendarDate = /^\d{4}-\d{2}-\d{2}$/u
const validDate = (value) =>
  calendarDate.test(value ?? '') &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)

function reportPeriod(params) {
  const from = params.get('from')
  const to = params.get('to')
  if (!(validDate(from) && validDate(to)) || to > dateIn(0) || from > to) {
    return
  }
  const days = (Date.parse(to) - Date.parse(from)) / day + 1
  return days > 400 ? undefined : { from, to }
}

const states = [
  'current',
  'current',
  'current',
  'pending',
  'overdue',
  'unknown',
  'never_integrated',
]
const outcomes = [
  'met',
  'met',
  'met',
  'failing',
  'outdated',
  'missing',
  'no_evidence',
  'waived',
]

function emptyDay(date) {
  return {
    date,
    without_history: 0,
    statuses: {
      never_integrated: 0,
      unknown: 0,
      current: 0,
      pending: 0,
      overdue: 0,
    },
    verdicts: { pass: 0, fail: 0, error: 0 },
    outcomes: {
      met: 0,
      failing: 0,
      outdated: 0,
      missing: 0,
      no_evidence: 0,
      waived: 0,
    },
    monitoring: { lenient: 0, ignored: 0 },
    states: { in_order: 0, to_fix: 0, not_checked: 0, exempt: 0 },
  }
}

/**
 * What one repository records on a day, null before its history: each repository changes state about
 * once a week and has two required Rule Sets.
 */
function repositoryDay(date, repository, onlySet) {
  const time = Date.parse(date)
  if (time + day <= historyStart(repository)) {
    return null
  }
  const week = Math.floor((time - startOfToday()) / day / 7)
  const seed = hash(repository)
  const status = states[(seed + week) % states.length]
  const setOutcomes = Array.from(
    { length: onlySet ? 1 : 2 },
    (_, set) => outcomes[(seed + set * 3 + week) % outcomes.length],
  )
  const unmet = setOutcomes.some((outcome) => unmetOutcomes.has(outcome))
  const today = date === dateOf(startOfToday())
  return {
    seed,
    status,
    setOutcomes,
    state: dayState(repository, today, status, unmet),
  }
}

/** The counts of one day. */
function complianceDay(date, repositories, onlySet) {
  const entry = emptyDay(date)
  for (const repository of repositories) {
    const recorded = repositoryDay(date, repository, onlySet)
    if (recorded === null) {
      entry.without_history += 1
      continue
    }
    const { seed, status, setOutcomes, state } = recorded
    entry.statuses[status] += 1
    if (status === 'current') {
      entry.verdicts[seed % 5 === 0 ? 'fail' : 'pass'] += 1
    }
    for (const outcome of setOutcomes) {
      entry.outcomes[outcome] += 1
    }
    if (repository.endsWith('policy-lenient')) {
      entry.monitoring.lenient += 1
    }
    entry.states[state] += 1
  }
  return entry
}

const stateChanges = createStateChanges(repositoryDay)

function periodDates({ from, to }) {
  const dates = []
  for (let time = Date.parse(from); time <= Date.parse(to); time += day) {
    dates.push(dateOf(time))
  }
  return dates
}

const ownerOf = (repository) => {
  const [host, owner] = repository.split('/')
  return { platform: 'github', host, owner }
}

/** The ledger counts the four states only for a scope that is a set of repositories. */
function scopeDay(date, repositories, scope) {
  const { states: counts, ...rest } = complianceDay(
    date,
    repositories,
    scope.set,
  )
  return scope.partial ? rest : { ...rest, states: counts }
}

function complianceReport(scope, period) {
  const dates = periodDates(period)
  const owners = new Map()
  for (const repository of scope.repositories) {
    const owner = ownerOf(repository)
    const key = `${owner.host}/${owner.owner}`
    owners.set(key, {
      owner,
      repositories: [...(owners.get(key)?.repositories ?? []), repository],
    })
  }
  return {
    repositories: scope.repositories.length,
    recorded_since: recordedSince(scope.repositories),
    days: dates.map((date) => scopeDay(date, scope.repositories, scope)),
    owners: [...owners.values()].map(({ owner, repositories }) => ({
      ...owner,
      repositories: repositories.length,
      days: dates.map((date) => scopeDay(date, repositories, scope)),
    })),
  }
}

const violation = (
  repository,
  set,
  startDays,
  endDays,
  historyStartFlag = false,
) => ({
  repository,
  set,
  start: historyStartFlag
    ? new Date(historyStart(repository)).toISOString()
    : daysAgo(startDays),
  end: endDays === null ? null : daysAgo(endDays),
  history_start: historyStartFlag,
})

const acmeViolations = [
  violation('github.com/acme/stale-sync', reportRuleSet, 2, null),
  violation('github.com/acme/pending', securitySet, 5.1, 4.9),
  violation('github.com/acme/gadget', reportRuleSet, 9, 7.5),
  violation('github.com/acme/widget', reportRuleSet, 12.25, null),
  violation('github.com/acme/policy-failing', releaseSet, 25.5, 18.2),
  violation(
    'github.com/acme/policy-failing',
    reportRuleSet,
    historyDaysAgo,
    null,
    true,
  ),
]

const fleetViolations = fleetRepositories.flatMap((repository, index) =>
  Array.from({ length: 5 }, (_, step) =>
    violation(
      repository,
      step % 2 === 0 ? reportRuleSet : releaseSet,
      28 - step * 5 - (index % 4) * 0.3,
      step === 4 && index % 3 === 0 ? null : 26 - step * 5 - (index % 5) * 0.2,
    ),
  ),
)

const byStartDescending = (left, right) => right.start.localeCompare(left.start)

const legacySet = identity('sets/legacy', 'legacy')

/**
 * The intervals of every outcome of a page history, consistent with the required Rule Sets of the repository:
 * each current interval begins at its `since`, an earlier one fills the time back to the start of the history,
 * and one Rule Set stopped being required.
 */
function pageIntervals(repository) {
  const begin = new Date(historyStart(repository)).toISOString()
  const interval = (set, start, end, outcome, next = null) => ({
    repository,
    set,
    start,
    end,
    outcome,
    next_outcome: next,
    history_start: start === begin,
  })
  const required = (requiredSetFixtures[repository] ?? []).filter(
    (entry) => entry.minimum && entry.outcome,
  )
  return [
    ...required.flatMap(({ set, outcome, since }) => {
      if (!since) {
        return [interval(set, begin, null, outcome)]
      }
      const earlier = outcome === 'met' ? 'waived' : 'met'
      // The release set has a gap after the start of the history: no outcome is recorded for those days.
      const late = set.id === 'release'
      return [
        interval(set, since, null, outcome),
        interval(
          set,
          late
            ? new Date(historyStart(repository) + 10 * day).toISOString()
            : begin,
          since,
          earlier,
          outcome,
        ),
      ]
    }),
    interval(legacySet, begin, daysAgo(40), 'met', 'not_required'),
  ].sort(byStartDescending)
}

const pageViolations = Object.keys(pageHistories).flatMap(pageIntervals)

/**
 * The `outcomes` parameter of the violation report: failing, unmet or all, once; all only for one
 * repository, unmet also for a selection that names an organization.
 */
function violationOutcomes(params) {
  const values = params.getAll('outcomes')
  if (values.length === 0) {
    return 'failing'
  }
  if (values.length > 1 || !['failing', 'unmet', 'all'].includes(values[0])) {
    return
  }
  if (values[0] === 'all') {
    return params.has('repository') ? 'all' : undefined
  }
  if (values[0] === 'unmet') {
    return params.has('repository') || params.has('owner') ? 'unmet' : undefined
  }
  return values[0]
}

/** The outcomes `unmet` reports: every one that leaves a required Rule Set unmet. */
const reportedUnmet = new Set(['no_evidence', 'missing', 'outdated', 'failing'])

/** The stretches of the other unmet outcomes of the report owner, which only `unmet` returns for it. */
const acmeOtherUnmet = [
  ['github.com/acme/gadget', securitySet, 'outdated', 16, 11, 'met'],
  ['github.com/acme/pending', reportRuleSet, 'missing', 22, 14, 'failing'],
  ['github.com/acme/stale-sync', releaseSet, 'no_evidence', 6, null, null],
  ['github.com/acme/policy-waived', securitySet, 'no_evidence', 27, 21, 'met'],
  ['github.com/acme/widget', securitySet, 'outdated', 8, null, null],
].map(([repository, set, outcome, startDays, endDays, next]) => ({
  ...violation(repository, set, startDays, endDays),
  outcome,
  next_outcome: next,
}))

/** The failing stretches of the report owner with the outcome and what followed, as `unmet` returns them. */
const acmeFailingStated = () =>
  acmeViolations.map((entry) => ({
    ...entry,
    outcome: 'failing',
    next_outcome: entry.end === null ? null : 'met',
  }))

function intersects(entry, { from, to }) {
  return (
    dateOf(Date.parse(entry.start)) <= to &&
    (entry.end === null || dateOf(Date.parse(entry.end)) >= from)
  )
}

function inScope(entries, scope, period) {
  const repositories = new Set(scope.repositories)
  return entries
    .filter(
      (entry) =>
        repositories.has(entry.repository) &&
        (!scope.set || !entry.set || matches(entry.set, scope.set)) &&
        intersects(entry, period),
    )
    .sort(byStartDescending)
}

const waiver = (reason, sender) => ({
  reason,
  expires: dateIn(20),
  policy: reportPolicy,
  sender,
})

const acmeExemptions = [
  {
    kind: 'lenient',
    repository: 'github.com/acme/policy-lenient',
    start: daysAgo(25),
    end: null,
    note: 'Migration to the shared pipeline is under way and its first runs fail for reasons that are understood',
    actor: '1001',
    actor_name: 'Ada Lovelace',
  },
  {
    kind: 'ignored',
    repository: 'github.com/acme/stale-sync',
    start: daysAgo(14),
    end: daysAgo(6),
    note: `Retired in favour of another service ${markup}`,
    actor: '1002',
    actor_name: `Grace ${markup}`,
  },
  {
    kind: 'waived',
    repository: 'github.com/acme/policy-waived',
    set: reportRuleSet,
    start: new Date(
      historyStart('github.com/acme/policy-waived'),
    ).toISOString(),
    end: null,
    history_start: true,
    waiver: waiver(`Vendor fix pending ${markup}`, 'governance@example.com'),
  },
  {
    kind: 'waived',
    repository: 'github.com/acme/widget',
    set: securitySet,
    start: daysAgo(8),
    end: daysAgo(3),
    history_start: false,
    waiver: null,
  },
]

const pageExemptions = [
  {
    kind: 'lenient',
    repository: historyRepository,
    start: daysAgo(50),
    end: daysAgo(35),
    note: `Pipeline migration ${markup}`,
    actor: '1001',
    actor_name: 'Ada Lovelace',
  },
  {
    kind: 'ignored',
    repository: historyRepository,
    start: daysAgo(20),
    end: daysAgo(18),
    note: 'Frozen during the audit',
    actor: '1002',
    actor_name: 'Grace Hopper',
  },
]

const fleetExemptions = fleetRepositories
  .slice(0, 40)
  .map((repository, index) => ({
    kind: index % 2 === 0 ? 'lenient' : 'ignored',
    repository,
    start: daysAgo(20 - (index % 10)),
    end: index % 3 === 0 ? null : daysAgo(5 - (index % 4)),
    note: 'Fleet migration',
    actor: '1003',
    actor_name: 'Fleet operator',
  }))

/** What applied to a repository at the end of a day; repositories outside the fixtures are invisible. */
function pointInTime(params) {
  const repository = params.get('repository')
  const date = params.get('date')
  const keys = [...params.keys()]
  if (
    !repository ||
    !validDate(date) ||
    date > dateIn(0) ||
    keys.length !== 2
  ) {
    return code(400, 'invalid_query')
  }
  const releaseDay = releaseDayRequirements.get(repository)
  if (releaseDay?.date === date) {
    return json(200, {
      repositories: 1,
      history: true,
      status: null,
      monitoring: null,
      policies: [{ ...reportPolicy, classes: ['services'] }],
      sets: releaseDay.sets.map((set, assignment) => ({
        set: { source: set.source, path: set.path, id: set.id },
        minimum_version: set.version,
        stage_date: '2026-01-05',
        policy: reportPolicy,
        assignment,
        waiver: null,
        outcome: 'met',
      })),
    })
  }
  const page = Object.keys(pageHistories).find(
    (candidate) => candidate.toLowerCase() === repository.toLowerCase(),
  )
  // Today keeps the classes of the repository page; past days follow the page history.
  if (page && date < dateOf(startOfToday())) {
    return json(200, pageDay(page, date))
  }
  const known = acmeRepositories.find(
    (candidate) => candidate.toLowerCase() === repository.toLowerCase(),
  )
  if (!known && classified.includes(repository) && date === dateIn(0)) {
    return json(200, {
      repositories: 1,
      history: true,
      status: null,
      monitoring: null,
      policies: [{ ...reportPolicy, classes: classesOf(repository) }],
      sets: [],
    })
  }
  const empty = {
    history: false,
    status: null,
    monitoring: null,
    policies: [],
    sets: [],
  }
  if (!known) {
    return json(200, { repositories: 0, ...empty })
  }
  if (Date.parse(date) + day <= historyStart(known)) {
    return json(200, { repositories: 1, ...empty })
  }
  return json(200, {
    repositories: 1,
    history: true,
    status: { state: 'overdue', verdict: 'FAIL', step: 2 },
    monitoring: known.endsWith('policy-lenient')
      ? { mode: 'lenient', note: `Migration under way ${markup}` }
      : null,
    policies: [{ ...reportPolicy, classes: ['services', `class ${markup}`] }],
    sets: [
      {
        set: reportRuleSet,
        minimum_version: '1.0',
        stage_date: dateIn(-40),
        policy: reportPolicy,
        assignment: 0,
        waiver: null,
        outcome: 'met',
      },
      {
        set: releaseSet,
        minimum_version: '2.1',
        stage_date: dateIn(-10),
        policy: reportPolicy,
        assignment: 1,
        waiver: {
          reason: `Release tooling migrates ${markup}`,
          expires: dateIn(20),
        },
        outcome: 'waived',
      },
      {
        set: securitySet,
        minimum_version: '1.3',
        stage_date: dateIn(-5),
        policy: reportPolicy,
        assignment: 2,
        waiver: null,
        outcome: 'failing',
      },
      {
        set: identity('sets/docs', 'docs'),
        minimum_version: '1.0',
        stage_date: dateIn(-1),
        policy: reportPolicy,
        assignment: 3,
        waiver: null,
        outcome: null,
      },
    ],
  })
}

/** What applied to a page history repository at the end of a day, from the same intervals as its history. */
function pageDay(repository, date) {
  const end = Date.parse(date) + day
  if (end <= historyStart(repository)) {
    return {
      repositories: 1,
      history: false,
      status: null,
      monitoring: null,
      policies: [],
      sets: [],
    }
  }
  const covers = (entry) =>
    Date.parse(entry.start) < end &&
    (entry.end === null || Date.parse(entry.end) >= end)
  const intervals = pageIntervals(repository)
  const required = (requiredSetFixtures[repository] ?? []).filter(
    (entry) => entry.minimum && entry.outcome,
  )
  const sets = required.map(({ set, minimum }, assignment) => ({
    set,
    minimum_version: minimum.version,
    stage_date:
      minimum.date <= date ? minimum.date : dateOf(historyStart(repository)),
    policy: minimum.policy,
    assignment,
    waiver: null,
    outcome:
      intervals.find((entry) => matches(entry.set, set) && covers(entry))
        ?.outcome ?? null,
  }))
  const legacy = intervals.find(
    (entry) => matches(entry.set, legacySet) && covers(entry),
  )
  if (legacy) {
    sets.push({
      ...sets[0],
      set: legacySet,
      assignment: sets.length,
      outcome: legacy.outcome,
    })
  }
  const exemption = pageExemptions.find(
    (entry) => entry.repository === repository && covers(entry),
  )
  const seed = hash(repository)
  const week = Math.floor((Date.parse(date) - startOfToday()) / day / 7)
  const state = states[(seed + week) % states.length]
  return {
    repositories: 1,
    history: true,
    status: {
      state,
      verdict: state === 'current' ? 'PASS' : null,
      step: state === 'overdue' ? 1 : null,
    },
    monitoring: exemption
      ? { mode: exemption.kind, note: exemption.note }
      : null,
    policies: [
      ...new Map(
        sets.map(({ policy }) => [
          `${policy.source} ${policy.path} ${policy.ref}`,
          { ...policy, classes: classesOf(repository) },
        ]),
      ).values(),
    ],
    sets,
  }
}

function scopedReport(params, answer, extraKeys = []) {
  const scope = reportScope(params, ['from', 'to', ...extraKeys])
  const period = reportPeriod(params)
  return scope && period
    ? json(200, answer(scope, period))
    : code(400, 'invalid_query')
}

/** The newest run of a repository in the attestation fixtures, or a run of the day that the fixtures do not hold. */
const latestRun = (repository, date) =>
  history.find((entry) => entry.repository === repository)?.id ??
  uuid(hash(`${repository}${date}`))

const hookReports = createHookReports({
  historyStart,
  periodDates,
  hash,
  recordedSince,
  latestRun,
})

const ruleFailureKeys = {
  required: ['rule_source', 'rule_path', 'rule_id', 'from', 'to'],
  optional: ['rule_version', 'execution_point'],
}

/** The ledger takes each parameter once, the rule and the period always, and rejects any other parameter. */
function ruleFailures(params) {
  const keys = [...params.keys()]
  const known = [...ruleFailureKeys.required, ...ruleFailureKeys.optional]
  const period = reportPeriod(params)
  if (
    !period ||
    keys.length !== new Set(keys).size ||
    keys.some((key) => !known.includes(key)) ||
    ruleFailureKeys.required.some((key) => !params.get(key)) ||
    ruleFailureKeys.optional.some((key) => params.has(key) && !params.get(key))
  ) {
    return code(400, 'invalid_query')
  }
  const scope = { repositories: selectedRepositories({ all: 'true' }) }
  return json(200, hookReports.ruleFailures(scope, period, params))
}

const ruleSelectionKeys = [
  'rule_source',
  'rule_path',
  'rule_id',
  'rule_version',
  'execution_point',
]

/** The ledger takes all five rule parameters or none, and a rule ID and execution point that are not empty. */
/** The ledger ranks by failures or by errors, and rejects any other or a repeated rank. */
function rankValid(params) {
  const ranks = params.getAll('rank')
  return (
    ranks.length === 0 ||
    (ranks.length === 1 && ['failures', 'errors'].includes(ranks[0]))
  )
}

function ruleSelectionValid(params) {
  const given = ruleSelectionKeys.filter((key) => params.has(key))
  return (
    given.length === 0 ||
    (given.length === ruleSelectionKeys.length &&
      Boolean(params.get('rule_id')) &&
      Boolean(params.get('execution_point')))
  )
}

export const reportRoutes = new Map([
  [
    '/v1/reports/compliance',
    ({ searchParams }) =>
      searchParams.get('preview') === 'trend-error'
        ? expectedError(503, 'ledger_unavailable', 'Trend error')
        : scopedReport(searchParams, complianceReport),
  ],
  [
    '/v1/reports/violations',
    ({ searchParams }) => {
      const requested = violationOutcomes(searchParams)
      if (requested === undefined) {
        return code(400, 'invalid_query')
      }
      const failing = [
        ...acmeViolations,
        ...fleetViolations,
        ...pageViolations.filter((entry) => entry.outcome === 'failing'),
      ]
      return scopedReport(
        searchParams,
        (scope, period) => ({
          repositories: scope.repositories.length,
          recorded_since: recordedSince(scope.repositories),
          violations: inScope(
            {
              all: () => [
                ...acmeViolations.map((entry) => ({
                  ...entry,
                  outcome: 'failing',
                })),
                ...pageViolations,
              ],
              unmet: () => [
                ...acmeFailingStated(),
                ...acmeOtherUnmet,
                ...pageViolations.filter((entry) =>
                  reportedUnmet.has(entry.outcome),
                ),
              ],
              failing: () => failing,
            }[requested](),
            scope,
            period,
          ),
        }),
        ['outcomes'],
      )
    },
  ],
  [
    '/v1/reports/exemptions',
    ({ searchParams }) =>
      scopedReport(searchParams, (scope, period) => ({
        repositories: scope.repositories.length,
        recorded_since: recordedSince(scope.repositories),
        exemptions: inScope(
          [...acmeExemptions, ...fleetExemptions, ...pageExemptions],
          scope,
          period,
        ),
      })),
  ],
  [
    '/v1/reports/rule-effectiveness',
    ({ searchParams }) =>
      ruleSelectionValid(searchParams) && rankValid(searchParams)
        ? scopedReport(
            searchParams,
            (scope, period) =>
              hookReports.ruleEffectiveness(scope, period, searchParams),
            [...ruleSelectionKeys, 'rank'],
          )
        : code(400, 'invalid_query'),
  ],
  ['/v1/rules/failures', ({ searchParams }) => ruleFailures(searchParams)],
  [
    '/v1/reports/hook-friction',
    ({ searchParams }) => scopedReport(searchParams, hookReports.friction),
  ],
  [
    '/v1/reports/hook-coverage',
    ({ searchParams }) => scopedReport(searchParams, hookReports.coverage),
  ],
  [
    '/v1/reports/point-in-time',
    ({ searchParams }) =>
      withCheckInForce(pointInTime(searchParams), searchParams),
  ],
  ['/v1/reports/releases', ({ searchParams }) => releasesReport(searchParams)],
  [
    '/v1/reports/state-changes',
    ({ searchParams }) => {
      const scope = reportScope(searchParams, ['from', 'to'])
      return scope?.partial
        ? code(400, 'invalid_query')
        : scopedReport(searchParams, stateChanges)
    },
  ],
])

const releaseRepositories = [
  ...new Set(releaseFacts.map((fact) => fact.repository)),
]

/** The repositories with releases in a scope of the releases read; a policy or Rule Set scope is rejected. */
function releaseScope(params) {
  const scope = reportScope(params, ['from', 'to'])
  if (scope === undefined || scope.partial) {
    return
  }
  const repository = params.get('repository')
  if (repository !== null) {
    return releaseRepositories.filter(
      (candidate) => candidate.toLowerCase() === repository.toLowerCase(),
    )
  }
  let repositories = releaseRepositories
  if (params.has('owner')) {
    const prefix = `${params.get('host')}/${params.get('owner')}/`
    repositories = repositories.filter((candidate) =>
      candidate.startsWith(prefix),
    )
  }
  return ['mine', 'class_id', 'property'].some((key) => params.has(key))
    ? repositories.filter((candidate) => scope.repositories.includes(candidate))
    : repositories
}

/** The releases the scope received in the period, newest first, at most 500, each with its verdict. */
function releasesReport(params) {
  const repositories = releaseScope(params)
  const period = reportPeriod(params)
  if (repositories === undefined || period === undefined) {
    return code(400, 'invalid_query')
  }
  const received = releaseFacts.filter((fact) => {
    const date = fact.received_at.slice(0, 10)
    return (
      repositories.includes(fact.repository) &&
      date >= period.from &&
      date <= period.to
    )
  })
  return json(200, {
    total: received.length,
    entries: received.slice(0, 500).map(({ evidence: _evidence, ...fact }) => ({
      ...fact,
      verdict: verdictOf(fact),
    })),
  })
}

/** The repository page with a page history, as of a day: one with outcomes, one with a CI run in force and one before the history. */
export const historyDays = {
  recorded: dateIn(-45),
  // The day after the newest CI run of the repository: the run in force then is an older one.
  withRun: dateOf(
    Math.max(
      ...history
        .filter(
          (entry) =>
            entry.repository === historyRepository &&
            entry.execution_points.includes('check'),
        )
        .map((entry) => Date.parse(entry.received_at)),
    ) + day,
  ),
  beforeHistory: dateIn(-pageHistories[historyRepository] - 10),
}

export const reportFixtureCounts = {
  acmeRepositories: acmeRepositories.length,
  policyRepositories: acmeRepositories.length + fleetRepositories.length,
  acmeViolations: acmeViolations.length,
  policyViolations: acmeViolations.length + fleetViolations.length,
  acmeExemptions: acmeExemptions.length,
}
