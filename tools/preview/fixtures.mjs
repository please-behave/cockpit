import { generateVolume, volumeRequest } from './volume.mjs'

const markup = '<img src=x onerror=alert(1)>'
const longOwner =
  'an-organization-with-an-unreasonably-long-name-that-has-to-wrap'
const longName =
  'a-repository-name-that-keeps-going-and-going-until-it-has-to-wrap-on-every-narrow-tile'
const longText =
  'This text is deliberately long so that it has to wrap on narrow screens without breaking the layout. '
    .repeat(6)
    .trim()
const sha = (digit) => digit.repeat(40)
const firstCharacter = /^./u
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu
const attestationRoute = /^\/v1\/attestations\/(?<id>[^/]+)$/u

const ruleSource = 'github.com/please-behave/rules'
const localRuleSource = 'github.com/acme/return-navigation'
const archivedLocalRuleIds = new Set(['retired-local'])

const rules = [
  rule('check', 'checks/license', 'license-file', ['1.0', '1.1', '2.0'], {
    name: 'License file present',
    description: 'The repository contains a license file.',
    knowledge: {
      purpose: 'Make the terms of use of the repository explicit.',
      problem: 'Without a license nobody may legally use the code.',
      conditions: [
        {
          statement: 'A LICENSE file exists in the repository root.',
          rationale: 'Tools look for it there.',
        },
      ],
      out_of_scope: [
        {
          description: 'Compatibility of dependency licenses.',
          owner: 'dependency-licenses',
        },
      ],
      references: ['https://choosealicense.com'],
    },
  }),
  rule(
    'check',
    'checks/security',
    'no-secrets',
    ['1.0'],
    { name: 'No secrets in the repository' },
    [undefined],
  ),
  rule(
    'review',
    'reviews/design',
    'design-review',
    ['1.0', '1.1', '1.2', '2.0'],
    {
      name: 'Design review',
      description:
        'A reviewer judges whether the change fits the architecture.',
      prompt:
        'Review the change for architectural fit.\nName every module that it touches and judge the dependency direction.',
      blocking: true,
      knowledge: {
        purpose: 'Keep the architecture coherent.',
        limitations: ['Only as good as the reviewer.'],
      },
    },
    ['design-review-key', ruleSource, ruleSource, ruleSource],
  ),
  rule('review', 'reviews/docs', 'docs-review', ['1.0'], {
    prompt: 'Is every public change documented?',
    blocking: false,
  }),
  rule(
    'check',
    'checks/long',
    'rule-with-a-very-long-identifier-that-needs-to-wrap-on-narrow-screens',
    ['1.0'],
    {
      name: `Rule with a very long name: ${longText}`,
      description: longText,
    },
  ),
  rule(
    'review',
    `reviews/${longName}`,
    `review-${longName}`,
    ['1.0', '1.1'],
    {
      source: `github.com/${longOwner}/${longName}`,
      name: 'Review with long texts',
      description: longText,
      prompt: `${longText}\n${markup}`,
      blocking: false,
      knowledge: {
        purpose: longText,
        conditions: [
          { statement: longText, rationale: longText },
          { statement: 'Allow conditions without a reason.' },
        ],
        future_field: { text: markup },
      },
    },
    [ruleSource, `github.com/${longOwner}/${longName}`],
  ),
  rule(
    'check',
    'checks/markup',
    'markup',
    ['1.0'],
    {
      name: `<b>${markup}</b>`,
      description: `<script>alert(1)</script> ${markup}`,
      knowledge: {
        purpose: markup,
        conditions: [{ statement: '<b>bold</b>', rationale: markup }],
        references: [`<a href="javascript:alert(1)">${markup}</a>`],
      },
    },
    [markup],
  ),
  rule(
    'review',
    'reviews/versioned',
    'versioned-review',
    ['1.0', '1.2', '2.0'],
    {
      name: 'Versioned review',
      description: 'Review the scope of the change.',
      prompt: `Does the change match its stated scope?\nTreat ${markup} as plain text.`,
      blocking: true,
      knowledge: { purpose: 'Keep the change within its intended scope.' },
    },
  ),
  rule('check', 'checks/style', 'indentation-style', ['1.0', '2.0'], {
    name: 'Indentation style',
    description: 'Checks the indentation of source files.',
  }),
  rule('check', 'checks/retired', 'retired-check', ['1.0'], {
    name: 'Retired check',
    description: 'Belongs to a Rule Set that no repository binds any more.',
  }),
  rule('check', 'checks/sample', 'sample-b', ['1.0'], {
    name: 'Tie at page boundary',
  }),
  rule('check', 'checks/sample', 'sample-a', ['1.0', '2.0'], {
    name: 'tie at page boundary',
  }),
  rule('check', 'checks/sample', 'zebra', ['1.0'], { name: 'Zebra' }),
  ...['github.com/acme/cli', 'github.com/acme/dashboard'].map((source) =>
    rule('check', 'checks/zsh', 'zsh', ['1.0'], {
      source,
      name: 'Zsh syntax',
      description: 'Parse the repository scripts.',
    }),
  ),
  ...Array.from({ length: 90 }, (_, index) => {
    const number = String(index + 1).padStart(2, '0')
    return rule('check', 'checks/sample', `sample-${number}`, ['1.0'], {
      name: `Sample rule ${number}`,
    })
  }),
  rule('check', 'checks/c++&tools', 'encoded-path', ['1.0'], {
    name: 'Rule in a path that needs encoding',
    description: 'Its directory and definition links encode each path segment.',
  }),
  rule('check', 'checks/local', 'navigation-links', ['1.0', '1.1'], {
    source: localRuleSource,
    name: 'Navigation links resolve',
    description: 'Every link of the return navigation reaches a page.',
  }),
  rule('review', 'reviews/local', 'return-flow-review', ['1.0'], {
    source: localRuleSource,
    name: 'Return flow review',
    description: 'A reviewer follows the return flow end to end.',
    prompt: 'Follow the return flow from the first page to the last.',
    blocking: false,
  }),
  rule('check', 'checks/local', 'retired-local', ['1.0'], {
    source: localRuleSource,
    name: 'Retired local check',
    description: 'An archived local rule that its repository page leaves out.',
  }),
  rule('check', 'checks/external', 'external-source', ['1.0'], {
    source: 'gitlab.com/please-behave/rules',
    name: 'Rule from a source outside GitHub',
    description: 'Its repository, path and commit appear without links.',
  }),
  // Registered under the v1 digest: no definition or manifest.
  rule(
    'check',
    'checks/versions',
    'three-part-versions',
    ['1.9.5', '1.10', '1.10.1'],
    {
      name: 'Three-part versions',
      description: 'Versions of two and three parts order numerically.',
    },
  ),
  rule('check', 'checks/registered', 'registered-files', ['1.0', '1.1.0'], {
    name: 'Registered files',
    description:
      'Registered under the v2 digest with its definition and file manifest.',
    definition: {
      name: 'Registered files',
      run: 'cargo clippy --all-targets',
      markup: '<img src=x onerror=alert(1)>',
    },
    files: {
      'lint.toml': 'a'.repeat(64),
      'scripts/run-with-a-very-long-file-name-that-has-to-wrap-on-narrow-screens/verify-all-the-registered-files.sh':
        'b'.repeat(64),
    },
    shared_files: { 'shared/common.toml': 'c'.repeat(64) },
  }),
]

for (const version of rules.find(
  ([first]) => first.id === 'registered-files',
)) {
  version.digest = version.digest.replace('v1:', 'v2:')
}

function rule(
  kind,
  path,
  id,
  versions,
  details,
  owners = versions.map(() => details.source ?? ruleSource),
) {
  return versions.map((version, index) => ({
    source: ruleSource,
    path,
    id,
    version,
    kind,
    ...details,
    ...(owners[index] === undefined ? {} : { owner: owners[index] }),
    ...(index === versions.length - 1 || !details.name
      ? {}
      : { name: `${details.name} (older)` }),
    digest: `v1:sha256:${String(index + 1).repeat(64)}`,
    commit: sha(String(index + 1)),
    registered_at: `2026-0${index + 1}-1${index}T09:30:00Z`,
  }))
}

// Only the first version mentions tabulators, so a search finds it through an older version.
// The Rules view lists only rules that belong to a Rule Set, so the rule has to be a member of one.
rules.find(([first]) => first.id === 'design-review')[0].description =
  'A reviewer rejects tabulator characters in the changed files.'

