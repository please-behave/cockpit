import { code, json, markup } from './base.mjs'
import { policySource, requiredSetFixtures } from './policies.mjs'
import { createHookReports } from './report-hooks.mjs'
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

const acmeRepositories = [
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

const historyStart = (repository) =>
  startOfToday() -
  (repository === laterHistory.repository
    ? laterHistory.daysAgo
    : historyDaysAgo) *
    day

function hash(text) {
  let value = 7
  for (const character of text) {
    value = (value * 31 + character.charCodeAt(0)) % 1_000_003
  }
  return value
}

const scopeGroups = [
  ['platform', 'host', 'owner'],
  ['repository'],
  ['policy_source', 'policy_path', 'policy_ref'],
  ['rule_set_source', 'rule_set_path', 'rule_set_id'],
]

const matches = (values, fixture) =>
  Object.entries(fixture).every(([key, value]) => values[key] === value)

/** The repositories in scope, as the ledger checks the query: exactly one scope, or undefined for a rejected one. */
function reportScope(params, periodKeys) {
  const keys = [...params.keys()]
  const named = scopeGroups.filter((candidate) =>
    candidate.some((key) => params.has(key)),
  )
  const [group] = named
  if (
    named.length !== 1 ||
    !group.every((key) => params.get(key)) ||
    keys.length !== new Set(keys).size ||
    keys.some((key) => !group.includes(key) && !periodKeys.includes(key))
  ) {
    return
  }
  const values = Object.fromEntries(group.map((key) => [key, params.get(key)]))
  if (group[0] === 'platform') {
    return matches(values, reportOwner)
      ? { repositories: acmeRepositories }
      : { repositories: [] }
  }
  if (group[0] === 'repository') {
    const repository = [...acmeRepositories, ...fleetRepositories].find(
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
      ? { repositories: [...acmeRepositories, ...fleetRepositories] }
      : { repositories: [] }
  }
  return matches(
    {
      source: values.rule_set_source,
      path: values.rule_set_path,
      id: values.rule_set_id,
    },
    reportRuleSet,
  )
    ? { repositories: acmeRepositories, set: reportRuleSet }
    : { repositories: [] }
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
  }
}

/** The counts of one day: each repository changes state about once a week and has two required Rule Sets. */
function complianceDay(date, repositories, onlySet) {
  const entry = emptyDay(date)
  const time = Date.parse(date)
  const week = Math.floor((time - startOfToday()) / day / 7)
  for (const repository of repositories) {
    if (time + day <= historyStart(repository)) {
      entry.without_history += 1
      continue
    }
    const seed = hash(repository)
    const state = states[(seed + week) % states.length]
    entry.statuses[state] += 1
    if (state === 'current') {
      entry.verdicts[seed % 5 === 0 ? 'fail' : 'pass'] += 1
    }
    for (let set = 0; set < (onlySet ? 1 : 2); set += 1) {
      entry.outcomes[outcomes[(seed + set * 3 + week) % outcomes.length]] += 1
    }
    if (repository.endsWith('policy-lenient')) {
      entry.monitoring.lenient += 1
    }
  }
  return entry
}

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
    days: dates.map((date) =>
      complianceDay(date, scope.repositories, scope.set),
    ),
    owners: [...owners.values()].map(({ owner, repositories }) => ({
      ...owner,
      repositories: repositories.length,
      days: dates.map((date) => complianceDay(date, repositories, scope.set)),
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

function scopedReport(params, answer, extraKeys = []) {
  const scope = reportScope(params, ['from', 'to', ...extraKeys])
  const period = reportPeriod(params)
  return scope && period
    ? json(200, answer(scope, period))
    : code(400, 'invalid_query')
}

const hookReports = createHookReports({ historyStart, periodDates, hash })

const ruleSelectionKeys = [
  'rule_source',
  'rule_path',
  'rule_id',
  'rule_version',
  'execution_point',
]

/** The ledger takes all five rule parameters or none, and a rule ID and execution point that are not empty. */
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
    ({ searchParams }) => scopedReport(searchParams, complianceReport),
  ],
  [
    '/v1/reports/violations',
    ({ searchParams }) =>
      scopedReport(searchParams, (scope, period) => ({
        repositories: scope.repositories.length,
        violations: inScope(
          [...acmeViolations, ...fleetViolations],
          scope,
          period,
        ),
      })),
  ],
  [
    '/v1/reports/exemptions',
    ({ searchParams }) =>
      scopedReport(searchParams, (scope, period) => ({
        repositories: scope.repositories.length,
        exemptions: inScope(
          [...acmeExemptions, ...fleetExemptions],
          scope,
          period,
        ),
      })),
  ],
  [
    '/v1/reports/rule-effectiveness',
    ({ searchParams }) =>
      ruleSelectionValid(searchParams)
        ? scopedReport(
            searchParams,
            (scope, period) =>
              hookReports.ruleEffectiveness(scope, period, searchParams),
            ruleSelectionKeys,
          )
        : code(400, 'invalid_query'),
  ],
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
    ({ searchParams }) => pointInTime(searchParams),
  ],
])

