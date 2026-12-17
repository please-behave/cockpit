import { afterEach, expect, test, vi } from 'vitest'
import {
  fixtureTargets,
  respond,
  unpolicedAdministeredRepository,
  unpolicedRepository,
} from '../../../tools/preview/fixtures.mjs'
import type {
  RepositoryOverview,
  RepositoryOverviewEntry,
  RepositoryRuleSets,
} from '../api/client'
import { dashboardHealth } from '../repository-health'
import {
  releasePath,
  repositoryPath,
  Router,
  ruleSetPath,
} from '../views/router'
import type { CommitLink } from './pb-commit-link'
import type { RelativeTime } from './pb-relative-time'
import type { RepoChip } from './pb-repo-chip'
import { RepositoryMap } from './pb-repository-map'
import type { RuleSetChip } from './pb-rule-set-chip'
import type { StatusPill } from './pb-status-pill'
import type { Tooltip } from './pb-tooltip'
import type { Widget } from './pb-widget'

const { repositories } = respond(fixtureTargets.repositoryMap)!
  .body as RepositoryOverview
const completed = respond(fixtureTargets.completedRuleSets)!
  .body as RepositoryRuleSets[]
const fixture = (name: string) =>
  repositories.find((entry) => entry.repository.endsWith(`/${name}`))!

async function mount(
  entries: RepositoryOverviewEntry[] = [...repositories].reverse(),
) {
  const map = new RepositoryMap()
  map.repositories = entries
  map.setsByRepository = new Map(
    completed.map(({ repository, sets }) => [repository, sets]),
  )
  document.body.append(map)
  await map.updateComplete
  const root = map.shadowRoot!
  const chips = [...root.querySelectorAll<RepoChip>('pb-repo-chip')]
  await Promise.all(chips.map((chip) => chip.updateComplete))
  return { map, root, chips }
}

async function mountChip(name: string) {
  const { chips } = await mount()
  const chip = chips.find((candidate) => candidate.entry === fixture(name))!
  const root = chip.shadowRoot!
  const link = root.querySelector<HTMLAnchorElement>('.repository-name')!
  const tooltip = root.querySelector<Tooltip>('pb-tooltip')!
  await tooltip.updateComplete
  const popup = tooltip.shadowRoot!.querySelector<HTMLElement>('[popover]')!
  const preview = root.querySelector<HTMLElement>('.preview')!
  return { chip, link, tooltip, popup, preview }
}

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// @verifies REQ-0015, REQ-0017, REQ-0019.
test('groups the map by worst health, with a heading and counts for each organization', async () => {
  const { root, chips } = await mount()
  const widget = root.querySelector<Widget>('pb-widget')!
  await widget.updateComplete
  expect(
    widget
      .shadowRoot!.querySelector('section')
      ?.getAttribute('aria-labelledby'),
  ).toBe('widget-heading')
  expect(widget.shadowRoot!.querySelector('h2')?.textContent).toBe(
    'Repository map',
  )
  const acme = repositories.filter(
    ({ repository }) => repository.split('/').at(-2) === 'acme',
  )
  expect(root.querySelectorAll('ul > li')).toHaveLength(repositories.length)
  expect(root.querySelector('a[href^="/repositories?"]')).toBeNull()
  const failed = repositories.find(
    (entry) => entry.latest_check?.overall === 'FAIL',
  )!.repository
  const markupOwner = '<img src=x onerror=alert(1)>'
  expect(
    [...root.querySelectorAll('h3')]
      .map((heading) => heading.textContent)
      .filter((name) => !name?.startsWith('unpolicied')),
  ).toEqual(['acme', failed.split('/').at(-2), markupOwner, 'b>'])
  expect(root.querySelector('h3 img')).toBeNull()
  expect(
    [...root.querySelectorAll('.counts span')]
      .slice(0, 4)
      .map((span) => span.textContent),
  ).toEqual(
    (['failed', 'warning', 'not-run', 'passed'] as const).map(
      (status) =>
        `${
          acme.filter((entry) => dashboardHealth(entry) === status).length
        } ${{ failed: 'Fail', warning: 'Warn', 'not-run': 'Not run', passed: 'Pass' }[status]}`,
    ),
  )
  const named = [
    'github.com/acme/gadget',
    'github.com/acme/no-records',
    'github.com/acme/overdue-final',
    'github.com/acme/return-navigation',
    'github.com/acme/widget',
    'gitlab.com/acme/elsewhere',
    'github.com/acme/never-synced',
    'github.com/acme/stale-sync',
    repositories.find((entry) =>
      entry.repository.includes('long-repository-name-'),
    )!.repository,
    'github.com/acme/pending',
    failed,
    `github.com/${markupOwner}/gadget`,
    repositories.find((entry) => entry.repository.startsWith('<b>'))!
      .repository,
  ]
  const listed = chips.map((chip) => chip.entry!.repository)
  expect(listed).toHaveLength(repositories.length)
  expect(listed.filter((repository) => named.includes(repository))).toEqual(
    named,
  )
})

