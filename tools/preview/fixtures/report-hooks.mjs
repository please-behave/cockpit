import { markup, ruleSource } from './base.mjs'

const day = 86_400_000
const rulesSource = 'github.com/acme/rules'
const points = ['pre-commit', 'pre-push']

/**
 * A repository outside the overview whose commits need two more local runs on every other day, so its
 * runs per commit move by more than half a run while every other scope stays nearly flat.
 */
export const unsteadyRerunsRepository = 'github.com/fleet/service-01'

const catalog = [
  { id: 'license-file', version: '1.1', point: 'pre-commit', failure: 0.2 },
  { id: 'secret-scan', version: '2.0', point: 'pre-push', failure: 0.1 },
  { id: 'format-check', version: '1.0', point: 'pre-commit', failure: 0.35 },
  {
    id: `commit-message ${markup}`,
    version: '0.9',
    point: 'pre-commit',
    failure: 0.05,
  },
  {
    id: 'a-rule-with-an-unreasonably-long-identifier-that-has-to-wrap-on-narrow-screens',
    version: '3.2',
    point: 'pre-push',
    failure: 0.15,
  },
  { id: 'dependency-pins', version: '1.4', point: 'pre-push', failure: 0 },
  { id: 'changelog-entry', version: '1.0', point: 'pre-push', failure: 0 },
  { id: 'no-large-files', version: '1.2', point: 'pre-commit', failure: 0 },
  // Registered rules of the rules fixtures, so the rules page shows their numbers.
  {
    id: 'license-file',
    version: '2.0',
    point: 'pre-commit',
    failure: 0.25,
    errors: 0.4,
    source: ruleSource,
    path: 'checks/license',
  },
  {
    id: 'no-secrets',
    version: '1.0',
    point: 'pre-push',
    failure: 0,
    source: ruleSource,
    path: 'checks/security',
    notRun: 0.3,
  },
  {
    id: 'design-review',
    version: '2.0',
    point: 'pre-push',
    failure: 0.12,
    errors: 1,
    source: ruleSource,
    path: 'reviews/design',
  },
  {
    id: 'versioned-review',
    version: '2.0',
    point: 'pre-push',
    failure: 0.08,
    errors: 0.3,
    source: ruleSource,
    path: 'reviews/versioned',
  },
  {
    id: 'indentation-style',
    version: '2.0',
    point: 'pre-commit',
    failure: 0,
    source: ruleSource,
    path: 'checks/style',
  },
  // A rule that no change triggered: every result is NOT_RUN.
  {
    id: 'markup',
    version: '1.0',
    point: 'pre-push',
    failure: 0,
    source: ruleSource,
    path: 'checks/markup',
    notRun: 1,
  },
  // A result without rule metadata is listed under its result ID.
  {
    id: '6f1c2b9e-0d4a-4c7e-9b1a-2f6d8e3a5c70',
    version: '',
    point: 'pre-commit',
    failure: 0.5,
    bare: true,
  },
]

const ruleOf = ({ id, version, bare, source, path }) => ({
  source: bare ? '' : (source ?? rulesSource),
  path: bare ? '' : (path ?? 'rules'),
  id,
  version,
})

/** A wide scope, all repositories or a policy's, runs the registered rules and rule versions beyond what the ledger returns of a ranking. */
const fleetRules = [
  ...catalog.filter((rule) => rule.source === ruleSource),
  ...Array.from({ length: 130 }, (_, index) => ({
    id: `fleet-rule-${String(index + 1).padStart(3, '0')}`,
    version: `1.${index % 7}`,
    point: points[index % 2],
    failure: 0.4 - (index % 40) / 120,
  })),
]

const registeredRules = catalog.filter((rule) => rule.source === ruleSource)

/** The rules whose local runs a scope reports. */
function rulesOf({ wide, shortRankings }) {
  if (shortRankings) {
    return registeredRules
  }
  return wide ? fleetRules : catalog
}

