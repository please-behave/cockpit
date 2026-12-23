import { identity, rules } from './rules.mjs'
import {
  attestationFilters,
  code,
  firstCharacter,
  json,
  limitFrom,
  longName,
  longOwner,
  markup,
  matchesFilters,
  runsUpTo,
  sha,
  uuid,
  uuidPattern,
  validFilterValues,
} from './base.mjs'

function result(
  id,
  kind,
  status,
  ruleIdentity,
  verification = { status: 'verified' },
) {
  const registration =
    ruleIdentity &&
    rules
      .flat()
      .find(
        (candidate) =>
          candidate.source === ruleIdentity.source &&
          candidate.path === ruleIdentity.path &&
          candidate.id === ruleIdentity.id &&
          candidate.version === ruleIdentity.version,
      )
  return {
    id,
    kind,
    status,
    verification,
    ...(ruleIdentity ? { rule: ruleIdentity } : {}),
    ...(registration?.name ? { name: registration.name } : {}),
    ...(registration?.description
      ? { description: registration.description }
      : {}),
  }
}

const verifiedResults = [
  result(
    'run-1',
    'check',
    'PASS',
    identity('checks/license', 'license-file', '2.0'),
  ),
  result(
    'run-2',
    'check',
    'PASS',
    identity('checks/security', 'no-secrets', '1.0'),
  ),
  result(
    'run-3',
    'review',
    'PASS',
    identity('reviews/design', 'design-review', '2.0'),
  ),
]

const mismatchedResult = result(
  'run-5',
  'check',
  'PASS',
  identity('checks/license', 'license-file', '1.0'),
  { status: 'unverified', reason: 'mismatch' },
)

const mixedResults = [
  result(
    'run-1',
    'check',
    'FAIL',
    identity('checks/license', 'license-file', '2.0'),
  ),
  result(
    'run-2',
    'check',
    'WARN',
    identity('checks/security', 'no-secrets', '1.0'),
  ),
  result(
    'run-3',
    'review',
    'NOT_RUN',
    identity('reviews/design', 'design-review', '2.0'),
  ),
  result(
    'run-4',
    'review',
    'PASS',
    identity('reviews/docs', 'docs-review', '1.0'),
  ),
  mismatchedResult,
  result(
    'run-6',
    'check',
    'PASS',
    {
      source: 'github.com/acme/widget',
      path: 'checks/unknown',
      id: 'unregistered-rule',
    },
    { status: 'unverified', reason: 'unregistered' },
  ),
  result('run-7', 'integrity', 'PASS', undefined, {
    status: 'unverified',
    reason: 'unregistered',
  }),
  result(
    'run-8',
    'check',
    'PASS',
    identity(
      'checks/long',
      'rule-with-a-very-long-identifier-that-needs-to-wrap-on-narrow-screens',
      '1.0',
    ),
  ),
  result('run-9', 'check', 'PASS', identity('checks/markup', 'markup', '1.0')),
]

const errorResults = [
  result(
    'run-1',
    'check',
    'ERROR',
    identity('checks/security', 'no-secrets', '1.0'),
  ),
  result(
    'run-2',
    'review',
    'NOT_RUN',
    identity('reviews/design', 'design-review', '2.0'),
  ),
  result(
    'run-3',
    'check',
    'FAIL',
    identity('checks/license', 'license-file', '2.0'),
  ),
  result('run-4', 'check', 'WARN', identity('checks/markup', 'markup', '1.0')),
  result(
    'run-5',
    'review',
    'PASS',
    identity('reviews/docs', 'docs-review', '1.0'),
  ),
]

const scrollableResults = Array.from({ length: 36 }, (_, index) => ({
  ...(index === 34
    ? mismatchedResult
    : verifiedResults[index % verifiedResults.length]),
  ...(index % 7 === 0 ? { status: 'WARN' } : {}),
  id: `scroll-result-${index + 1}`,
}))