test('caps sorted sections and their chips while retaining full section counts', async () => {
  const { repositories: entries } = respond(
    `${fixtureTargets.repositoryOverview}?preview=dashboard-capped`,
  )!.body as RepositoryOverview
  const monitored = entries.filter(({ monitoring }) => monitoring !== 'ignored')
  const { root, chips } = await mount(monitored)
  const owners = new Set(
    monitored.map(({ repository }) => repository.split('/').at(-2)),
  )
  const sections = [...root.querySelectorAll('.organizations > section')]
  expect(sections).toHaveLength(10)
  expect(sections[0]!.querySelector('h3')?.textContent).toBe('acme')
  const acme = monitored.filter(
    ({ repository }) => repository.split('/').at(-2) === 'acme',
  )
  const acmeChips = chips.filter(
    ({ entry }) => entry!.repository.split('/').at(-2) === 'acme',
  )
  expect(acmeChips).toHaveLength(24)
  expect(acmeChips.map(({ entry }) => entry)).toEqual(
    acme
      .toSorted((a, b) => {
        const groups = ['failed', 'warning', 'not-run', 'exception', 'passed']
        return (
          groups.indexOf(dashboardHealth(a)) -
            groups.indexOf(dashboardHealth(b)) ||
          a.repository
            .split('/')
            .at(-1)!
            .localeCompare(b.repository.split('/').at(-1)!)
        )
      })
      .slice(0, 24),
  )
  const sectionLink = sections[0]!.querySelector<HTMLAnchorElement>('a')!
  expect(sectionLink.textContent).toBe(`and ${acme.length - 24}\u00a0more`)
  expect(new URL(sectionLink.href).searchParams.get('organization')).toBe(
    'acme',
  )
  expect(
    [...sections[0]!.querySelectorAll('.counts span')].reduce(
      (sum, label) => sum + Number.parseInt(label.textContent!, 10),
      0,
    ),
  ).toBe(acme.length)
  expect(root.querySelector('pb-widget > p > a')?.textContent).toBe(
    `and ${owners.size - 10}\u00a0more\u00a0organizations`,
  )
})

test('breaks case-only ties by original code points in organization, repository and platform order', async () => {
  const base = fixture('pending')
  const entries = (
    [
      ['gitlab.com/alpha/z', 'gitlab'],
      ['gitlab.com/Alpha/a', 'gitlab'],
      ['github.com/Alpha/a', 'github'],
      ['gitlab.com/Alpha/A', 'gitlab'],
      ['github.com/Alpha/a', 'GitHub'],
    ] as const
  ).map(([repository, platform]) => ({ ...base, repository, platform }))
  const { root, chips } = await mount(entries)
  expect(
    [...root.querySelectorAll('h3')].map((heading) => heading.textContent),
  ).toEqual(['Alpha', 'alpha'])
  expect(chips.map((chip) => chip.entry)).toEqual([
    entries[3],
    entries[4],
    entries[2],
    entries[1],
    entries[0],
  ])
})

test('names a single organization above its repository names without repeating health counts', async () => {
  const { repositories: single } = respond(
    fixtureTargets.repositoryOverview +
      '?preview=dashboard-single-organization',
  )!.body as RepositoryOverview
  const { root, chips } = await mount(single)
  expect(root.querySelector('h3')?.textContent).toBe('acme')
  expect(root.querySelector('.counts')).toBeNull()
  expect(chips).toHaveLength(single.length)
  expect(
    chips.every(
      (chip) => !chip.shadowRoot!.querySelector('.repository-prefix'),
    ),
  ).toBe(true)
})

const sectionLink = (root: ShadowRoot, name: string) =>
  [...root.querySelectorAll('pb-section')]
    .find((section) => section.querySelector('h3')?.textContent === name)!
    .shadowRoot!.querySelector<HTMLAnchorElement>('a')

// @verifies REQ-0019, REQ-0046.
test('links the policies page of an organization with a policy, or one the viewer administers', async () => {
  const { root } = await mount()
  const owner = (name: string) => sectionLink(root, name)
  expect(owner('acme')?.getAttribute('href')).toBe(
    '/organizations/policies?platform=github&host=github.com&owner=acme',
  )
  expect(owner('acme')?.textContent).toBe('Policies')
  expect(owner('unpolicied-admin')?.getAttribute('href')).toBe(
    '/organizations/policies?platform=github&host=github.com&owner=unpolicied-admin',
  )
})