const ownerQuery = (owner) => new URLSearchParams(owner)
const policyQuery = new URLSearchParams({
  policy_source: policySource.source,
  policy_path: policySource.path,
  policy_ref: policySource.ref,
})
const withPeriod = (query, from, to) => {
  const period = new URLSearchParams(query)
  period.set('from', dateIn(from))
  period.set('to', dateIn(to))
  return period
}

/** The rule version at one execution point that the daily chart of the rule effectiveness report shows. */
export const reportedRule = {
  rule_source: 'github.com/acme/rules',
  rule_path: 'rules',
  rule_id: 'format-check',
  rule_version: '1.0',
  execution_point: 'pre-commit',
}
const withRule = (query, rule) => {
  const selected = new URLSearchParams(query)
  for (const [name, value] of Object.entries(rule)) {
    selected.set(name, value)
  }
  return selected
}

/** Report pages of the preview: typical scopes, an invisible scope, a period before the history and a capped list. */
export const reportTargets = {
  compliance: `/reports/compliance?${withPeriod(ownerQuery(reportOwner), -89, 0)}`,
  complianceOwners: `/reports/compliance?${withPeriod(policyQuery, -89, 0)}`,
  complianceBeforeHistory: `/reports/compliance?${withPeriod(ownerQuery(reportOwner), -120, -historyDaysAgo - 1)}`,
  complianceInvisible: `/reports/compliance?${withPeriod(ownerQuery(invisibleOwner), -89, 0)}`,
  violations: `/reports/violations?${withPeriod(ownerQuery(reportOwner), -89, 0)}`,
  violationsCapped: `/reports/violations?${withPeriod(policyQuery, -89, 0)}`,
  exemptions: `/reports/exemptions?${withPeriod(ownerQuery(reportOwner), -89, 0)}`,
  ruleEffectiveness: `/reports/rule-effectiveness?${withPeriod(ownerQuery(reportOwner), -89, 0)}`,
  ruleEffectivenessSelected: `/reports/rule-effectiveness?${withRule(withPeriod(ownerQuery(reportOwner), -89, 0), reportedRule)}`,
  ruleEffectivenessCapped: `/reports/rule-effectiveness?${withPeriod(policyQuery, -89, 0)}`,
  ruleEffectivenessEmpty: `/reports/rule-effectiveness?${withPeriod(ownerQuery(invisibleOwner), -89, 0)}`,
  hookFriction: `/reports/hook-friction?${withPeriod(ownerQuery(reportOwner), -89, 0)}`,
  hookFrictionCapped: `/reports/hook-friction?${withPeriod(policyQuery, -89, 0)}`,
  hookFrictionEmpty: `/reports/hook-friction?${withPeriod(ownerQuery(reportOwner), -120, -historyDaysAgo - 1)}`,
  hookCoverage: `/reports/hook-coverage?${withPeriod(ownerQuery(reportOwner), -89, 0)}`,
  hookCoverageCapped: `/reports/hook-coverage?${withPeriod(policyQuery, -89, 0)}`,
  hookCoverageEmpty: `/reports/hook-coverage?${withPeriod(ownerQuery(reportOwner), -120, -historyDaysAgo - 1)}`,
  pointInTime: `/reports/point-in-time?${new URLSearchParams({ repository: reportRepository, date: dateIn(0) })}`,
  pointInTimeBeforeHistory: `/reports/point-in-time?${new URLSearchParams({ repository: reportRepository, date: dateIn(-historyDaysAgo - 10) })}`,
}

export const reportFixtureCounts = {
  acmeRepositories: acmeRepositories.length,
  policyRepositories: acmeRepositories.length + fleetRepositories.length,
  acmeViolations: acmeViolations.length,
  policyViolations: acmeViolations.length + fleetViolations.length,
  acmeExemptions: acmeExemptions.length,
}
