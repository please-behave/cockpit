import {
  localRuleSource,
  longName,
  longOwner,
  longText,
  markup,
  ruleSource,
  sha,
  sharedRowRepository,
} from './base.mjs'

export const rules = [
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
  rule('check', 'checks/security', 'no-secrets', ['1.0'], {
    name: 'No secrets in the repository',
    owners: [undefined],
  }),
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
      owners: ['design-review-key', ruleSource, ruleSource, ruleSource],
    },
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
  rule('review', `reviews/${longName}`, `review-${longName}`, ['1.0', '1.1'], {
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
    owners: [ruleSource, `github.com/${longOwner}/${longName}`],
  }),
  rule('check', 'checks/markup', 'markup', ['1.0'], {
    name: `<b>${markup}</b>`,
    description: `<script>alert(1)</script> ${markup}`,
    knowledge: {
      purpose: markup,
      conditions: [{ statement: '<b>bold</b>', rationale: markup }],
      references: [`<a href="javascript:alert(1)">${markup}</a>`],
    },
    owners: [markup],
  }),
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
  rule('check', 'checks/local', 'build-reproducible', ['1.0'], {
    source: sharedRowRepository,
    name: 'Build is reproducible',
    description: 'Two builds are equal.',
  }),
  rule('check', 'checks/local', 'port-list', ['1.0'], {
    source: sharedRowRepository,
    name: 'Ports are listed',
    description: 'Every open port is listed.',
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

function rule(kind, path, id, versions, fields) {
  const {
    owners = versions.map(() => fields.source ?? ruleSource),
    ...ruleFields
  } = fields
  return versions.map((version, index) => ({
    source: ruleSource,
    path,
    id,
    version,
    kind,
    ...ruleFields,
    ...(owners[index] === undefined ? {} : { owner: owners[index] }),
    ...(index === versions.length - 1 || !ruleFields.name
      ? {}
      : { name: `${ruleFields.name} (older)` }),
    digest: `v1:sha256:${String(index + 1).repeat(64)}`,
    commit: sha(String(index + 1)),
    registered_at: `2026-0${index + 1}-1${index}T09:30:00Z`,
    results: [],
  }))
}

function failed(executionPoint, runs, failures, lastFailureAt) {
  return {
    execution_point: executionPoint,
    runs,
    failures,
    last_failure_at: lastFailureAt,
    never_failed: false,
  }
}

function neverFailed(executionPoint, runs) {
  return {
    execution_point: executionPoint,
    runs,
    failures: 0,
    never_failed: true,
  }
}

// A failing rule: the older versions kept their counts, the newest has two failing points and one clean point.
const failingResults = [
  [failed('pre-commit', 12, 3, '2026-02-03T08:15:00Z')],
  [
    failed('pre-commit', 140, 9, '2026-03-20T10:00:00Z'),
    neverFailed('pre-push', 38),
  ],
  [
    failed('pre-commit', 1204, 87, '2026-12-14T16:42:10Z'),
    failed('pre-push', 611, 4, '2026-12-01T09:05:00Z'),
    failed(
      'continuous-integration-pipeline-on-protected-branches',
      1,
      1,
      '2026-12-16T07:00:00Z',
    ),
    neverFailed('commit-msg', 1204),
  ],
]
for (const [index, version] of rules
  .find(([first]) => first.id === 'versioned-review')
  .entries()) {
  version.results = failingResults[index]
}

// A rule that never failed, and a version nobody has run yet (empty results).
rules.find(([first]) => first.id === 'indentation-style')[1].results = [
  neverFailed('pre-commit', 531),
  neverFailed('pre-push', 1),
]

// A review that could not run: the reports name its results at pre-push, which only ever end in errors.
rules.find(([first]) => first.id === 'design-review').at(-1).results = [
  failed('pre-push', 300, 36, '2026-12-18T10:00:00Z'),
]

// Only the first version mentions tabulators, so a search finds it through an older version.
// The Rules view lists only rules that belong to a Rule Set, so the rule has to be a member of one.
rules.find(([first]) => first.id === 'design-review')[0].description =
  'A reviewer rejects tabulator characters in the changed files.'

export const identity = (path, id, version, source = ruleSource) => ({
  source,
  path,
  id,
  ...(version ? { version } : {}),
})

export const scan = {
  through:
    Math.max(
      ...rules.flat().map((version) => Date.parse(version.registered_at)),
    ) * 1000,
  registrations: rules.flat().length,
}