const identity = (path, id, version, source = ruleSource) => ({
  source,
  path,
  id,
  ...(version ? { version } : {}),
})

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
        (rule) =>
          rule.source === ruleIdentity.source &&
          rule.path === ruleIdentity.path &&
          rule.id === ruleIdentity.id &&
          rule.version === ruleIdentity.version,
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

const now = Date.parse('2026-11-23T12:00:00Z')
const uuid = (number) =>
  `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`

function summarize(entry, id, receivedAt) {
  const count = (status) =>
    entry.results.filter((item) => item.status === status).length
  return {
    id,
    received_at: new Date(receivedAt).toISOString(),
    sender: entry.sender ?? 'ci@example.com',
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

const history = []
const details = new Map()
const total = 130
for (let number = total; number >= 1; number -= 1) {
  const latestIndex = total - number
  const entry =
    latestIndex < newest.length
      ? newest[latestIndex]
      : { ...newest[number % newest.length], minutesAgo: latestIndex * 20 }
  const summary = summarize(
    entry,
    uuid(number),
    now - entry.minutesAgo * 60_000,
  )
  // Exercise precision beyond milliseconds in the exact timestamp tooltip.
  if (number === total) {
    summary.received_at = summary.received_at.replace(/Z$/u, '123Z')
  }
  history.push(summary)
  details.set(summary.id, { ...summary, results: entry.results })
}

// Older than every generated history entry, so appending keeps the newest-first order.
const pointRepository = 'github.com/acme/hook-drift'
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
]
pointRuns.forEach(([points, overall, minutesAgo, reported], index) => {
  const entry = {
    repository: pointRepository,
    points,
    overall,
    results: overall === 'PASS' ? verifiedResults : mixedResults,
    commit: points.includes('pre-commit') ? undefined : sha(String(index + 1)),
    ...reported,
  }
  // Below every generated identifier, in the same newest-first order.
  const id = `00000000-0000-4000-7fff-${(4095 - index).toString(16).padStart(12, '0')}`
  const summary = summarize(entry, id, now - minutesAgo * 60_000)
  history.push(summary)
  details.set(id, { ...summary, results: entry.results })
})

const absentFirst = (left, right) =>
  left === right
    ? 0
    : left === undefined
      ? -1
      : right === undefined || left > right
        ? 1
        : -1

function newestByPoint(params, entries = history) {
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

const commitRepository = 'github.com/acme/widget'
const commitId = sha('e')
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
  now,
)
details.set(directCommitAttestation.id, {
  ...directCommitAttestation,
  results: directCommitEntry.results,
})

const verificationCommitId = sha('d')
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
  now,
)
details.set(verificationCommitAttestation.id, {
  ...verificationCommitAttestation,
  results: verificationCommitEntry.results,
})