const newest = [
  ['acme/widget', ['deploy'], 'FAIL', mixedResults, '9'],
  ['acme/widget', ['build'], 'PASS', verifiedResults, '8'],
  ['acme/widget', ['release', 'deploy'], 'PASS', verifiedResults, '7'],
  ['acme/gadget', [], 'ERROR', errorResults, '6'],
  [
    'acme/widget',
    ['pre-commit'],
    'FAIL',
    mixedResults,
    undefined,
    { sender: 'MacBook', agent: 'Claude', linkedCommit: sha('e') },
  ],
  [
    'acme/widget',
    ['pre-push'],
    'PASS',
    verifiedResults,
    'd',
    { sender: 'MacBook' },
  ],
  [
    'acme/return-navigation',
    ['pre-push', 'commit-msg'],
    'FAIL',
    mixedResults,
    'e',
    {
      sender: 'workstation-ben',
      agent: 'agent-reported-with-a-long-name-that-has-to-wrap-in-narrow-cells',
    },
  ],
  [
    'acme/widget',
    ['commit-msg'],
    'PASS',
    verifiedResults.slice(0, 1),
    undefined,
    { sender: markup, agent: markup },
  ],
  ...['JDK 17', 'JDK 21', 'JDK 25'].map((context) => [
    'acme/widget',
    ['release'],
    'PASS',
    verifiedResults.slice(0, 1),
    '7',
    { context },
  ]),
  ['acme/single', ['deploy'], 'PASS', verifiedResults.slice(0, 1), '5'],
  ['acme/empty', ['deploy'], 'PASS', [], '4'],
  [
    `${longOwner}/${longName}`,
    ['a-very-long-execution-point-name-that-needs-to-wrap'],
    'FAIL',
    mixedResults,
    '3',
  ],
  [`<b>${markup}</b>/${markup}`, [markup], 'PASS', verifiedResults, '2'],
  ['gitlab.com/acme/elsewhere', ['deploy'], 'PASS', verifiedResults, '1'],
  ['acme/return-navigation', ['check'], 'PASS', scrollableResults, 'b'],
  ...['PASS', 'PASS', 'PASS', 'FAIL'].map((overall) => [
    'acme/recovered',
    ['check'],
    overall,
    overall === 'PASS' ? verifiedResults : mixedResults,
    'f',
  ]),
  [`${longOwner}/fact-strip`, ['check'], 'PASS', verifiedResults, 'c'],
].map(([repository, points, overall, results, digit, reported], index) => ({
  repository:
    repository.includes('/') && repository.split('/').length === 2
      ? `github.com/${repository}`
      : repository,
  points,
  overall,
  results,
  commit: digit && sha(digit).replace(firstCharacter, 'a'),
  ...reported,
  minutesAgo: 5 + index,
}))

/**
 * How the gateway authenticated a run: CI runs by OIDC, local runs by API key, unless the entry states
 * it, as null for a run stored before the ledger recorded it or as undefined for a response without it.
 */
function authMethodOf(entry) {
  if ('authMethod' in entry) {
    return entry.authMethod
  }
  return (entry.sender ?? 'ci@example.com') === 'ci@example.com'
    ? 'github_oidc'
    : 'api_key'
}

function summarize(entry, id, receivedAt) {
  const count = (status) =>
    entry.results.filter((item) => item.status === status).length
  const authMethod = authMethodOf(entry)
  return {
    id,
    received_at: new Date(receivedAt).toISOString(),
    sender: entry.sender ?? 'ci@example.com',
    ...(authMethod !== undefined && { auth_method: authMethod }),
    repository: entry.repository,
    ...(entry.commit && { commit: entry.commit }),
    ...(entry.linkedCommit && { linked_commit: entry.linkedCommit }),
    ...(entry.agent && { agent: entry.agent }),
    ...(entry.context && { context: entry.context }),
    execution_points: entry.points,
    overall: entry.overall,
    warn_count: count('WARN'),
    not_run_count: count('NOT_RUN'),
    result_count: entry.results.length,
  }
}

export const history = []

export const details = new Map()

/** A CI run authenticated by OIDC links its CI log on GitHub; other runs carry no address. */
function detailOf(summary, results) {
  const [host, owner, name] = summary.repository.split('/')
  const linked =
    summary.auth_method === 'github_oidc' &&
    summary.execution_points.includes('check') &&
    host === 'github.com'
  return {
    ...summary,
    ...(linked && {
      ci_run_url: `https://github.com/${owner}/${name}/actions/runs/${Number.parseInt(summary.id.slice(-6), 16)}`,
    }),
    results,
  }
}