// @verifies REQ-0019, REQ-0046.
test('shows no policies link for an organization without a policy and without administration', async () => {
  const { root } = await mount()
  expect(sectionLink(root, 'unpolicied')).toBeNull()
  expect(
    root.querySelector('a[href^="/organizations/policies"][slot="metadata"]'),
  ).toBeNull()
})

// @verifies REQ-0019, REQ-0046.
test('decides the policies link from entries the map hides', async () => {
  const plain = repositories.find(
    ({ repository }) => repository === unpolicedRepository,
  )!
  const hidden = {
    ...plain,
    repository: 'github.com/unpolicied/hidden',
    monitoring: 'ignored' as const,
    policy: { outcome: 'missing' as const, reasons: [] },
  }
  const map = new RepositoryMap()
  map.repositories = [plain]
  map.overview = [plain, hidden]
  document.body.append(map)
  await map.updateComplete
  expect(
    map
      .shadowRoot!.querySelector('pb-section')!
      .shadowRoot!.querySelector('a')
      ?.getAttribute('href'),
  ).toBe(
    '/organizations/policies?platform=github&host=github.com&owner=unpolicied',
  )
  expect(unpolicedAdministeredRepository).toContain('unpolicied-admin')
})

// @verifies REQ-0019.
test('marks an exception with a neutral indicator and explains the suppressed finding', async () => {
  const capped = respond(
    `${fixtureTargets.repositoryOverview}?preview=dashboard-capped`,
  )!.body as RepositoryOverview
  const exception = capped.repositories.find(({ repository }) =>
    repository.endsWith('/lenient-overdue'),
  )!
  const { chips } = await mount([exception])
  const root = chips[0]!.shadowRoot!
  expect(root.querySelector<StatusPill>('.chip > pb-status-pill')!.status).toBe(
    'EXCEPTION',
  )
  expect(root.querySelector('.preview')!.textContent).toMatch(
    /Suppressed finding: Overdue \(step 4\u00a0of 4\)\. Note: Not part of the release process/u,
  )
})

test.each([
  ['gadget', 'cross', 'Fail', 'Current', 'ERROR'],
  ['no-records', 'cross', 'Fail', 'Never integrated', 'No evidence'],
  ['overdue-final', 'cross', 'Fail', 'Overdue (step 4\u00a0of 4)', 'PASS'],
  ['widget', 'warning', 'Warn', 'Overdue (step 1\u00a0of 4)', 'PASS'],
  ['never-synced', 'circle', 'Not run', 'Unknown', 'No evidence'],
  ['elsewhere', 'circle', 'Not run', 'Unknown · Not managed', 'PASS'],
  ['pending', 'check', 'Pass', 'Pending', undefined],
  ['return-navigation', 'cross', 'Fail', 'Current', 'PASS'],
])(
  'shows the health symbol, accessible name and preview state for %s',
  async (name, icon, health, state, verdict) => {
    const { chip, link, preview } = await mountChip(name)
    const { repository } = fixture(name)
    const outcome = chip.shadowRoot!.querySelector(
      '.chip > pb-status-pill',
    )?.shadowRoot
    expect(outcome?.querySelector('pb-icon')?.getAttribute('name')).toBe(icon)
    expect(outcome?.querySelector('.pill span')?.textContent).toBe(health)
    expect(link.textContent).toBe(name)
    expect(chip.shadowRoot!.querySelector('.repository-prefix')).toBeNull()
    expect(link.getAttribute('aria-label')).toBe(repository)
    expect(link.getAttribute('href')).toBe(repositoryPath(repository))
    expect(preview.querySelector('.preview-name')?.textContent).toBe(repository)
    expect(preview.textContent).toContain(state)
    expect(preview.querySelector<StatusPill>('pb-status-pill')?.status).toBe(
      verdict,
    )
  },
)

test.each([
  ['return-navigation', '2.0', 'production'],
  ['gadget', '1.0', null],
  ['pending', null, 'staging'],
  ['no-records', null, null],
])(
  'shows only the available release and deployment facts for %s',
  async (name, version, target) => {
    const { preview } = await mountChip(name)
    const entry = fixture(name)
    const facts = preview.querySelector('.facts')
    const anchor = facts?.querySelector('a') ?? null
    expect(Boolean(anchor)).toBe(Boolean(version))
    expect(anchor?.getAttribute('href') ?? null).toBe(
      version ? releasePath(entry.repository, version) : null,
    )
    const time = facts?.querySelector<RelativeTime>('pb-relative-time') ?? null
    expect(Boolean(time)).toBe(Boolean(target))
    expect(time?.value ?? null).toBe(
      target ? entry.latest_deployment!.received_at : null,
    )
    expect(facts?.textContent ?? '').toContain(target ?? '')
    expect(facts === null).toBe(!(version || target))
  },
)

