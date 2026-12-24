// @verifies REQ-0032, REQ-0033, REQ-0037.
import { afterEach, expect, test, vi } from 'vitest'
import { respond, reviewTargets } from '../../../tools/preview/fixtures.mjs'
import type { ReleaseSummary } from '../api/client'
import type { CommitVerdict } from '../api/commit-verdict'
import { CockpitApp } from '../components/app'
import type { DataTable } from '../components/pb-data-table'
import type { CalendarDate } from '../components/pb-date'
import { releasePath } from './evidence-address'

const path = reviewTargets.commit.slice(3)
const params = new URLSearchParams(path.split('?')[1])
const repository = params.get('repository')!
const commit = params.get('commit')!
const fixture = respond(reviewTargets.commitVerdict)!.body as CommitVerdict

afterEach(() => {
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const textOf = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/gu, ' ').trim()

async function open(answer: (url: string) => Response | undefined) {
  const fetch = vi.fn(
    async (url: string) => answer(url) ?? Response.json(respond(url)!.body),
  )
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector('pb-commit')!.shadowRoot!
  await vi.waitFor(() =>
    expect(root.querySelector('#released-today')).not.toBeNull(),
  )
  return { block: root.querySelector('#released-today')!, fetch }
}

const verdictAnswer = (body: unknown) => (url: string) =>
  url.startsWith('/v1/repositories/commit-verdict?')
    ? Response.json(body)
    : undefined

const full = (required: number, waived: number) => ({
  day: fixture.day,
  state: 'full',
  required,
  met: required - waived,
  waived,
  sets: fixture.sets,
})

test.each([
  [
    full(5, 0),
    'Evidenced in full: all 5 required Rule Sets are met by the CI run of this commit.',
  ],
  [
    full(1, 0),
    'Evidenced in full: the 1 required Rule Set is met by the CI run of this commit.',
  ],
  [
    full(5, 1),
    'Evidenced in full: all 5 required Rule Sets are met by the CI run of this commit, 1 of them by a waiver.',
  ],
  [
    { ...full(5, 1), state: 'not_full', met: 2 },
    'Not evidenced in full: 2 of 5 required Rule Sets are not met; 1 is waived.',
  ],
  [{ ...full(0, 0), sets: [] }, 'Nothing is required of this repository.'],
  [
    {
      day: fixture.day,
      state: 'not_knowable',
      required: null,
      met: null,
      waived: null,
      sets: null,
    },
    'Not knowable: no CI run of this commit is recorded.',
  ],
])('states the verdict of an unreleased commit: %#', async (body, stated) => {
  const { block } = await open(verdictAnswer(body))
  expect(textOf(block.querySelector('.released'))).toBe(stated)
})

test('names the usual causes and the step that sends a run when no CI run is recorded', async () => {
  const { block } = await open(
    verdictAnswer({
      day: fixture.day,
      state: 'not_knowable',
      required: null,
      met: null,
      waived: null,
      sets: null,
    }),
  )
  expect(textOf(block)).toContain(
    'The usual causes: CI did not run for this commit',
  )
  expect(block.querySelector('pb-next-steps')).not.toBeNull()

  document.body.replaceChildren()
  const { block: judged } = await open(verdictAnswer(full(5, 0)))
  expect(judged.querySelector('pb-next-steps')).toBeNull()
})

test('compares an unreleased commit with the latest release', async () => {
  const latest = {
    repository,
    commit: 'c'.repeat(40),
    version: '7.0',
    received_at: '2026-10-06T10:00:00Z',
  }
  const { block } = await open((url) =>
    url.startsWith('/v1/releases?') ? Response.json([latest]) : undefined,
  )
  expect(block.querySelector('.latest a')?.getAttribute('href')).toBe(
    releasePath(repository, '7.0'),
  )
  expect(
    block.querySelector<HTMLElement & { href: string; text: string }>(
      '.latest pb-external-link',
    ),
  ).toMatchObject({
    href: `https://${repository}/compare/${latest.commit}...${commit}`,
    text: `Compare 7.0…${commit.slice(0, 7)}`,
  })

  document.body.replaceChildren()
  const { block: first } = await open((url) =>
    url.startsWith('/v1/releases?') ? Response.json([]) : undefined,
  )
  expect(first.querySelector('.latest')).toBeNull()
})

test('lists the required Rule Sets and links the rules that did not pass', async () => {
  const { block } = await open(() => undefined)
  const table = block.querySelector<DataTable>('pb-data-table')!
  await table.updateComplete
  expect(table.rows).toHaveLength(fixture.sets!.length)
  const links = [...table.shadowRoot!.querySelectorAll('a')].map((link) =>
    link.getAttribute('href'),
  )
  expect(links.some((href) => href?.startsWith('/rules/detail?'))).toBe(true)
  expect(textOf(table.shadowRoot!.querySelector('tbody'))).toContain(
    'Not passed:',
  )
})

test.each([
  ['full', 'be evidenced in full.'],
  ['not_full', 'not be evidenced in full.'],
] as const)(
  'states what changes next and that the commit is then %s',
  async (state, stated) => {
    const [first, second] = fixture.sets!
    const { block } = await open(
      verdictAnswer({
        ...full(5, 0),
        next: {
          date: '2027-01-15',
          state,
          changes: [
            { kind: 'stage', set: first!.set, minimum_version: '3.0' },
            { kind: 'waiver_end', set: second!.set, minimum_version: '1.5' },
          ],
        },
      }),
    )
    const next = block.querySelector('.next')!
    expect(next.querySelector<CalendarDate>('pb-date')!.value).toBe(
      '2027-01-15',
    )
    expect(textOf(next)).toContain(
      `${first!.set.id} · 3.0 starts, the waiver for ${second!.set.id} · 1.5 ends. This commit would then ${stated}`,
    )
    expect(next.querySelectorAll('a')).toHaveLength(2)
  },
)

test.each([
  ['an older ledger', {}],
  ['a repository without a later change', { next: null }],
])('says nothing about the next change for %s', async (_, next) => {
  const { block } = await open(verdictAnswer({ ...full(5, 0), ...next }))
  expect(block.querySelector('.released')).not.toBeNull()
  expect(block.querySelector('.next')).toBeNull()
})

test('names a recorded release instead of a second verdict', async () => {
  const release: Partial<ReleaseSummary> = {
    repository,
    commit,
    version: '7.1',
    received_at: '2026-10-06T10:00:00Z',
  }
  const { block } = await open((url) =>
    url.startsWith('/v1/releases?') ? Response.json([release]) : undefined,
  )
  expect(textOf(block.querySelector('.released'))).toBe(
    'This commit is released as 7.1. The page of the release states its verdict.',
  )
  expect(block.querySelector('a')?.getAttribute('href')).toBe(
    releasePath(repository, '7.1'),
  )
  expect(block.querySelector('pb-data-table')).toBeNull()
})

test.each([
  [
    '/v1/repositories/commit-verdict?',
    'Whether this commit would be evidenced in full could not be read.',
  ],
  [
    '/v1/releases?',
    'Whether a release of this commit is recorded could not be read.',
  ],
])('says which read failed: %s', async (failing, stated) => {
  const { block } = await open((url) =>
    url.startsWith(failing) ? new Response(null, { status: 503 }) : undefined,
  )
  expect(textOf(block)).toBe(stated)
})

async function openRepository(answer: () => Response | undefined) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const answered = url.startsWith('/v1/repositories/commit-verdict?')
        ? answer()
        : undefined
      return answered ?? Response.json(respond(url)!.body)
    }),
  )
  window.history.replaceState(null, '', '/repositories/acme/return-navigation')
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  const root = app.shadowRoot!.querySelector('pb-repository')!.shadowRoot!
  return async (ending: string) => {
    const fact = () =>
      [
        ...(root.querySelector('#basis')?.shadowRoot?.querySelectorAll('dt') ??
          []),
      ].find((term) => textOf(term) === 'Latest commit, if released')
        ?.nextElementSibling
    await vi.waitFor(() => expect(textOf(fact()) ?? '').toContain(ending))
    return fact()!
  }
}

test('says whether the latest commit would be evidenced today', async () => {
  const fact = await openRepository(() => Response.json(full(5, 0)))
  const stated = await fact('evidenced in full')
  expect(textOf(stated)).toMatch(/^[0-9a-f]{7} evidenced in full$/u)
  expect(stated.querySelector('a')?.getAttribute('href')).toMatch(
    /^\/commits\/detail\?.*#released-today$/u,
  )
})

test('says that the latest commit could not be checked', async () => {
  const fact = await openRepository(() => new Response(null, { status: 503 }))
  expect(textOf(await fact('could not be read'))).toMatch(/^[0-9a-f]{7} /u)
})