/** The CI run that only the entry of a repository in the overview names, without rule results. */
export const latestCheckDetail = ({ repository, latest_check: check }) =>
  detailOf(
    summarize(
      {
        repository,
        points: ['check'],
        overall: check.overall,
        commit: check.commit,
        results: [],
      },
      check.id,
      check.received_at,
    ),
    [],
  )

export const total = 130

const storedBeforeAuthentication = 30

for (let number = total; number >= 1; number -= 1) {
  const latestIndex = total - number
  const entry =
    latestIndex < newest.length
      ? newest[latestIndex]
      : {
          ...newest[number % newest.length],
          minutesAgo: latestIndex * 20,
          // The oldest runs were stored before the ledger recorded the authentication.
          ...(number <= storedBeforeAuthentication && { authMethod: null }),
        }
  const summary = summarize(
    entry,
    uuid(number),
    runsUpTo - entry.minutesAgo * 60_000,
  )
  // Exercise precision beyond milliseconds in the exact timestamp tooltip.
  if (number === total) {
    summary.received_at = summary.received_at.replace(/Z$/u, '123Z')
  }
  history.push(summary)
  details.set(summary.id, detailOf(summary, entry.results))
}

// Older than every generated history entry, so appending keeps the newest-first order.
export const pointRepository = 'github.com/acme/hook-drift'

const day = 24 * 60

const pointRuns = [
  [['pre-push', 'build'], 'PASS', 3 * day, { context: 'Linux' }],
  [['build'], 'FAIL', 3 * day + 30, { context: 'macOS', sender: 'MacBook' }],
  [['check'], 'PASS', 3 * day + 60, {}],
  [[], 'ERROR', 4 * day, {}],
  [
    ['pre-commit'],
    'PASS',
    26 * day,
    { sender: 'MacBook', agent: 'Claude', linkedCommit: sha('7') },
  ],
  [['pre-commit'], 'FAIL', 27 * day, { sender: 'workstation-ben' }],
  // A checkpoint that stopped reporting more than 30 days ago.
  [['deploy'], 'PASS', 45 * day, {}],
]

pointRuns.forEach(([points, overall, minutesAgo, reported], index) => {
  const entry = {
    repository: pointRepository,
    points,
    overall,
    results: overall === 'PASS' ? verifiedResults : mixedResults,
    commit: points.includes('pre-commit') ? undefined : sha(String(index + 1)),
    // Older than every other run: read before the ledger returned the authentication at all.
    authMethod: undefined,
    ...reported,
  }
  // Below every generated identifier, in the same newest-first order.
  const id = `00000000-0000-4000-7fff-${(4095 - index).toString(16).padStart(12, '0')}`
  const summary = summarize(entry, id, runsUpTo - minutesAgo * 60_000)
  history.push(summary)
  details.set(id, detailOf(summary, entry.results))
})

// A repository that was never set up but has a local run; it stays out of the shared history.
export const hookOnlyRepository = 'github.com/acme/hooks-only'

export const hookOnlyRuns = [
  summarize(
    {
      repository: hookOnlyRepository,
      points: ['pre-push'],
      overall: 'PASS',
      results: verifiedResults,
      commit: sha('9'),
      sender: 'MacBook',
    },
    '00000000-0000-4000-7ffe-000000000001',
    runsUpTo - 90 * 60_000,
  ),
]

details.set(hookOnlyRuns[0].id, detailOf(hookOnlyRuns[0], verifiedResults))

const absentFirst = (left, right) => {
  if (left === right) {
    return 0
  }
  if (left === undefined) {
    return -1
  }
  return right === undefined || left > right ? 1 : -1
}

export function newestByPoint(params, entries = history) {
  const repository = params.get('repository')
  if (params.size !== 1 || !repository || repository.includes('\0')) {
    return code(400, 'invalid_query')
  }
  const combinations = new Map()
  for (const summary of entries) {
    if (summary.repository !== repository) {
      continue
    }
    const points = summary.execution_points
    for (const point of points.length > 0 ? points : [undefined]) {
      const key = JSON.stringify([point ?? null, summary.context ?? null])
      if (!combinations.has(key)) {
        combinations.set(key, {
          ...summary,
          ...(point !== undefined && { execution_point: point }),
        })
      }
    }
  }
  return json(
    200,
    [...combinations.values()].sort(
      (left, right) =>
        absentFirst(left.execution_point, right.execution_point) ||
        absentFirst(left.context, right.context),
    ),
  )
}