function createCommits({ historyStart, periodDates, hash }) {
  const weekend = (date) => [0, 6].includes(new Date(date).getUTCDay())

  /** The commits first seen on a day in a repository: none on weekends or before its history. */
  function commitsOf(repository, date) {
    if (weekend(date) || Date.parse(date) + day <= historyStart(repository)) {
      return []
    }
    return Array.from(
      { length: hash(`${repository}${date}`) % 3 },
      (_, index) => {
        const seed = hash(`${repository}${date}${index}`)
        return {
          repository,
          date,
          seed,
          sender: seed % 4 === 0 ? 'ci-bot' : 'ada@example.test',
          agent: [null, 'claude-code', `agent ${markup}`][seed % 3],
          covered: seed % 5 !== 0,
        }
      },
    )
  }

  const allCommits = (scope, period) =>
    periodDates(period).flatMap((date) =>
      scope.repositories.flatMap((repository) => commitsOf(repository, date)),
    )

  return { weekend, allCommits }
}

function createCoverage(allCommits, { periodDates, recordedSince }) {
  const share = (covered, commits) => (commits === 0 ? null : covered / commits)

  function coverage(scope, period) {
    const commits = allCommits(scope, period)
    const count = (list) => list.filter((entry) => entry.covered).length
    const group = (key) => {
      const groups = new Map()
      for (const commit of commits) {
        const name = key(commit)
        groups.set(name, [...(groups.get(name) ?? []), commit])
      }
      return [...groups.values()]
        .map((list) => ({
          commits: list.length,
          covered: count(list),
          share: count(list) / list.length,
          list,
        }))
        .sort(
          (left, right) =>
            left.share - right.share ||
            right.commits - left.commits ||
            left.list[0].repository.localeCompare(right.list[0].repository),
        )
    }
    const ranking = (groups, shape) => ({
      total: groups.length,
      entries: groups.slice(0, 100).map(({ list, ...counts }) => ({
        ...shape(list[0]),
        ...counts,
      })),
    })
    return {
      repositories: scope.repositories.length,
      recorded_since: recordedSince(scope.repositories),
      commits: commits.length,
      covered: count(commits),
      share: share(count(commits), commits.length),
      days: periodDates(period).map((date) => {
        const list = commits.filter((commit) => commit.date === date)
        return {
          date,
          commits: list.length,
          covered: count(list),
          share: share(count(list), list.length),
        }
      }),
      by_repository: ranking(
        group((commit) => commit.repository),
        ({ repository }) => ({ repository }),
      ),
      by_sender: ranking(
        group(
          (commit) => `${commit.repository} ${commit.sender} ${commit.agent}`,
        ),
        ({ repository, sender, agent }) => ({ repository, sender, agent }),
      ),
    }
  }

  return coverage
}

function createFriction(allCommits, { periodDates, recordedSince }) {
  /** Runs at each execution point of a commit: one run, repeated when its seed says so. */
  function runsOf(commit) {
    const unsteady =
      commit.repository === unsteadyRerunsRepository &&
      Date.parse(commit.date) % (2 * day) === 0
        ? 2
        : 0
    return points.flatMap((point, index) => {
      if (index === 1 && commit.seed % 4 === 0) {
        return []
      }
      const runs =
        1 +
        unsteady +
        (commit.seed % (index + 3) === 0 ? 1 + (commit.seed % 3) : 0)
      return [{ point, runs, notPassed: runs - 1 }]
    })
  }

  function pointCounts(commits) {
    return points.flatMap((point) => {
      const withRuns = commits
        .map((commit) => runsOf(commit).find((run) => run.point === point))
        .filter(Boolean)
      if (withRuns.length === 0) {
        return []
      }
      const runs = withRuns.reduce((sum, run) => sum + run.runs, 0)
      const repeats = withRuns.filter((run) => run.runs > 1).length
      return [
        {
          execution_point: point,
          commits_with_runs: withRuns.length,
          commits_with_repeats: repeats,
          runs,
          runs_not_passed: withRuns.reduce(
            (sum, run) => sum + run.notPassed,
            0,
          ),
          mean_runs: runs / withRuns.length,
          repeat_share: repeats / withRuns.length,
        },
      ]
    })
  }

  function friction(scope, period) {
    const commits = allCommits(scope, period)
    const rules = rulesOf(scope)
      .filter((rule) => rule.failure > 0)
      .map((rule, index) => ({
        rule: ruleOf(rule),
        execution_point: rule.point,
        runs_not_passed: Math.max(
          1,
          Math.round(commits.length * rule.failure * 0.3) - index,
        ),
        commits: Math.max(
          1,
          Math.round(commits.length * rule.failure * 0.2) - index,
        ),
      }))
      .filter(() => commits.length > 0)
      .sort(
        (left, right) =>
          right.runs_not_passed - left.runs_not_passed ||
          right.commits - left.commits ||
          left.rule.id.localeCompare(right.rule.id),
      )
    return {
      repositories: scope.repositories.length,
      recorded_since: recordedSince(scope.repositories),
      commits: commits.length,
      points: pointCounts(commits),
      days: periodDates(period).map((date) => {
        const list = commits.filter((commit) => commit.date === date)
        return { date, commits: list.length, points: pointCounts(list) }
      }),
      rules: { total: rules.length, entries: rules.slice(0, 100) },
    }
  }

  return friction
}

