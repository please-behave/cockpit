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

/** The runs of a rule per day with the failed and the not run ones in front, as the rule page draws them: a day without runs has none. */
function dailyResults(days, runsOn) {
  const runs = Array.from({ length: days }, (_, day) => runsOn(day))
  return {
    heading: 'How often did it run, fail and not run per day?',
    start: chartDay(0),
    end: chartDay(days - 1),
    valueLabel: 'Results',
    stacked: false,
    bars: true,
    series: [
      ['runs', 'Runs', 'neutral', (count) => count],
      [
        'failed',
        'Failed',
        'failed',
        (count, day) => (day % 3 === 0 ? Math.ceil(count / 3) : 0),
      ],
      [
        'could-not-run',
        'Could not run',
        'error',
        (count, day) => (day % 5 === 1 && count > 0 ? 1 : 0),
      ],
    ].map(([key, label, tone, part]) => ({
      key,
      label,
      tone,
      values: runs.map((count, day) => part(count, day)),
    })),
  }
}

/** Chart data in the shape of the chart components, with typical, empty and dense cases. */
export const chartFixtures = {
  sparkline: {
    typical: {
      label: 'To fix',
      tone: 'failed',
      start: chartDay(0),
      end: chartDay(29),
      values: Array.from(
        { length: 30 },
        (_, dayIndex) => 9 - Math.floor(dayIndex / 8) + (dayIndex % 5 === 3),
      ),
    },
    level: {
      label: 'In order',
      tone: 'passed',
      start: chartDay(0),
      end: chartDay(29),
      values: Array.from({ length: 30 }, () => 9),
    },
    partial: {
      label: 'Not checked',
      tone: 'not-run',
      start: chartDay(0),
      end: chartDay(29),
      values: Array.from({ length: 30 }, (_, dayIndex) =>
        dayIndex < 12 || dayIndex === 20 ? null : 3 + (dayIndex % 3),
      ),
    },
    short: {
      label: 'To fix',
      tone: 'failed',
      start: chartDay(0),
      end: chartDay(29),
      values: Array.from({ length: 30 }, (_, dayIndex) =>
        dayIndex < 24 ? null : 4,
      ),
    },
  },
  timeSeries: {
    typical: {
      heading: 'Is compliance improving?',
      start: chartDay(0),
      end: chartDay(20),
      forecastFrom: chartDay(17),
      valueLabel: 'Repositories',
      stacked: true,
      series: [
        ['met', 'Met', 'passed', (dayIndex) => 8 + Math.floor(dayIndex / 3)],
        [
          'failing',
          'Failing',
          'failed',
          (dayIndex) => Math.max(1, 6 - Math.floor(dayIndex / 4)),
        ],
        ['exempt', 'Exempt', 'allowed', (dayIndex) => (dayIndex > 9 ? 2 : 1)],
        [
          'no-evidence',
          'No evidence',
          'not-run',
          (dayIndex) => (dayIndex < 5 ? 3 : 1),
        ],
      ].map(([key, label, tone, value]) => ({
        key,
        label,
        tone,
        values: Array.from({ length: 21 }, (_, dayIndex) => value(dayIndex)),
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
    outcomes: {
      heading: 'How many required Rule Sets were not met per day?',
      start: chartDay(0),
      end: chartDay(29),
      valueLabel: 'Rule Sets',
      stacked: true,
      series: [
        ['failing', 'Not passed in full', 'failed', 3, {}],
        ['outdated', 'Version too old', 'failed', 4, { pattern: 'hatched' }],
        ['missing', 'Not adopted', 'failed', 3, { pattern: 'dotted' }],
        [
          'no-evidence',
          'No CI run',
          'warning',
          2,
          { pattern: 'forced-stripes' },
        ],
        ['waived', 'Waived', 'allowed', 2, { tableOnly: true }],
        ['met', 'Met', 'passed', 20, { tableOnly: true }],
      ].map(([key, label, tone, level, form], index) => ({
        key,
        label,
        tone,
        ...form,
        values: Array.from(
          { length: 30 },
          (_, dayIndex) => level + ((dayIndex + index * 3) % 3),
        ),
      })),
      markers: [
        [5, 'security · 2.0 required'],
        [14, 'release-checks · 1.1 required'],
        [14, 'licensing · 3.0 required'],
        [20, 'baseline · 2.0 required'],
        [21, 'tests · 1.4 required'],
      ].map(([day, label]) => ({ date: chartDay(day), label })),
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
          (_, dayIndex) =>
            range / 2 + chartNoise(dayIndex * 4 + index + 1, range / 2),
        ),
      })),
    },
  },
  dailyBars: {
    typical: dailyResults(14, (day) =>
      day % 7 > 4 || day === 9 ? 0 : 3 + (day % 4) * 2,
    ),
    empty: {
      ...dailyResults(14, () => 0),
      series: [],
    },
    dense: dailyResults(90, (day) =>
      day % 7 > 4 ? 0 : 20 + chartNoise(day + 1, 60),
    ),
  },
  rankedBars: {
    typical: {
      heading: 'Which rules fail most often?',
      headings: { label: 'Rule', value: 'Failures' },
      noun: 'rules',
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
    share: {
      heading:
        'Which repositories had the highest share of commits without local runs?',
      headings: { label: 'Repository', value: 'Commits without local runs' },
      noun: 'repositories',
      unit: '%',
      items: [33.3, 27.8, 100, 12.5, 0, 50, 8.3, 66.7].map((value, index) => ({
        key: `share-${index}`,
        label: `github.com/acme/service-${index + 1}`,
        value,
      })),
    },
    empty: {
      heading: 'Which rules fail most often?',
      headings: { label: 'Rule', value: 'Failures' },
      noun: 'rules',
      items: [],
    },
    dense: {
      heading: 'Which repositories have the most hook runs that did not pass?',
      headings: { label: 'Repository', value: 'Runs not passed' },
      noun: 'repositories',
      items: denseRepositories.map((repository, index) => ({
        key: repository,
        label: repository,
        href: `/repositories/detail?repository=${repository}`,
        value: chartNoise(index + 3, 12_000),
      })),
    },
  },
  shareBar: {
    typical: { value: 16, total: 22 },
    zero: { value: 0, total: 22 },
    full: { value: 22, total: 22 },
    oneOfMany: { value: 1, total: 400 },
    allButOne: { value: 399, total: 400 },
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
    history: {
      heading: 'How did the state, the requirements and monitoring change?',
      labelHeading: 'Row',
      start: chartDay(0),
      end: chartDay(29),
      markers: [
        { date: chartDay(9), row: 'baseline', label: '2.0 required' },
        { date: chartDay(22), row: 'security', label: '1.5 required' },
      ],
      rows: [
        {
          key: 'state',
          label: 'State',
          group: 'State of the repository',
          tall: true,
          intervals: [
            {
              start: chartDay(0),
              end: chartDay(9),
              state: 'In order',
              tone: 'passed',
            },
            {
              start: chartDay(9),
              end: chartDay(15),
              state: 'To fix',
              tone: 'failed',
            },
            {
              start: chartDay(15),
              state: 'Not checked: never set up',
              legend: 'Not checked',
              tone: 'not-run',
            },
          ],
        },
        {
          key: 'baseline',
          label: 'baseline',
          group: 'Each requirement',
          intervals: [
            {
              start: chartDay(0),
              end: chartDay(9),
              state: 'Met',
              tone: 'passed',
            },
            {
              start: chartDay(9),
              end: chartDay(22),
              state: 'Version too old',
              legend: 'Not met',
              tone: 'failed',
            },
            { start: chartDay(22), state: 'Waived', tone: 'allowed' },
          ],
        },
        {
          key: 'release',
          label: 'release-checks',
          group: 'Each requirement',
          intervals: [
            {
              start: chartDay(0),
              end: chartDay(4),
              state: 'No CI run',
              tone: 'warning',
            },
            {
              start: chartDay(4),
              state: 'Not passed in full',
              legend: 'Not met',
              tone: 'failed',
            },
          ],
        },
        {
          key: 'monitoring',
          label: 'Monitoring',
          intervals: [
            { start: chartDay(18), state: 'Lenient', tone: 'allowed' },
          ],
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