export const commitRepository = 'github.com/acme/widget'

export const commitId = sha('e')

const fullCommitId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu

const directCommitEntry = {
  repository: commitRepository,
  commit: commitId,
  points: ['check'],
  overall: 'PASS',
  results: verifiedResults,
}

const directCommitAttestation = summarize(
  directCommitEntry,
  uuid(total + 1),
  runsUpTo,
)

details.set(
  directCommitAttestation.id,
  detailOf(directCommitAttestation, directCommitEntry.results),
)

export const verificationCommitId = sha('d')

const verificationCommitEntry = {
  repository: commitRepository,
  commit: verificationCommitId,
  points: ['check'],
  overall: 'PASS',
  results: [
    verifiedResults[0],
    mismatchedResult,
    result(
      'run-6',
      'check',
      'PASS',
      {
        source: commitRepository,
        path: 'checks/unknown',
        id: 'unregistered-rule',
      },
      { status: 'unverified', reason: 'unregistered' },
    ),
  ],
}

const verificationCommitAttestation = summarize(
  verificationCommitEntry,
  uuid(total + 2),
  runsUpTo,
)

details.set(
  verificationCommitAttestation.id,
  detailOf(verificationCommitAttestation, verificationCommitEntry.results),
)

/** Unverified results of both reasons for rules of the security set, and one for a local rule. */
const unverifiedResults = [
  result(
    'run-1',
    'check',
    'PASS',
    identity('checks/license', 'license-file', '2.0'),
    { status: 'unverified', reason: 'mismatch' },
  ),
  result(
    'run-2',
    'check',
    'PASS',
    identity('checks/security', 'no-secrets', '1.0'),
    { status: 'unverified', reason: 'unregistered' },
  ),
]

const unverifiedLocalResult = result(
  'run-3',
  'check',
  'PASS',
  { source: commitRepository, path: 'checks/unknown', id: 'unregistered-rule' },
  { status: 'unverified', reason: 'unregistered' },
)

const [unverifiedRun, unverifiedLocalRun] = [
  [...unverifiedResults, unverifiedLocalResult],
  [verifiedResults[0], unverifiedLocalResult],
].map((results, index) => {
  const entry = {
    repository: commitRepository,
    points: ['check'],
    overall: 'PASS',
    results,
  }
  const run = summarize(entry, uuid(total + 3 + index), runsUpTo)
  details.set(run.id, detailOf(run, results))
  return run
})

export const unverifiedRunId = unverifiedRun.id
export const unverifiedLocalRunId = unverifiedLocalRun.id

// A commit pushed twice: the newest push carries the pre-push run and failed local runs, the older one
// has no pre-push run, was truncated and updated a second reference whose tip has no check yet.
export const pushCommitId = `c0ffee${'0'.repeat(34)}`

export const pushedCommit = (prefix) =>
  `${prefix}${'1'.repeat(40 - prefix.length)}`

const pushTipEntry = {
  repository: commitRepository,
  commit: pushCommitId,
  points: ['check'],
  overall: 'PASS',
  results: verifiedResults,
}

const pushTipAttestation = summarize(pushTipEntry, uuid(10_001), runsUpTo)

const prePushEntry = {
  repository: commitRepository,
  commit: pushCommitId,
  points: ['pre-push'],
  overall: 'PASS',
  results: verifiedResults.slice(0, 1),
  sender: 'MacBook',
}

const prePushAttestation = summarize(
  prePushEntry,
  uuid(10_002),
  runsUpTo - 60 * 60 * 1000,
)

for (const [attestation, entry] of [
  [pushTipAttestation, pushTipEntry],
  [prePushAttestation, prePushEntry],
]) {
  details.set(attestation.id, detailOf(attestation, entry.results))
}

// The release commit of the release repository, a commit with local runs only and one with more runs
// than the commit read returns.
// Release 2.0 of the release repository was built from it.
export const deliveredCommitId = `${sha('c').slice(0, -2)}01`
export const localOnlyCommitId = sha('9')
export const busyCommitId = sha('8')
// A release commit whose CI run is older than the newest runs that the commit read returns.
export const crowdedReleaseRepository = 'github.com/acme/crowded-release'
export const crowdedCommitId = sha('7')