/** The runs of a rule version on a day: none on a weekend. */
const dailyRuns = (weekend, hash) => (rule, date) =>
  weekend(date) ? 0 : 3 + (hash(`${rule.id}${rule.version}${date}`) % 6)

/** The rule versions of the rankings that match the rule identity and the optional version and execution point. */
function matchingRules(scope, params) {
  const optional = (key, value) => !params.has(key) || params.get(key) === value
  return (scope.wide ? fleetRules : catalog)
    .map((rule) => ({ ...rule, rule: ruleOf(rule) }))
    .filter(
      ({ rule, point }) =>
        ['source', 'path', 'id'].every(
          (key) => rule[key] === params.get(`rule_${key}`),
        ) &&
        optional('rule_version', rule.version) &&
        optional('execution_point', point),
    )
}

/** Where one rule failed among the visible repositories in the period, from the same daily numbers as the series of the rule effectiveness report. */
function createRuleFailures(
  weekend,
  { historyStart, periodDates, hash, latestRun },
) {
  const runsOnDay = dailyRuns(weekend, hash)
  const results = new Map()
  const resultOf = (repository) => {
    const found = results.get(repository) ?? {
      repository,
      runs: 0,
      failures: 0,
      errors: 0,
    }
    results.set(repository, found)
    return found
  }

  /** The repositories whose history had started on the day, in an order of the rule. */
  const ranIn = (scope, rule, date) =>
    scope.repositories
      .filter((repository) => Date.parse(date) + day > historyStart(repository))
      .sort(
        (left, right) =>
          hash(`${rule.id}${left}`) - hash(`${rule.id}${right}`) ||
          left.localeCompare(right),
      )

  /** Passed runs spread over every repository; the failures of the day go to one of the first fifth. */
  function addDay(rule, date, repositories) {
    const runs = runsOnDay(rule.rule, date)
    const failures = Math.round(runs * rule.failure)
    const errors = Math.round(failures * (rule.errors ?? 0))
    for (let run = 0; run < runs - failures; run += 1) {
      const index = (hash(`${rule.id}${date}`) + run) % repositories.length
      resultOf(repositories[index]).runs += 1
    }
    if (failures === 0) {
      return
    }
    const fifth = Math.max(1, Math.ceil(repositories.length / 5))
    const failing = resultOf(
      repositories[hash(`${rule.id}${rule.version}${date}`) % fifth],
    )
    failing.runs += failures
    failing.failures += failures
    failing.errors += errors
    failing.lastFailure = date
    failing.failedDay = failures > errors ? date : failing.failedDay
  }

  const entryOf = (result) => ({
    repository: result.repository,
    runs: result.runs,
    failures: result.failures,
    errors: result.errors,
    last_failure_at: `${result.lastFailure}T10:00:00Z`,
    failed_attestation: result.failedDay
      ? latestRun(result.repository, result.failedDay)
      : null,
    errored_attestation: result.failedDay
      ? null
      : latestRun(result.repository, result.lastFailure),
  })

  return (scope, period, params) => {
    results.clear()
    for (const rule of matchingRules(scope, params)) {
      for (const date of periodDates(period)) {
        const repositories = ranIn(scope, rule, date)
        if (repositories.length > 0) {
          addDay(rule, date, repositories)
        }
      }
    }
    const failed = [...results.values()]
      .filter((result) => result.failures > 0)
      .map(entryOf)
      .sort(
        (left, right) =>
          right.failures - left.failures ||
          right.last_failure_at.localeCompare(left.last_failure_at) ||
          left.repository.localeCompare(right.repository),
      )
    return {
      repositories: results.size,
      total: failed.length,
      entries: failed.slice(0, 100),
    }
  }
}