// @verifies REQ-0028.
test('shows reported evidence, waiting details and completed Rule Sets when present', async () => {
  const { preview } = await mountChip('return-navigation')
  const entry = fixture('return-navigation')
  expect(preview.textContent).toContain('Reported')
  expect(preview.querySelector<CommitLink>('pb-commit-link')?.commit).toBe(
    entry.latest_check!.commit,
  )
  expect(preview.querySelector<RelativeTime>('pb-relative-time')?.value).toBe(
    entry.latest_check!.received_at,
  )
  const chips = [...preview.querySelectorAll<RuleSetChip>('pb-rule-set-chip')]
  const { sets } = completed.find(
    (item) => item.repository === entry.repository,
  )!
  expect(chips.map((chip) => [chip.label, chip.href])).toEqual(
    sets.map((set) => [
      `${set.name}\u00a0·\u00a0${set.version}`,
      ruleSetPath(set, set.version),
    ]),
  )
  expect(preview.querySelector('pb-rule-set-summary')).toBeNull()
  for (const chip of chips) {
    await chip.updateComplete
    expect(chip.shadowRoot!.querySelector('a')).not.toBeNull()
    const link = chip.shadowRoot!.querySelector('a')!
    const tooltip = link.closest<Tooltip>('pb-tooltip')!
    await tooltip.updateComplete
    link.focus()
    expect(
      tooltip.shadowRoot!.querySelector<HTMLElement>('[popover]')?.hidden,
    ).toBe(true)
    link.blur()
  }

  const { preview: waiting } = await mountChip('widget')
  const report = fixture('widget')
  expect(waiting.querySelector('pb-rule-set-chip')).toBeNull()
  expect(waiting.textContent).toContain(
    '2\u00a0observed\u00a0heads\u00a0since\u00a0evidence',
  )
  expect(
    waiting.querySelector<CommitLink>('.status-warning pb-commit-link')?.commit,
  ).toBe(report.head!.commit)
  expect(
    waiting.querySelector<RelativeTime>('pb-relative-time[duration]')?.value,
  ).toBe(report.pending_since)
})

test('opens on hover, retains keyboard focus in the preview and restores it on Escape', async () => {
  vi.useFakeTimers()
  const { chip, link, tooltip, popup, preview } =
    await mountChip('return-navigation')
  const hover = tooltip.shadowRoot!.querySelector('span')!
  hover.dispatchEvent(
    new PointerEvent('pointerenter', { pointerType: 'mouse' }),
  )
  vi.advanceTimersByTime(100)
  expect(popup.hidden).toBe(false)
  hover.dispatchEvent(
    new PointerEvent('pointerleave', { pointerType: 'mouse' }),
  )
  expect(popup.hidden).toBe(true)

  link.focus()
  expect(popup.hidden).toBe(false)
  const release = preview.querySelector('a')!
  release.focus()
  expect(popup.hidden).toBe(false)
  release.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      composed: true,
    }),
  )
  expect(popup.hidden).toBe(true)
  expect(chip.shadowRoot!.activeElement).toBe(link)
})

test('previews on the first tap, navigates on the second and dismisses on outside touch', async () => {
  const { chip, link, popup } = await mountChip('elsewhere')
  const navigate = vi.fn()
  const router = new Router(chip, navigate)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  router.connect()
  const tap = () =>
    link.dispatchEvent(
      new PointerEvent('click', {
        pointerType: 'touch',
        bubbles: true,
        composed: true,
        cancelable: true,
      }),
    )
  try {
    navigate.mockClear()
    expect(tap()).toBe(false)
    expect(popup.hidden).toBe(false)
    expect(navigate).not.toHaveBeenCalled()
    document.body.dispatchEvent(
      new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }),
    )
    expect(popup.hidden).toBe(true)
    tap()
    tap()
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      repositoryPath(fixture('elsewhere').repository),
      undefined,
      false,
    )
  } finally {
    router.disconnect()
  }
})

// @verifies REQ-0004.
test('renders fixture markup as text in the chip and preview', async () => {
  const { chips } = await mount()
  const chip = chips.find((candidate) =>
    candidate.entry!.repository.startsWith('<b>'),
  )!
  const root = chip.shadowRoot!
  expect(root.querySelector('.repository-name')?.textContent).toContain('<img')
  expect(root.querySelector('.preview-name')?.textContent).toBe(
    chip.entry!.repository,
  )
  expect(root.querySelector('img')).toBeNull()
})