// Runs before the push and in CI that disagree about some rules, and two runs before the commit.
export const matrixCommitId = sha('6')

const [licensePassed, secretsPassed, designPassed] = verifiedResults
const docsPassed = mixedResults[3]

const matrixRuns = [
  [
    ['check'],
    'FAIL',
    [
      licensePassed,
      { ...secretsPassed, status: 'FAIL' },
      designPassed,
      docsPassed,
      mismatchedResult,
    ],
  ],
  [['pre-push'], 'FAIL', [{ ...licensePassed, status: 'FAIL' }, secretsPassed]],
  [['pre-commit'], 'PASS', [licensePassed, secretsPassed, mismatchedResult]],
  [['pre-commit'], 'FAIL', [{ ...licensePassed, status: 'FAIL' }]],
].map(([points, overall, results]) => ({
  repository: commitRepository,
  commit: matrixCommitId,
  points,
  overall,
  results,
  ...(points[0] !== 'check' && { sender: 'MacBook' }),
}))

const commitRuns = [
  {
    repository: 'github.com/acme/return-navigation',
    commit: deliveredCommitId,
    points: ['check'],
    overall: 'PASS',
    results: verifiedResults,
  },
  {
    repository: 'github.com/acme/return-navigation',
    commit: deliveredCommitId,
    points: ['pre-push'],
    overall: 'FAIL',
    results: [{ ...verifiedResults[0], status: 'FAIL' }],
    sender: 'MacBook',
  },
  {
    repository: commitRepository,
    commit: localOnlyCommitId,
    points: ['pre-commit'],
    overall: 'PASS',
    results: verifiedResults.slice(0, 1),
    sender: 'MacBook',
  },
  ...Array.from({ length: 105 }, (_, index) => ({
    repository: commitRepository,
    commit: busyCommitId,
    points: [index % 5 === 0 ? 'check' : 'pre-commit'],
    overall: index % 7 === 0 ? 'FAIL' : 'PASS',
    results: verifiedResults.slice(0, 1),
    sender: index % 5 === 0 ? 'ci@example.com' : 'MacBook',
  })),
  ...Array.from({ length: 100 }, () => ({
    repository: crowdedReleaseRepository,
    commit: crowdedCommitId,
    points: ['pre-commit'],
    overall: 'PASS',
    results: verifiedResults.slice(0, 1),
    sender: 'MacBook',
  })),
  {
    repository: crowdedReleaseRepository,
    commit: crowdedCommitId,
    points: ['check'],
    overall: 'FAIL',
    results: [{ ...verifiedResults[0], status: 'FAIL' }],
  },
  ...matrixRuns,
].map((entry, index) => {
  const attestation = summarize(
    entry,
    uuid(10_100 + index),
    runsUpTo - (index + 1) * 60_000,
  )
  details.set(attestation.id, detailOf(attestation, entry.results))
  return attestation
})

const commitCheckRuns = (repository, commit) =>
  [...commitRuns, ...releaseRuns].filter(
    (run) =>
      run.repository === repository &&
      run.commit === commit &&
      run.execution_points.includes('check'),
  )

/** The CI runs that evidence releases whose commit has no CI run among the other fixtures. */
const releaseRuns = []

/**
 * The CI run that evidences a release: the newest CI run of the release commit. A commit without a CI
 * run among the fixtures gets one with the outcome of the release evidence.
 */
export function evidenceRun(release) {
  const { repository, commit, evidence, received_at } = release
  const [latestCheck] = commitCheckRuns(repository, commit)
  if (latestCheck) {
    return latestCheck.id
  }
  const entry = {
    repository,
    commit,
    points: ['check'],
    overall: evidence.overall,
    results:
      repository === 'github.com/acme/unverified-baseline'
        ? unverifiedResults
        : [{ ...verifiedResults[0], status: evidence.overall }],
  }
  const run = summarize(
    entry,
    uuid(20_000 + releaseRuns.length),
    Date.parse(received_at) - 60_000,
  )
  details.set(run.id, detailOf(run, entry.results))
  releaseRuns.push(run)
  return run.id
}