function createRuleEffectiveness(
  weekend,
  { historyStart, periodDates, hash, recordedSince },
) {
  /** Rule versions that ran in the scope: all of them from the start of the history on, none before it. */
  function ranOnDay(scope, date) {
    return (
      scope.repositories.length > 0 &&
      scope.repositories.some(
        (repository) => Date.parse(date) + day > historyStart(repository),
      )
    )
  }

  const sameRule = (rule, params) =>
    ['source', 'path', 'id', 'version'].every(
      (key) => rule[key] === params.get(`rule_${key}`),
    ) && params.get('execution_point') !== null

  const runsOnDay = dailyRuns(weekend, hash)

  function ruleEffectiveness(scope, period, params) {
    const dates = periodDates(period).filter((date) => ranOnDay(scope, date))
    const used = (scope.wide ? fleetRules : catalog).map((rule) => ({
      rule: ruleOf(rule),
      point: rule.point,
      failure: rule.failure,
      errorShare: rule.errors ?? 0,
      notRun: rule.notRun ?? 0,
    }))
    const summaries =
      dates.length === 0
        ? []
        : used.map((entry) => {
            const runs = dates.reduce(
              (sum, date) => sum + runsOnDay(entry.rule, date),
              0,
            )
            const failures = Math.floor(runs * entry.failure)
            const lastFailure = [...dates]
              .reverse()
              .find(
                (date, index) =>
                  runsOnDay(entry.rule, date) > 0 && index % 3 === 0,
              )
            const errors = Math.floor(failures * entry.errorShare)
            return { ...entry, runs, failures, errors, lastFailure }
          })
    const byErrors = params.get('rank') === 'errors'
    const failed = summaries
      .filter((entry) => (byErrors ? entry.errors : entry.failures) > 0)
      .sort(
        (left, right) =>
          (byErrors ? right.errors - left.errors : 0) ||
          right.failures - left.failures ||
          right.runs - left.runs ||
          left.rule.id.localeCompare(right.rule.id),
      )
    const never = summaries
      .filter((entry) => entry.failures === 0)
      .sort((left, right) => right.runs - left.runs)
    const selected = [...params.keys()].some((key) => key.startsWith('rule_'))
      ? params
      : undefined
    const series = selected
      ? {
          rule: {
            source: selected.get('rule_source'),
            path: selected.get('rule_path'),
            id: selected.get('rule_id'),
            version: selected.get('rule_version'),
          },
          execution_point: selected.get('execution_point'),
          days: periodDates(period).map((date) => {
            const known = used.find(
              (entry) =>
                sameRule(entry.rule, selected) &&
                entry.point === selected.get('execution_point'),
            )
            const runs =
              known && ranOnDay(scope, date) ? runsOnDay(known.rule, date) : 0
            // Rounded per day, so that a rule with a low failure rate still fails on some days.
            const failures = known ? Math.round(runs * known.failure) : 0
            return {
              date,
              runs,
              not_run: known ? Math.round(runs * known.notRun) : 0,
              failures,
              errors: known ? Math.round(failures * known.errorShare) : 0,
            }
          }),
        }
      : null
    return {
      repositories: scope.repositories.length,
      recorded_since: recordedSince(scope.repositories),
      failed: {
        total: failed.length,
        entries: failed.slice(0, 100).map((entry) => ({
          rule: entry.rule,
          execution_point: entry.point,
          runs: entry.runs,
          failures: entry.failures,
          errors: entry.errors,
          failure_rate: entry.failures / entry.runs,
          last_failure: entry.lastFailure ?? period.to,
        })),
      },
      never_failed: {
        total: never.length,
        entries: never.slice(0, 100).map((entry) => ({
          rule: entry.rule,
          execution_point: entry.point,
          runs: entry.runs,
          not_run: Math.round(entry.runs * entry.notRun),
        })),
      },
      series,
    }
  }

  return ruleEffectiveness
}

/** Hook reports over generated commits: the builders take the helpers of the report fixtures to stay independent of their module. */
export function createHookReports(env) {
  const { weekend, allCommits } = createCommits(env)
  return {
    coverage: createCoverage(allCommits, env),
    friction: createFriction(allCommits, env),
    ruleEffectiveness: createRuleEffectiveness(weekend, env),
    ruleFailures: createRuleFailures(weekend, env),
  }
}