// A commit pushed twice: the newest push carries the pre-push run and failed local runs, the older one
// has no pre-push run, was truncated and updated a second reference whose tip has no check yet.
const pushCommitId = `c0ffee${'0'.repeat(34)}`
const pushedCommit = (prefix) => `${prefix}${'1'.repeat(40 - prefix.length)}`
const pushTipEntry = {
  repository: commitRepository,
  commit: pushCommitId,
  points: ['check'],
  overall: 'PASS',
  results: verifiedResults,
}
const pushTipAttestation = summarize(pushTipEntry, uuid(10_001), now)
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
  now - 60 * 60 * 1000,
)
for (const [attestation, entry] of [
  [pushTipAttestation, pushTipEntry],
  [prePushAttestation, prePushEntry],
]) {
  details.set(attestation.id, { ...attestation, results: entry.results })
}
const pushRecords = [
  {
    received_at: new Date(now - 60 * 60 * 1000).toISOString(),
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
    received_at: new Date(now - 26 * 60 * 60 * 1000).toISOString(),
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

function commitPushes(params) {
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

function commitDetail(params) {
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
const latest = history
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

const baselineSet = {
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
const markupSet = {
  source: ruleSource,
  path: 'sets/markup',
  id: 'markup',
  version: '1.0',
  name: `Publisher baseline ${markup}`,
}
const securitySet = {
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
const completedRuleSets = [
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
const setScan = {
  through: Date.UTC(2026, 10, 25) * 1000,
  registrations: sets.length + 1,
}
const nonPassingRule = rules
  .find(([rule]) => rule.id === 'design-review')
  .at(-1)
const removedFromBaseline = rules
  .find(([rule]) => rule.id === 'indentation-style')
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
    members: memberRules.map(({ source, path, id, version, digest }) => ({
      source,
      path,
      id,
      version,
      digest,
      enabled: !id.startsWith('rule-with-a-very-long-identifier'),
    })),
  }
}

const setHistories = sets.map(({ registration, members, description }) => {
  const memberRules = members.map((id) =>
    rules.find(([rule]) => rule.id === id).at(-1),
  )
  if (registration.id === 'baseline') {
    return [
      setVersion(
        originalBaseline,
        [nonPassingRule, removedFromBaseline],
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
})

const missingSet = {
  ...identity('sets/missing', 'unregistered-set'),
  version: '1.0',
}
const missingRule = identity('checks/missing', 'missing')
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

const scan = {
  through:
    Math.max(
      ...rules.flat().map((version) => Date.parse(version.registered_at)),
    ) * 1000,
  registrations: rules.flat().length,
}

// The fixture names use ASCII, so lowercased strings compare in ledger order.
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const displayName = (rule) => (rule.name ?? rule.id).toLowerCase()
const setSummaries = sets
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
function ruleArchived(newest) {
  if (archivedLocalRuleIds.has(newest.id)) {
    return true
  }
  const registrations = setHistories.flat()
  const memberOf = (set) => set.members.filter((m) => sameRule(m, newest))
  return (
    registrations.some((set) => memberOf(set).length > 0) &&
    !registrations.some(
      (set) =>
        !archivedSets.has(setIdentityKey(set)) &&
        memberOf(set).some((m) => m.version === newest.version),
    )
  )
}

function ruleSummary(version, newest, archived) {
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
      version === newest
        ? sets
            .filter((set) => source === ruleSource && set.members.includes(id))
            .map((set) => set.registration)
            .sort((a, b) => compare(a.path, b.path))
        : [],
    ...(version === newest ? {} : { latest_version: newest.version }),
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    ...(owner === undefined ? {} : { owner }),
  }
}

// Without a term a rule is summarized by its newest version; with one, by the newest version that contains it.
function ruleSummaries(term) {
  return rules
    .flatMap((versions) => {
      const newest = versions.at(-1)
      const found =
        term === null
          ? newest
          : versions.findLast((version) =>
              [version.name, version.id, version.description].some((field) =>
                field?.toLowerCase().includes(term),
              ),
            )
      return found ? [ruleSummary(found, newest, ruleArchived(newest))] : []
    })
    .sort(
      (a, b) =>
        compare(displayName(a), displayName(b)) ||
        compare(a.source, b.source) ||
        compare(a.path, b.path) ||
        compare(a.id, b.id),
    )
}

const volumeRuleScan = { ...scan, registrations: scan.registrations + 1000 }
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

function volumeRuleSummaries(term) {
  return [
    ...ruleSummaries(term).map((rule) => ({ ...rule, scan: volumeRuleScan })),
    ...volumeRules.filter(
      (rule) =>
        term === null ||
        [rule.name, rule.description].some((field) =>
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
  return value === null || value === 'false'
    ? false
    : value === 'true'
      ? true
      : undefined
}

function registryRead(params, summaries, bound, searchable) {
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

const json = (status, body) => ({ status, body })
const code = (status, value) => json(status, { code: value })
const expectedError = (status, value, reason) => ({
  ...code(status, value),
  expectedError: reason,
})
const matchesIdentity = (fixture, source, path, id) =>
  fixture.source === source && fixture.path === path && fixture.id === id

function limitFrom(params) {
  if (!params.has('limit')) {
    return 100
  }
  const limit = Number(params.get('limit'))
  return Number.isInteger(limit) && limit >= 1 && limit <= 200
    ? limit
    : undefined
}

const attestationFilters = [
  'sender',
  'overall',
  'execution_point',
  'context',
  'q',
]
const overallValues = ['PASS', 'FAIL', 'ERROR']
const whitespace = /\p{White_Space}+/u

function validFilterValues(params, key) {
  const values = params.getAll(key)
  return (
    values.length <= 10 &&
    values.every(
      (value) =>
        value.length > 0 &&
        [...value].length <= 256 &&
        !value.includes('\0') &&
        (key !== 'overall' || overallValues.includes(value)) &&
        (key !== 'evidence' ||
          value === 'none' ||
          overallValues.includes(value)) &&
        (key !== 'q' || value.split(whitespace).some(Boolean)),
    )
  )
}

function matchesParameter(params, key, test) {
  const values = params.getAll(key)
  return values.length === 0 || values.some(test)
}

function matchesSearch(params, fields) {
  const text = fields.map((field) => field.toLowerCase())
  return matchesParameter(params, 'q', (value) =>
    value
      .split(whitespace)
      .filter(Boolean)
      .every((term) =>
        text.some((field) => field.includes(term.toLowerCase())),
      ),
  )
}

function matchesFilters(summary, params) {
  return (
    matchesParameter(params, 'sender', (value) => summary.sender === value) &&
    matchesParameter(params, 'overall', (value) => summary.overall === value) &&
    matchesParameter(params, 'execution_point', (value) =>
      summary.execution_points.includes(value),
    ) &&
    matchesParameter(params, 'context', (value) => summary.context === value) &&
    matchesSearch(params, [summary.repository, summary.sender])
  )
}

function attestations(params, entries = history) {
  const limit = limitFrom(params)
  const before = params.get('before')
  const repository = params.get('repository')
  const single = ['limit', 'before', 'repository', 'preview']
  if (
    limit === undefined ||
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
    return code(400, 'invalid_query')
  }
  const page = entries.filter(
    (summary) =>
      (before === null || summary.id < before) &&
      (repository === null || summary.repository === repository) &&
      matchesFilters(summary, params),
  )
  return json(200, page.slice(0, limit))
}

const releaseRepository = 'github.com/acme/return-navigation'
const longHistoryRepository = 'github.com/acme/long-history'
const longHistorySize = 12
const releaseFacts = [
  release(releaseRepository, '2.0', 1, 'PASS', [baselineSet, securitySet]),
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
  release(`github.com/${longOwner}/${longName}`, '1.0', 6, 'FAIL', [
    securitySet,
  ]),
  release(
    completedRuleSets[0].repository,
    `release-${markup}-${'v'.repeat(190)}`,
    5,
    'PASS',
    [markupSet],
    'api_key',
  ),
  release('github.com/acme/gadget', '1.0', 7, 'PASS'),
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
const latestReleases = [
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
  completed_rule_sets = [],
  authMethod = 'github_oidc',
) {
  return {
    repository,
    version,
    commit: sha('c').slice(0, -2) + minutesAgo.toString(16).padStart(2, '0'),
    sender: 'ci@example.com',
    auth_method: authMethod,
    received_at: new Date(now - minutesAgo * 60_000).toISOString(),
    evidence: overall === null ? null : { overall, completed_rule_sets },
  }
}

function releaseDetail(params) {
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
    return json(200, fact)
  }
  const { overall, completed_rule_sets } = fact.evidence
  const complete = completed_rule_sets.map((set) => ({
    ...set,
    registered: true,
    complete: true,
    non_passing_members: [],
  }))
  const incomplete =
    overall === 'PASS'
      ? []
      : [
          {
            ...baselineSet,
            registered: true,
            complete: false,
            non_passing_members: [
              {
                source: nonPassingRule.source,
                path: nonPassingRule.path,
                id: nonPassingRule.id,
                version: nonPassingRule.version,
                status: overall,
              },
            ],
          },
        ]
  return json(200, {
    ...fact,
    evidence: {
      id: history[0].id,
      overall,
      received_at: fact.received_at,
      sender: fact.sender,
      auth_method: fact.auth_method,
      rule_sets: [...complete, ...incomplete],
    },
  })
}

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

function releasePage(
  params,
  latestOnly,
  facts = releaseFacts,
  latestFacts = latestReleases,
) {
  const limit = limitFrom(params)
  const repositories = params.getAll('repository')
  const single = latestOnly
    ? ['limit', 'before']
    : ['limit', 'before', 'repository']
  const repeatable = ['repository', 'sender', 'evidence', 'q']
  if (
    limit === undefined ||
    (!latestOnly && repositories.length !== 1) ||
    [...params.keys()].some(
      (key) =>
        !(single.includes(key) || repeatable.includes(key)) ||
        (single.includes(key) && params.getAll(key).length !== 1),
    ) ||
    !repeatable.every((key) => validFilterValues(params, key))
  ) {
    return code(400, 'invalid_query')
  }
  const history = facts.filter((fact) =>
    matchesParameter(
      params,
      'repository',
      (value) => fact.repository === value,
    ),
  )
  const page = (latestOnly ? latestFacts : history).filter((fact) =>
    matchesRelease(fact, params),
  )
  const before = params.get('before')
  if (before === null) {
    return json(200, page.slice(0, limit))
  }
  try {
    const cursor = JSON.parse(before)
    const index = history.findIndex(
      (fact) =>
        fact.repository === cursor.repository &&
        fact.version === cursor.version,
    )
    if (index === -1 || Object.keys(cursor).length !== 2) {
      return code(400, 'invalid_query')
    }
    const older = new Set(history.slice(index + 1))
    return json(200, page.filter((fact) => older.has(fact)).slice(0, limit))
  } catch {
    return code(400, 'invalid_query')
  }
}

const deployOwner = 'github.com/acme/infrastructure'
const latestReleaseOf = (repository) =>
  latestReleases.find((fact) => fact.repository === repository)
const deploymentFixtures = [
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
]
const currentDeployments = deploymentFixtures.map(
  ({ name, owner = deployOwner, fact, commitOnly, unrecorded }, index) => ({
    id: String(deploymentFixtures.length - index),
    target: { owner, name },
    repository: fact.repository,
    version: commitOnly ? null : (unrecorded ?? fact.version),
    reported_commit: commitOnly ? fact.commit : null,
    commit: unrecorded ? null : fact.commit,
    sender: owner,
    auth_method: owner === markup ? 'api_key' : 'github_oidc',
    received_at: new Date(now - index * 60_000).toISOString(),
    state: unrecorded
      ? 'release_not_recorded'
      : fact.evidence
        ? 'evidence'
        : 'no_evidence',
    evidence: unrecorded ? null : fact.evidence,
  }),
)

function deploymentPage(params, deployments = currentDeployments) {
  const limit = limitFrom(params)
  const repository = params.get('repository')
  const before = params.get('before')
  const allowed = ['limit', 'before', 'repository']
  if (
    limit === undefined ||
    repository === '' ||
    repository?.includes('\0') ||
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
  return json(200, entries.slice(index + 1, index + 1 + limit))
}

function registryList(params, summaries, scan) {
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
        bound.through !== scan.through ||
        bound.registrations !== scan.registrations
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

function setCompliance(params, adoptionPreview) {
  const [source, path, id] = ['source', 'path', 'id'].map((name) =>
    params.get(name),
  )
  if (params.size !== 3 || !source || !path || !id) {
    return code(400, 'invalid_query')
  }
  const bindings = completedRuleSets.flatMap(({ repository, sets }) =>
    sets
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
    bindings.push(failedBaseline, unregisteredBaseline)
    if (adoptionPreview) {
      // The same repository applies two versions, only one of which it meets.
      bindings.push({
        ...failedBaseline,
        repository: 'github.com/acme/return-navigation',
      })
    }
  }
  return json(
    200,
    bindings.sort((a, b) => compare(a.repository, b.repository)),
  )
}

const overviewNow = Date.now()
const syncTime = new Date(overviewNow - 5 * 60_000).toISOString()
const oldestSync = new Date(overviewNow - 25 * 60_000).toISOString()
const archivedRepository = 'github.com/acme/archived'
export const readOnlyRepository = 'github.com/acme/no-records'
export const unpolicedRepository = 'github.com/unpolicied/service'
export const unpolicedAdministeredRepository =
  'github.com/unpolicied-admin/service'
const monitoringModes = {
  'github.com/acme/never-synced': 'ignored',
  'github.com/acme/stale-sync': 'lenient',
  'github.com/acme/policy-lenient': 'lenient',
  'github.com/acme/policy-ignored': 'ignored',
  [archivedRepository]: 'ignored',
  ...Object.fromEntries(
    ['pending', 'overdue', 'fail', 'error', 'never'].map((name) => [
      `github.com/acme/lenient-${name}`,
      'lenient',
    ]),
  ),
}
const daysAhead = (days) =>
  new Date(overviewNow + days * 86_400_000).toISOString().slice(0, 10)
const daysAgo = (days) => daysAhead(-days)
const policyReason = (id, outcome, waiver) => ({
  set: { source: ruleSource, path: `sets/${id}`, id },
  outcome,
  ...waiver,
})
const untrustedSetId = '<img src=x onerror=alert(1)>'
const policySummaries = {
  [releaseRepository]: {
    outcome: 'failing',
    reasons: [
      policyReason('security', 'outdated'),
      policyReason('release', 'failing'),
      policyReason(untrustedSetId, 'missing'),
      policyReason('documentation', 'no_evidence'),
    ],
  },
  'github.com/acme/policy-met': { outcome: 'met', reasons: [] },
  'github.com/acme/policy-missing': {
    outcome: 'missing',
    reasons: [policyReason('security', 'missing')],
  },
  'github.com/acme/policy-outdated': {
    outcome: 'outdated',
    reasons: [
      policyReason('security', 'outdated'),
      policyReason('licensing', 'failing'),
    ],
  },
  'github.com/acme/policy-failing': {
    outcome: 'failing',
    reasons: [policyReason('baseline', 'failing')],
  },
  'github.com/acme/policy-no-evidence': {
    outcome: 'no_evidence',
    reasons: [policyReason('security', 'no_evidence')],
  },
  'github.com/acme/policy-waived': {
    outcome: 'waived',
    reasons: [
      policyReason('licensing', 'waived', {
        reason: 'Vendored component is replaced in the next quarter',
        expires: daysAhead(46),
      }),
      policyReason('privacy', 'waived', {
        reason: 'Covered by the audit of the parent project',
        expires: daysAhead(196),
      }),
    ],
  },
  'github.com/acme/policy-waiver-expired': {
    outcome: 'missing',
    reasons: [policyReason('retention', 'missing')],
  },
  'github.com/acme/policy-waiver-soon': {
    outcome: 'waived',
    reasons: [
      policyReason('security', 'waived', {
        reason: 'The scanner is replaced next month',
        expires: daysAhead(20),
      }),
    ],
  },
  'github.com/acme/policy-lenient': {
    outcome: 'missing',
    reasons: [policyReason('security', 'missing')],
  },
  'github.com/acme/policy-ignored': {
    outcome: 'missing',
    reasons: [policyReason('security', 'missing')],
  },
}
const policyNexts = {
  'github.com/acme/policy-stage-soon': {
    date: daysAhead(10),
    outcome: 'outdated',
    reasons: [
      policyReason('baseline', 'outdated'),
      policyReason('licensing', 'missing'),
    ],
  },
  'github.com/acme/policy-waiver-soon': {
    date: daysAhead(20),
    outcome: 'failing',
    reasons: [policyReason('security', 'failing')],
  },
  'github.com/acme/policy-stage-later': {
    date: daysAhead(45),
    outcome: 'missing',
    reasons: [policyReason('baseline', 'missing')],
  },
  'github.com/acme/policy-stage-ready': {
    date: daysAhead(10),
    outcome: 'met',
    reasons: [],
  },
}
const repositoryFixtures = [
  ['github.com/acme/return-navigation', 'current', 'PASS'],
  ['github.com/acme/widget', 'overdue', 'PASS', 1],
  ['github.com/acme/overdue-final', 'overdue', 'PASS', 4],
  ['github.com/acme/pending', 'pending', 'PASS'],
  ['github.com/acme/no-records', 'never_integrated'],
  ['github.com/acme/never-synced', 'unknown'],
  ['github.com/acme/stale-sync', 'unknown', 'PASS'],
  ['gitlab.com/acme/elsewhere', 'unknown', 'PASS'],
  ['github.com/acme/gadget', 'current', 'ERROR'],
  [
    latest.find((summary) =>
      summary.repository.startsWith(`github.com/${longOwner}`),
    ).repository,
    'current',
    'FAIL',
  ],
  [completedRuleSets[0].repository, 'current', 'PASS'],
  [archivedRepository, 'current', 'PASS'],
  ['github.com/acme/policy-met', 'current', 'PASS'],
  ['github.com/acme/policy-missing', 'current', 'PASS'],
  ['github.com/acme/policy-outdated', 'pending', 'PASS'],
  ['github.com/acme/policy-failing', 'current', 'PASS'],
  ['github.com/acme/policy-no-evidence', 'current'],
  ['github.com/acme/policy-waived', 'current', 'PASS'],
  ['github.com/acme/policy-waiver-expired', 'current', 'PASS'],
  ['github.com/acme/policy-stage-soon', 'current', 'PASS'],
  ['github.com/acme/policy-waiver-soon', 'current', 'PASS'],
  ['github.com/acme/policy-stage-later', 'current', 'PASS'],
  ['github.com/acme/policy-stage-ready', 'current', 'PASS'],
  ['github.com/acme/policy-lenient', 'overdue', 'PASS', 4],
  ['github.com/acme/policy-ignored', 'current', 'PASS'],
  [unpolicedRepository, 'current', 'PASS'],
  [unpolicedAdministeredRepository, 'current', 'PASS'],
]

function repositoryEntry([repository, state, overall, step], index) {
  const managed = !repository.startsWith('gitlab.com/')
  const heartbeatCompletedAt = repository.endsWith('/stale-sync')
    ? new Date(overviewNow - 2 * 86_400_000).toISOString()
    : repository.endsWith('/never-synced') || !managed
      ? null
      : state === 'pending'
        ? oldestSync
        : syncTime
  const waiting = state === 'pending' || state === 'overdue'
  const minutesWaiting =
    state === 'pending' ? 10 : step === 4 ? 8 * 24 * 60 : 150
  const observedAt = new Date(
    overviewNow - minutesWaiting * 60_000,
  ).toISOString()
  const report = latest.find(
    (summary) =>
      summary.repository === repository &&
      summary.execution_points.includes('check'),
  )
  const check = overall
    ? {
        id: report?.id ?? uuid(total + index + 1),
        commit: report?.commit ?? sha('f'),
        overall,
        received_at:
          report?.received_at ??
          new Date(overviewNow - (minutesWaiting + 15) * 60_000).toISOString(),
      }
    : null
  const release = latestReleases.find((fact) => fact.repository === repository)
  const deployment = currentDeployments.find(
    (fact) => fact.repository === repository,
  )
  const monitoring = monitoringModes[repository] ?? 'full'
  const monitored = monitoring !== 'full'
  return {
    repository,
    managed,
    platform: managed ? 'github' : null,
    archived: repository === archivedRepository,
    viewer_administers: repository !== readOnlyRepository,
    viewer_administers_owner: repository === unpolicedAdministeredRepository,
    policy: policySummaries[repository] ?? null,
    policy_next: policyNexts[repository] ?? null,
    state,
    heartbeat_completed_at: heartbeatCompletedAt,
    status_token: {
      current: 'status-passed',
      pending: 'status-allowed',
      overdue: 'status-warning',
      never_integrated: 'status-failed',
      unknown: 'status-not-run',
    }[state],
    latest_check: check,
    head: heartbeatCompletedAt
      ? {
          branch: 'main',
          commit: waiting ? sha('a') : (check?.commit ?? sha('b')),
          observed_at: observedAt,
          committed_at: observedAt,
          direct_evidence: Boolean(check) && !waiting,
        }
      : null,
    pending_since: waiting ? observedAt : null,
    pending_age_seconds: waiting ? minutesWaiting * 60 : null,
    overdue_step: step ?? null,
    overdue_steps: step ? 4 : null,
    observed_heads_since_evidence:
      state === 'overdue' ? 2 : state === 'current' ? 0 : 1,
    last_evidence_at: check?.received_at ?? null,
    latest_release: release
      ? {
          version: release.version,
          commit: release.commit,
          received_at: release.received_at,
        }
      : null,
    latest_deployment: deployment
      ? { ...deployment.target, received_at: deployment.received_at }
      : null,
    monitoring,
    monitoring_note: monitored ? 'Not part of the release process' : null,
    monitoring_set_by: monitored ? '1001' : null,
    monitoring_set_by_name: monitored ? 'Ada Lovelace' : null,
    monitoring_set_at: monitored
      ? new Date(overviewNow - 3 * 86_400_000).toISOString()
      : null,
  }
}

const withoutPolicyFinding = (entry) =>
  !entry.policy?.reasons.some(({ outcome }) => outcome !== 'waived')

const repositoryOverview = {
  heartbeat: {
    completed_at: new Date(overviewNow - 2 * 86_400_000).toISOString(),
    stale: true,
  },
  repositories: repositoryFixtures
    .map(repositoryEntry)
    .sort((a, b) => (a.repository < b.repository ? -1 : 1)),
}

const extraRepositories = Array.from({ length: 120 }, (_, index) => {
  const name =
    index === 0
      ? `${'long-repository-name-'.repeat(10)}dashboard`
      : `service-${index + 1}`
  const stateIndex = index % 12
  const [, state, overall, step] =
    repositoryFixtures[stateIndex < 5 ? stateIndex : 0]
  return repositoryEntry(
    [`github.com/acme/${name}`, state, overall, step],
    repositoryFixtures.length + index,
  )
})

const cappedRepositories = [
  ...extraRepositories,
  ...Array.from({ length: 12 }, (_, index) =>
    repositoryEntry(
      [`github.com/team-${index + 1}/service`, 'current', 'PASS'],
      index,
    ),
  ),
  ...[
    ['github.com/acme/lenient-pending', 'pending', 'PASS'],
    ['github.com/acme/lenient-overdue', 'overdue', 'PASS', 4],
    ['github.com/acme/lenient-fail', 'overdue', 'FAIL', 2],
    ['github.com/acme/lenient-error', 'pending', 'ERROR'],
    ['github.com/acme/lenient-never', 'never_integrated'],
  ].map(repositoryEntry),
]

const dashboardOverviews = {
  'dashboard-large': {
    ...repositoryOverview,
    repositories: [
      ...repositoryOverview.repositories,
      ...extraRepositories,
    ].sort((left, right) => compare(left.repository, right.repository)),
  },
  'dashboard-capped': {
    ...repositoryOverview,
    repositories: [
      ...repositoryOverview.repositories,
      ...cappedRepositories,
    ].sort((left, right) => compare(left.repository, right.repository)),
  },
  'dashboard-clear': {
    heartbeat: { completed_at: oldestSync, stale: false },
    repositories: repositoryOverview.repositories.filter(
      (entry) =>
        withoutPolicyFinding(entry) &&
        entry.latest_check?.overall === 'PASS' &&
        (entry.state === 'current' || entry.state === 'pending'),
    ),
  },
  'dashboard-single-organization': {
    ...repositoryOverview,
    repositories: repositoryOverview.repositories.filter(
      (entry) =>
        entry.repository.startsWith('github.com/acme/') ||
        entry.repository.startsWith('gitlab.com/acme/'),
    ),
  },
  'dashboard-unsynced': {
    heartbeat: { completed_at: null, stale: true },
    repositories: repositoryOverview.repositories.filter(
      (entry) => entry.heartbeat_completed_at === null,
    ),
  },
  'dashboard-empty': {
    heartbeat: { completed_at: null, stale: true },
    repositories: [],
  },
}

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
    .reduce((total, [, count]) => total + count, 0)
  return scope.slice(start, start + assignment.outcomes[outcome])
}

function overviewResponse(searchParams, overview) {
  const includeArchived = searchParams.get('include_archived')
  const named = assignmentParameters.filter((name) => searchParams.has(name))
  const outcome = searchParams.get('outcome')
  if (
    (includeArchived !== null &&
      !['true', 'false'].includes(includeArchived)) ||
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
  return json(
    200,
    includeArchived === 'true'
      ? overview
      : {
          ...overview,
          repositories: overview.repositories.filter(
            (entry) => !entry.archived,
          ),
        },
  )
}

function ruleDetail(params) {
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

const activityReads = new Set([
  '/v1/attestations',
  '/v1/releases/latest',
  '/v1/deployments',
])
const previewLists = new Set([
  ...activityReads,
  '/v1/releases',
  '/v1/rules',
  '/v1/rule-sets',
])

function activityPreview(pathname, searchParams) {
  if (!(activityReads.has(pathname) && searchParams.has('limit'))) {
    return
  }
  const preview = searchParams.get('preview')
  searchParams.delete('preview')
  if (preview === 'dashboard-no-activity') {
    return json(200, [])
  }
  if (
    preview === 'dashboard-hook-activity' &&
    pathname !== '/v1/attestations'
  ) {
    return json(200, [])
  }
  if (
    preview === 'dashboard-activity-failed' &&
    pathname === '/v1/releases/latest'
  ) {
    return expectedError(
      503,
      'ledger_unavailable',
      'Failed dashboard activity read',
    )
  }
}

let volumeCache

function volumeData(options) {
  const key = JSON.stringify([
    options.seed,
    options.repositories,
    options.attestations,
  ])
  if (volumeCache?.key !== key) {
    volumeCache = { key, data: generateVolume(options) }
  }
  return volumeCache.data
}

function volumeResponse(pathname, searchParams, { options, invalid }) {
  if (invalid) {
    return code(400, 'invalid_query')
  }
  const data = volumeData(options)
  const response = {
    '/v1/repositories/overview': () => json(200, data.overview),
    '/v1/repositories/completed-rule-sets': () =>
      json(200, data.completedRuleSets),
    '/v1/attestations': () => attestations(searchParams, data.attestations),
    '/v1/attestations/newest-by-point': () =>
      newestByPoint(searchParams, data.attestations),
    '/v1/releases/latest': () =>
      releasePage(searchParams, true, data.releases, data.latestReleases),
    '/v1/releases': () =>
      releasePage(searchParams, false, data.releases, data.latestReleases),
    '/v1/deployments': () => deploymentPage(searchParams, data.deployments),
    '/v1/rules': () =>
      registryRead(searchParams, volumeRuleSummaries, volumeRuleScan, true),
  }[pathname]?.()
  return response && options.delay
    ? { ...response, delay: options.delay }
    : response
}

const refreshReads = new Set([
  '/v1/repositories/overview',
  '/v1/attestations',
  '/v1/attestations/newest-by-point',
  '/v1/releases/latest',
  '/v1/deployments',
  '/v1/rules',
  '/v1/rule-sets',
  '/v1/rule-sets/compliance',
])

const policyApi = '/v1/policy-bindings'
const policyBranch = /^refs\/heads\/\S+$/u
export const policyOwners = {
  administrator: 'acme',
  viewer: 'policy-viewer',
  empty: 'policy-empty',
  large: 'policy-large',
}

const policySource = {
  source: 'github.com/acme/governance',
  ref: 'refs/heads/governance/main',
  path: 'policies/release checks',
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
const policyKey = ({ source, path, ref }) => JSON.stringify([source, path, ref])

const requiredPolicy = (version, ref = policySource.ref) => ({
  ...policySource,
  ref,
  version,
})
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
const inForce = (version, date, policyVersion = '3') => ({
  version,
  date,
  policy: requiredPolicy(policyVersion),
  assignment: 0,
})
const explicitRequiredSetFixtures = {
  [releaseRepository]: [
    requiredSet('baseline', {
      minimum: inForce('2.0', daysAgo(15)),
      bound_version: '2.1',
      outcome: 'met',
      announced: [
        { date: daysAhead(16), minimum_version: '3.0', ready: true },
        { date: daysAhead(106), minimum_version: '4.0', ready: false },
      ],
    }),
    requiredSet('security', {
      minimum: inForce('1.5', daysAgo(45)),
      bound_version: '1.2',
      outcome: 'outdated',
    }),
    requiredSet('release', {
      minimum: inForce('2.0', daysAgo(1)),
      bound_version: '2.0',
      outcome: 'failing',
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
      minimum: inForce('1.0', daysAgo(106), '2'),
      outcome: 'missing',
    }),
    requiredSet('documentation', {
      minimum: inForce('1.0', daysAhead(0)),
      outcome: 'no_evidence',
    }),
    requiredSet('upcoming', {
      announced: [{ date: daysAhead(1), minimum_version: '1.0', ready: false }],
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
      bound_version: '0.9',
      outcome: 'waived',
      waiver: {
        reason: 'The scanner is replaced next month',
        expires: daysAhead(20),
        policy: requiredPolicy('3'),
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
        policy: requiredPolicy('3'),
        ready: false,
      },
    }),
    requiredSet('privacy', {
      minimum: inForce('1.0', daysAgo(15)),
      bound_version: '1.0',
      outcome: 'waived',
      waiver: {
        reason: 'Covered by the audit of the parent project',
        expires: daysAhead(196),
        policy: requiredPolicy('3'),
        ready: true,
      },
    }),
  ],
}
const announcedMinimum = '2.0'
const derivedRequiredSets = (repository) => {
  const sets = new Map()
  const setOf = (id) => {
    if (!sets.has(id)) {
      sets.set(id, requiredSet(id, {}))
    }
    return sets.get(id)
  }
  const current = policySummaries[repository]
  const next = policyNexts[repository]
  for (const { set, outcome } of current?.reasons ?? []) {
    Object.assign(setOf(set.id), {
      minimum: inForce('1.0', daysAgo(30)),
      bound_version: { outdated: '0.9', failing: '1.0' }[outcome] ?? null,
      outcome,
      non_passing_members:
        outcome === 'failing'
          ? [
              {
                source: ruleSource,
                path: 'checks/lint',
                id: 'lint',
                version: '1.0',
                status: 'FAIL',
              },
            ]
          : [],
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
  return [...sets.values()]
}
const requiredSetFixtures = {
  ...explicitRequiredSetFixtures,
  ...Object.fromEntries(
    [...Object.keys(policySummaries), ...Object.keys(policyNexts)]
      .filter((repository) => !(repository in explicitRequiredSetFixtures))
      .map((repository) => [repository, derivedRequiredSets(repository)]),
  ),
}
const policyRegistration = {
  version: '2.1',
  commit: sha('a'),
  registered_at: '2026-10-05T10:00:00Z',
}

const summarySet = (id) => ({ source: ruleSource, path: `sets/${id}`, id })
const policySummaryFixture = {
  ...policySource,
  version: policyRegistration.version,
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

export function createPolicyFixture() {
  const events = new Map([
    [policyOwners.administrator, [...policyHistory]],
    [policyOwners.viewer, [...policyHistory]],
    [policyOwners.empty, []],
    [policyOwners.large, [...policyHistory]],
  ])
  return (url, method = 'GET', body = null) => {
    if (method === 'GET' && url.pathname === `${policyApi}/summary`) {
      const owner = url.searchParams.get('owner')
      if (
        !(
          owner &&
          url.searchParams.get('host') &&
          url.searchParams.get('platform')
        )
      ) {
        return code(400, 'invalid_query')
      }
      return json(200, {
        policies:
          (events.get(owner) ?? []).length > 0
            ? [
                owner === policyOwners.large
                  ? largePolicyFixture
                  : policySummaryFixture,
              ]
            : [],
      })
    }
    if (method === 'GET' && url.pathname === policyApi) {
      const owner = url.searchParams.get('owner')
      const history =
        url.searchParams.get('host') === 'github.com' &&
        url.searchParams.get('platform') === 'github'
          ? (events.get(owner) ?? [])
          : []
      const latest = new Map()
      for (const { id: _id, event, ...entry } of history) {
        const key = policyKey(entry.policy)
        if (!latest.has(key)) {
          latest.set(
            key,
            event === 'unbound'
              ? null
              : {
                  ...entry,
                  registration:
                    key === policyKey(policySource) ? policyRegistration : null,
                },
          )
        }
      }
      const before = url.searchParams.get('before')
      const cursor = before
        ? history.findIndex((entry) => entry.id === before)
        : -1
      const older = before && cursor === -1 ? [] : history.slice(cursor + 1)
      const limit = Number(url.searchParams.get('limit') ?? 100)
      const page = older.slice(0, limit)
      return json(200, {
        bindings: [...latest.entries()]
          .sort(([left], [right]) => left.localeCompare(right))
          .flatMap(([, entry]) => (entry ? [entry] : [])),
        history: page,
        next_before:
          older.length > page.length ? (page.at(-1)?.id ?? null) : null,
        viewer_administers_owner:
          owner === policyOwners.administrator && history === events.get(owner),
      })
    }
    if (
      method !== 'POST' ||
      ![policyApi, `${policyApi}/remove`].includes(url.pathname)
    ) {
      return
    }
    const { owner, policy } = body ?? {}
    if (
      owner?.owner !== policyOwners.administrator ||
      owner.host !== 'github.com' ||
      owner.platform !== 'github'
    ) {
      return code(403, 'not_administrator')
    }
    const { source = '', ref = '', path = '' } = policy ?? {}
    const validSource =
      source.startsWith('github.com/') && policyBranch.test(ref)
    const validDirectory = path.length > 0 && !path.split('/').includes('..')
    if (!(validSource && validDirectory)) {
      return code(400, 'invalid_policy_binding')
    }
    const history = events.get(owner.owner)
    const previous = history.find(
      (entry) => policyKey(entry.policy) === policyKey(policy),
    )
    const event = url.pathname.endsWith('/remove') ? 'unbound' : 'bound'
    if ((previous?.event === 'bound') !== (event === 'bound')) {
      history.unshift({
        id: String(Number(history[0]?.id ?? 0) + 1),
        event,
        policy,
        actor: '42',
        actor_name: 'Preview Administrator',
        occurred_at: new Date().toISOString(),
      })
    }
    return json(204, null)
  }
}

const policyFixture = createPolicyFixture()

/** Answers a read API request path with the status and JSON body of the fixture, or undefined for other paths. */
export function respond(target) {
  const url = new URL(target, 'http://preview.invalid')
  const slow =
    refreshReads.has(url.pathname) &&
    url.searchParams.get('preview') === 'slow-refresh'
  if (slow) {
    url.searchParams.delete('preview')
  }
  const response = policyFixture(url) ?? fixtureResponse(url)
  return slow && response ? { ...response, delay: 750 } : response
}

function fixtureResponse({ pathname, searchParams }) {
  if (previewLists.has(pathname)) {
    const preview = searchParams.get('preview')
    if (preview === 'empty') {
      return json(200, [])
    }
    if (preview === 'error' && pathname === '/v1/attestations') {
      return expectedError(503, 'ledger_unavailable', 'Attestation list error')
    }
    if (preview === 'error') {
      return code(503, 'ledger_unavailable')
    }
  }
  const volume = pathname.startsWith('/v1')
    ? volumeRequest(searchParams)
    : undefined
  if (volume) {
    const response = volumeResponse(pathname, searchParams, volume)
    if (response) {
      return response
    }
  }
  const activity = activityPreview(pathname, searchParams)
  if (activity) {
    return activity
  }
  if (pathname === '/v1/repositories/overview') {
    const preview = searchParams.get('preview')
    if (preview === 'repositories-error') {
      return expectedError(
        503,
        'ledger_unavailable',
        'Repository overview error',
      )
    }
    if (Object.hasOwn(dashboardOverviews, preview)) {
      return overviewResponse(searchParams, dashboardOverviews[preview])
    }
    if (searchParams.get('preview') === 'repository-map') {
      const longName = repositoryEntry(
        [
          `github.com/acme/${'long-repository-name-'.repeat(10)}map`,
          'current',
          'PASS',
        ],
        repositoryFixtures.length,
      )
      const markupOwner = repositoryEntry(
        [`github.com/${markup}/gadget`, 'unknown'],
        repositoryFixtures.length + 1,
      )
      return overviewResponse(searchParams, {
        ...repositoryOverview,
        repositories: [
          ...repositoryOverview.repositories,
          longName,
          markupOwner,
        ],
      })
    }
    if (searchParams.get('preview') === 'needs-attention') {
      const longName = repositoryEntry(
        [
          `github.com/acme/${'long-repository-name-'.repeat(10)}unknown`,
          'unknown',
        ],
        repositoryFixtures.length,
      )
      return overviewResponse(searchParams, {
        ...repositoryOverview,
        repositories: [...repositoryOverview.repositories, longName],
      })
    }
    if (searchParams.get('preview') === 'needs-attention-clear') {
      return overviewResponse(searchParams, {
        ...repositoryOverview,
        repositories: repositoryOverview.repositories.filter(
          (entry) =>
            withoutPolicyFinding(entry) &&
            entry.latest_check?.overall === 'PASS' &&
            (entry.state === 'current' || entry.state === 'pending'),
        ),
      })
    }
    if (searchParams.get('preview') === 'stat-tiles') {
      return overviewResponse(searchParams, {
        ...repositoryOverview,
        repositories: repositoryOverview.repositories.filter(
          (entry) =>
            !(
              entry.state === 'overdue' &&
              entry.overdue_step < entry.overdue_steps
            ),
        ),
      })
    }
    return overviewResponse(searchParams, repositoryOverview)
  }
  if (pathname === '/v1/attestations/newest-by-point') {
    return newestByPoint(searchParams)
  }
  if (pathname === '/v1/attestations') {
    return attestations(searchParams)
  }
  if (pathname === '/v1/releases/latest' || pathname === '/v1/releases') {
    return releasePage(searchParams, pathname.endsWith('/latest'))
  }
  if (pathname === '/v1/commits/detail') {
    return commitDetail(searchParams)
  }
  if (pathname === '/v1/commits/pushes') {
    return commitPushes(searchParams)
  }
  if (pathname === '/v1/releases/detail') {
    return releaseDetail(searchParams)
  }
  if (pathname === '/v1/deployments') {
    return deploymentPage(searchParams)
  }
  if (pathname === '/v1/rules') {
    return registryRead(searchParams, ruleSummaries, scan, true)
  }
  if (pathname === '/v1/rule-sets') {
    return registryRead(searchParams, () => setSummaries, setScan, false)
  }
  if (pathname === '/v1/rule-sets/detail') {
    const [source, path, id] = ['source', 'path', 'id'].map((name) =>
      searchParams.get(name),
    )
    if (searchParams.size !== 3 || !source || !path || !id) {
      return code(400, 'invalid_rule_set_identity')
    }
    const versions = setHistories.find(
      ([set]) => set.source === source && set.path === path && set.id === id,
    )
    if (matchesIdentity(missingSet, source, path, id)) {
      return expectedError(404, 'rule_set_not_found', 'Unregistered Rule Set')
    }
    return versions ? json(200, versions) : code(404, 'rule_set_not_found')
  }
  if (pathname === '/v1/rule-sets/compliance') {
    const adoptionPreview = searchParams.get('preview') === 'rules-adoption'
    if (adoptionPreview) {
      searchParams.delete('preview')
    }
    return setCompliance(searchParams, adoptionPreview)
  }
  if (pathname === '/v1/repositories/completed-rule-sets') {
    return json(200, completedRuleSets)
  }
  if (pathname === '/v1/repositories/policy') {
    const repository = searchParams.get('repository')
    return repository
      ? json(200, { sets: requiredSetFixtures[repository] ?? [] })
      : code(400, 'invalid_query')
  }
  if (pathname === '/v1/rules/detail') {
    return ruleDetail(searchParams)
  }
  const detail = attestationRoute.exec(pathname)?.groups?.id
  if (detail) {
    const found = details.get(decodeURIComponent(detail))
    return found ? json(200, found) : code(404, 'attestation_not_found')
  }
  return pathname.startsWith('/v1') ? code(404, 'route_not_found') : undefined
}

export const fixtureTargets = {
  newestByPoint: [...new Set(history.map((summary) => summary.repository))].map(
    (repository) =>
      `/v1/attestations/newest-by-point?${new URLSearchParams({ repository })}`,
  ),
  repositoryOverview: '/v1/repositories/overview',
  repositoryMap: '/v1/repositories/overview?preview=repository-map',
  completedRuleSets: '/v1/repositories/completed-rule-sets',
  repositoryPolicies: Object.keys(requiredSetFixtures).map(
    (repository) =>
      `/v1/repositories/policy?${new URLSearchParams({ repository })}`,
  ),
  history: '/v1/attestations',
  releases: '/v1/releases/latest',
  deployments: '/v1/deployments',
  releaseHistory: `/v1/releases?${new URLSearchParams({ repository: releaseRepository })}`,
  releaseDetails: releaseFacts.map(
    ({ repository, version }) =>
      `/v1/releases/detail?${new URLSearchParams({ repository, version })}`,
  ),
  rules: '/v1/rules',
  ruleSets: '/v1/rule-sets',
  ruleSetDetails: setSummaries.map(
    ({ source, path, id }) =>
      `/v1/rule-sets/detail?${new URLSearchParams({ source, path, id })}`,
  ),
  ruleSetCompliance: setSummaries.map(
    ({ source, path, id }) =>
      `/v1/rule-sets/compliance?${new URLSearchParams({ source, path, id })}`,
  ),
  details: [...details.keys()].map((id) => `/v1/attestations/${id}`),
  ruleDetails: rules.map(
    ([first]) =>
      `/v1/rules/detail?${new URLSearchParams({ source: first.source, path: first.path, id: first.id })}`,
  ),
}

// Use populated detail cases, including the repository with evidence in every section.
const policiesPage = (owner) =>
  `/organizations/policies?${new URLSearchParams({ platform: 'github', host: 'github.com', owner })}`

export const reviewTargets = {
  policies: policiesPage(policyOwners.administrator),
  policiesViewer: policiesPage(policyOwners.viewer),
  policiesEmpty: policiesPage(policyOwners.empty),
  policiesLarge: policiesPage(policyOwners.large),
  releaseFilters: `/releases?${new URLSearchParams([
    ['repository', 'github.com/acme/missing-evidence'],
    ['repository', 'github.com/acme/failing-evidence'],
    ['sender', 'ci@example.com'],
    ['evidence', 'none'],
    ['evidence', 'FAIL'],
    ['q', 'acme 1.0'],
  ])}`,
  releasesNoMatch: '/releases?sender=unrecorded-sender',
  repositoryFilters: `/repositories?${new URLSearchParams([
    ['status', 'current'],
    ['status', 'unknown'],
    ['monitoring', 'ignored'],
    ['archived', ''],
  ])}`,
  repositoriesNoMatch: '/repositories?monitoring=lenient&status=pending',
  repositoryAssignment: `/repositories?${new URLSearchParams({
    assignment: JSON.stringify([
      policySource.source,
      policySource.path,
      policySource.ref,
      0,
    ]),
    outcome: 'outdated',
  })}`,
  deploymentFilters: `/deployments?${new URLSearchParams([
    ['target', JSON.stringify([deployOwner, 'staging'])],
    [
      'target',
      JSON.stringify([deploymentFixtures[8].owner, deploymentFixtures[8].name]),
    ],
    ['evidence', 'No evidence'],
    ['evidence', 'release not recorded'],
  ])}`,
  rulesAdoption: '/rules?preview=rules-adoption&archived=',
  ruleFilters: `/rules?${new URLSearchParams({ q: 'review', kind: 'review' })}`,
  rulesArchived: `/rules?${new URLSearchParams({ archived: '' })}`,
  rulesOlderVersion: `/rules?${new URLSearchParams({ q: 'tabulator' })}`,
  navigation: `/deployments?${new URLSearchParams({ preview: 'navigation' })}`,
  repository: `?${new URLSearchParams({ repository: releaseRepository })}`,
  repositoryHooks: `?${new URLSearchParams({ repository: 'github.com/acme/widget' })}`,
  repositoryPoints: `?${new URLSearchParams({ repository: pointRepository })}`,
  repositoryLong: `?${new URLSearchParams({ repository: `github.com/${longOwner}/${longName}` })}`,
  repositoryOtherHost: `?${new URLSearchParams({ repository: 'gitlab.com/acme/elsewhere' })}`,
  repositorySomeSections: `?${new URLSearchParams({ repository: 'github.com/acme/missing-evidence' })}`,
  repositoryLenient: `?${new URLSearchParams({ repository: 'github.com/acme/stale-sync' })}`,
  repositoryException: `?${new URLSearchParams({ repository: 'github.com/acme/lenient-overdue' })}`,
  repositoryIgnored: `?${new URLSearchParams({ repository: 'github.com/acme/never-synced' })}`,
  repositoryStageSoon: `?${new URLSearchParams({ repository: 'github.com/acme/policy-stage-soon' })}`,
  repositoryWaiverSoon: `?${new URLSearchParams({ repository: 'github.com/acme/policy-waiver-soon' })}`,
  repositoryPolicyMet: `?${new URLSearchParams({ repository: 'github.com/acme/policy-met' })}`,
  repositoryStageLater: `?${new URLSearchParams({ repository: 'github.com/acme/policy-stage-later' })}`,
  repositoryUnpolicedAdministered: `?${new URLSearchParams({ repository: unpolicedAdministeredRepository })}`,
  repositoryWaived: `?${new URLSearchParams({ repository: 'github.com/acme/policy-waived' })}`,
  repositoryWaiverExpired: `?${new URLSearchParams({ repository: 'github.com/acme/policy-waiver-expired' })}`,
  repositoryPending: `?${new URLSearchParams({ repository: 'github.com/acme/pending' })}`,
  repositoryNeverIntegrated: `?${new URLSearchParams({ repository: 'github.com/acme/no-records' })}`,
  repositoryArchived: `?${new URLSearchParams({ repository: archivedRepository })}`,
  commit: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: commitId })}`,
  commitVerification: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: verificationCommitId })}`,
  commitUnknown: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: sha('f') })}`,
  commitPushed: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: pushCommitId })}`,
  commitPushedOnce: `/v1/commits/detail?${new URLSearchParams({ repository: commitRepository, commit: pushedCommit('a1') })}`,
  release: `/v1/releases/detail?${new URLSearchParams({ repository: releaseRepository, version: '2.0' })}`,
  attestation: `/v1/attestations/${uuid(130)}`,
  attestationPassed: fixtureTargets.details[1],
  attestationError: fixtureTargets.details[3],
  attestationHook: `/v1/attestations/${history.find((summary) => summary.execution_points.includes('pre-commit'))?.id}`,
  attestationUnlinkedHook: `/v1/attestations/${history.find((summary) => summary.execution_points.includes('commit-msg') && !summary.commit)?.id}`,
  attestationLong: `/v1/attestations/${history.find((summary) => summary.repository.includes(longName))?.id}`,
  advisoryReview: `/v1/rules/detail?${new URLSearchParams(identity('reviews/docs', 'docs-review'))}`,
  rule: `/v1/rules/detail?${new URLSearchParams(identity('reviews/design', 'design-review'))}`,
  ruleLong: `/v1/rules/detail?${new URLSearchParams(
    identity(
      'checks/long',
      'rule-with-a-very-long-identifier-that-needs-to-wrap-on-narrow-screens',
    ),
  )}`,
  ruleEncoded: `/v1/rules/detail?${new URLSearchParams(identity('checks/c++&tools', 'encoded-path'))}`,
  ruleVersions: `/v1/rules/detail?${new URLSearchParams(identity('checks/versions', 'three-part-versions'))}`,
  ruleFiles: `/v1/rules/detail?${new URLSearchParams(identity('checks/registered', 'registered-files'))}`,
  ruleExternal: `/v1/rules/detail?${new URLSearchParams(identity('checks/external', 'external-source', undefined, 'gitlab.com/please-behave/rules'))}`,
  ruleMissing: `/v1/rules/detail?${new URLSearchParams(missingRule)}`,
  ruleSet: `/v1/rule-sets/detail?${new URLSearchParams(identity('sets/baseline', 'baseline'))}`,
}

export const fixtureCounts = {
  latestReleases: latestReleases.length,
  deployments: currentDeployments.length,
}

export const statusPillLabels = [
  'PASS',
  'FAIL',
  'ERROR',
  'WARN',
  'NOT_RUN',
  'release not recorded',
  'No evidence',
  'Verified',
  'Unverified',
  'Complete',
  'Incomplete',
  'API key',
  'FUTURE_STATUS_WITH_A_LONG_REPORTED_VALUE_THAT_NEEDS_TO_WRAP_IN_NARROW_COLUMNS',
]

const chartDay = (offset) =>
  new Date(Date.UTC(2026, 10, 20 + offset)).toISOString().slice(0, 10)

/** A repeatable value between 0 and `range`, so dense chart fixtures stay stable. */
const chartNoise = (seed, range) => Math.abs((seed * 7919) % 104_729) % range

const denseRepositories = Array.from(
  { length: 24 },
  (_, index) => `github.com/acme/service-${String(index + 1).padStart(2, '0')}`,
)

/** Chart data in the shape of the chart components, with typical, empty and dense cases. */
export const chartFixtures = {
  timeSeries: {
    typical: {
      heading: 'Is compliance improving?',
      start: chartDay(0),
      end: chartDay(20),
      forecastFrom: chartDay(17),
      valueLabel: 'Repositories',
      stacked: true,
      series: [
        ['met', 'Met', 'passed', (day) => 8 + Math.floor(day / 3)],
        [
          'failing',
          'Failing',
          'failed',
          (day) => Math.max(1, 6 - Math.floor(day / 4)),
        ],
        ['exempt', 'Exempt', 'allowed', (day) => (day > 9 ? 2 : 1)],
        ['no-evidence', 'No evidence', 'not-run', (day) => (day < 5 ? 3 : 1)],
      ].map(([key, label, tone, value]) => ({
        key,
        label,
        tone,
        values: Array.from({ length: 21 }, (_, day) => value(day)),
      })),
    },
    line: {
      heading: 'How many hook runs did not pass?',
      start: chartDay(0),
      end: chartDay(13),
      valueLabel: 'Runs',
      stacked: false,
      series: [
        {
          key: 'pre-commit',
          label: 'pre-commit',
          tone: 'warning',
          values: [4, 6, 3, 8, 5, 2, 0, 1, 7, 9, 4, 3, 2, 5],
        },
        {
          key: 'pre-push',
          label: 'pre-push',
          tone: 'failed',
          values: [1, 0, 2, 1, 3, 0, 0, 0, 2, 1, 1, 0, 0, 1],
        },
      ],
    },
    empty: {
      heading: 'Is compliance improving?',
      start: chartDay(0),
      end: chartDay(20),
      valueLabel: 'Repositories',
      stacked: true,
      series: [],
    },
    dense: {
      heading: 'Is compliance improving over the quarter?',
      start: chartDay(0),
      end: chartDay(89),
      forecastFrom: chartDay(80),
      valueLabel: 'Repositories',
      stacked: true,
      series: [
        ['met', 'Met', 'passed', 900],
        ['failing', 'Failing', 'failed', 140],
        ['exempt', 'Exempt', 'allowed', 40],
        ['no-evidence', 'No evidence', 'not-run', 60],
      ].map(([key, label, tone, range], index) => ({
        key,
        label,
        tone,
        values: Array.from(
          { length: 90 },
          (_, day) => range / 2 + chartNoise(day * 4 + index + 1, range / 2),
        ),
      })),
    },
  },
  rankedBars: {
    typical: {
      heading: 'Which rules fail most often?',
      labelHeading: 'Rule',
      valueHeading: 'Failures',
      items: [
        ['format', 'format · 2.1', 42],
        ['lint', 'lint · 3.0', 87],
        ['tests', 'tests · 1.4', 15],
        ['licenses', 'licenses · 1.0', 3],
        ['secrets', 'secrets · 4.2', 0],
      ].map(([key, label, value]) => ({
        key,
        label,
        href: `/rules/detail?rule=${key}`,
        value,
      })),
    },
    empty: {
      heading: 'Which rules fail most often?',
      labelHeading: 'Rule',
      valueHeading: 'Failures',
      items: [],
    },
    dense: {
      heading: 'Which repositories have the most hook runs that did not pass?',
      labelHeading: 'Repository',
      valueHeading: 'Runs not passed',
      items: denseRepositories.map((repository, index) => ({
        key: repository,
        label: repository,
        href: `/repositories/detail?repository=${repository}`,
        value: chartNoise(index + 3, 12_000),
      })),
    },
  },
  intervalTimeline: {
    typical: {
      heading: 'Since when does a repository fail?',
      labelHeading: 'Repository',
      start: chartDay(0),
      end: chartDay(29),
      rows: [
        {
          key: 'api',
          label: 'github.com/acme/api',
          href: '/repositories/detail?repository=github.com/acme/api',
          intervals: [
            {
              start: chartDay(-5),
              end: chartDay(4),
              state: 'Failing',
              tone: 'failed',
            },
            { start: chartDay(12), state: 'Failing', tone: 'failed' },
          ],
        },
        {
          key: 'web',
          label: 'github.com/acme/web',
          href: '/repositories/detail?repository=github.com/acme/web',
          intervals: [
            {
              start: chartDay(3),
              end: chartDay(10),
              state: 'Exempt',
              tone: 'allowed',
            },
            {
              start: chartDay(26),
              state: 'Failing',
              tone: 'failed',
              forecast: true,
            },
          ],
        },
        {
          key: 'docs',
          label: 'github.com/acme/docs',
          intervals: [],
        },
      ],
    },
    empty: {
      heading: 'Since when does a repository fail?',
      labelHeading: 'Repository',
      start: chartDay(0),
      end: chartDay(29),
      rows: [],
    },
    dense: {
      heading: 'Which repositories were exempt this quarter?',
      labelHeading: 'Repository',
      start: chartDay(0),
      end: chartDay(89),
      rows: denseRepositories.map((repository, index) => ({
        key: repository,
        label: repository,
        intervals: [0, 1, 2].map((part) => {
          const start = part * 30 + chartNoise(index * 3 + part + 1, 12)
          const length = 2 + chartNoise(index * 5 + part + 2, 14)
          const open = part === 2 && index % 3 === 0
          return {
            start: chartDay(start),
            ...(open ? {} : { end: chartDay(start + length) }),
            state: part === 1 ? 'Waived' : 'Lenient',
            tone: part === 1 ? 'warning' : 'allowed',
            ...(part === 2 && index % 4 === 1 ? { forecast: true } : {}),
          }
        }),
      })),
    },
  },
}