const pushRecords = [
  {
    received_at: new Date(runsUpTo - 60 * 60 * 1000).toISOString(),
    sender: 'MacBook',
    truncated: false,
    pre_push: {
      id: prePushAttestation.id,
      execution_points: prePushAttestation.execution_points,
      overall: prePushAttestation.overall,
    },
    ref_updates: [
      {
        ref: 'refs/heads/main',
        old: sha('9'),
        new: pushCommitId,
        check: { id: pushTipAttestation.id, overall: 'PASS' },
      },
    ],
    commits: [
      {
        commit: pushedCommit('a1'),
        runs: [
          { execution_point: 'commit-msg', count: 1, not_passed: 0 },
          { execution_point: 'pre-commit', count: 3, not_passed: 2 },
        ],
      },
      {
        commit: pushedCommit('b2'),
        runs: [{ execution_point: 'pre-commit', count: 1, not_passed: 1 }],
      },
      { commit: pushedCommit('c3'), runs: [] },
      {
        commit: pushCommitId,
        runs: [
          { execution_point: 'commit-msg', count: 1, not_passed: 0 },
          { execution_point: 'pre-commit', count: 1, not_passed: 0 },
        ],
      },
    ],
  },
  {
    received_at: new Date(runsUpTo - 26 * 60 * 60 * 1000).toISOString(),
    sender: 'MacBook',
    truncated: true,
    pre_push: null,
    ref_updates: [
      {
        ref: 'refs/heads/main',
        old: sha('9'),
        new: pushCommitId,
        check: { id: pushTipAttestation.id, overall: 'PASS' },
      },
      {
        ref: 'refs/heads/topic/very-long-branch-name-that-has-to-wrap-on-narrow-screens',
        old: null,
        new: pushedCommit('d4'),
        check: null,
      },
    ],
    commits: [
      {
        commit: pushCommitId,
        runs: [{ execution_point: 'pre-commit', count: 1, not_passed: 1 }],
      },
      { commit: pushedCommit('d4'), runs: [] },
    ],
  },
]

export function commitPushes(params) {
  const repository = params.get('repository')
  const commit = params.get('commit')
  if (
    params.size !== 2 ||
    !repository ||
    repository.includes('\0') ||
    !commit ||
    !fullCommitId.test(commit)
  ) {
    return code(400, 'invalid_query')
  }
  return json(
    200,
    repository.toLowerCase() === commitRepository
      ? pushRecords
          .filter((record) =>
            record.commits.some((entry) => entry.commit === commit),
          )
          .slice(0, 3)
      : [],
  )
}

export function commitDetail(params) {
  const repository = params.get('repository')
  const commit = params.get('commit')
  if (
    params.size !== 2 ||
    !repository ||
    repository.includes('\0') ||
    !commit ||
    !fullCommitId.test(commit)
  ) {
    return code(400, 'invalid_query')
  }
  const matches = [
    directCommitAttestation,
    verificationCommitAttestation,
    pushTipAttestation,
    prePushAttestation,
    ...commitRuns,
    ...releaseRuns,
    ...history,
  ].filter(
    (entry) =>
      entry.repository === repository &&
      (entry.commit === commit || entry.linked_commit === commit),
  )
  return json(
    200,
    matches
      .slice(0, 100)
      .map((entry) => ({ ...entry, results: details.get(entry.id).results })),
  )
}

const latestKeys = new Set()

export const latest = history
  .slice(0, newest.length)
  .filter((summary) => summary.commit)
  .filter((summary) => {
    const key = JSON.stringify([
      summary.repository,
      summary.execution_points,
      summary.context ?? null,
    ])
    return !latestKeys.has(key) && latestKeys.add(key)
  })

const ruleIdentityKeys = ['rule_source', 'rule_path', 'rule_id']
const ruleStatuses = ['PASS', 'FAIL', 'ERROR', 'NOT_RUN', 'WARN']

/** The ledger takes the rule identity whole, version and status only with it, each at most once. */
function ruleFilterValid(params) {
  const named = [...ruleIdentityKeys, 'rule_version', 'rule_status'].filter(
    (key) => params.has(key),
  )
  if (named.length === 0) {
    return true
  }
  return (
    ruleIdentityKeys.every((key) => params.has(key)) &&
    Boolean(params.get('rule_id')) &&
    named.every((key) => params.getAll(key).length === 1) &&
    (!params.has('rule_status') ||
      ruleStatuses.includes(params.get('rule_status')))
  )
}

/** Whether one result of the attestation is of the rule, version and status the query names. */
function matchesRule(summary, params) {
  if (!params.has('rule_id')) {
    return true
  }
  const results = details.get(summary.id)?.results ?? []
  return results.some(
    ({ rule, id, status }) =>
      (rule?.source ?? '') === params.get('rule_source') &&
      (rule?.path ?? '') === params.get('rule_path') &&
      (rule?.id ?? id) === params.get('rule_id') &&
      (!params.has('rule_version') ||
        (rule?.version ?? '') === params.get('rule_version')) &&
      (!params.has('rule_status') || status === params.get('rule_status')),
  )
}

const scopeParameters = ['platform', 'host', 'owner', 'mine', 'from', 'to']

const mineLevels = new Set(['push', 'maintain', 'admin'])

const calendarDay = /^\d{4}-\d{2}-\d{2}$/u

const dayLength = 24 * 60 * 60_000

/** An owner and a period are named whole, as the ledger reads them. */
function scopeValid(params) {
  const owner = ['platform', 'host', 'owner'].map((key) => params.get(key))
  const period = [params.get('from'), params.get('to')]
  return (
    (owner.every((value) => value === null) || owner.every(Boolean)) &&
    (params.get('mine') === null || params.get('mine') === 'true') &&
    (period.every((value) => value === null) ||
      (period.every((value) => calendarDay.test(value ?? '')) &&
        period[0] <= period[1]))
  )
}

/** The fixture runs have a fixed age, so a period keeps those as old as it is long at most. */
function inScopeAndPeriod(params, repositories) {
  const host = params.get('host')
  const prefix = host && `${host}/${params.get('owner')}/`
  const days =
    params.get('from') &&
    (Date.parse(params.get('to')) - Date.parse(params.get('from'))) /
      dayLength +
      1
  const mine =
    params.get('mine') &&
    new Set(
      repositories
        .filter((entry) => mineLevels.has(entry.viewer_permission))
        .map((entry) => entry.repository),
    )
  return (summary) =>
    (!prefix || summary.repository.startsWith(prefix)) &&
    (!days || Date.parse(summary.received_at) >= runsUpTo - days * dayLength) &&
    (!mine || mine.has(summary.repository))
}

/** The runs that match the query, or undefined for a query the ledger rejects. */
function matchingRuns(params, entries, repositories) {
  const repository = params.get('repository')
  const before = params.get('before')
  const single = [
    'limit',
    'before',
    'repository',
    'preview',
    ...scopeParameters,
    ...ruleIdentityKeys,
    'rule_version',
    'rule_status',
  ]
  if (
    !ruleFilterValid(params) ||
    !scopeValid(params) ||
    repository === '' ||
    repository?.includes('\0') ||
    (before !== null && !uuidPattern.test(before)) ||
    [...params.keys()].some(
      (key) =>
        !(single.includes(key) || attestationFilters.includes(key)) ||
        (single.includes(key) && params.getAll(key).length !== 1),
    ) ||
    !attestationFilters.every((key) => validFilterValues(params, key))
  ) {
    return
  }
  const inScope = inScopeAndPeriod(params, repositories)
  return entries.filter(
    (summary) =>
      (before === null || summary.id < before) &&
      (repository === null || summary.repository === repository) &&
      inScope(summary) &&
      matchesFilters(summary, params) &&
      matchesRule(summary, params),
  )
}

export function attestations(params, entries = history, repositories = []) {
  const limit = limitFrom(params)
  const page = matchingRuns(params, entries, repositories)
  if (limit === undefined || page === undefined) {
    return code(400, 'invalid_query')
  }
  return json(200, page.slice(0, limit))
}

export function attestationCount(params, entries = history, repositories = []) {
  const runs = matchingRuns(params, entries, repositories)
  if (
    runs === undefined ||
    ['limit', 'before'].some((key) => params.has(key)) ||
    !params.has('from')
  ) {
    return code(400, 'invalid_query')
  }
  return json(200, { total: runs.length })
}
