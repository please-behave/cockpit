import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  createPolicyFixture,
  policyOwners,
  respond,
  reviewTargets,
} from '../../../tools/preview/fixtures.mjs'
import type { PolicyOutcome, PolicySummary } from '../api/client'
import { CockpitApp } from '../components/app'
import { outcomeLabels } from './repository-history'

const originalShowModal = HTMLDialogElement.prototype.showModal
const originalClose = HTMLDialogElement.prototype.close

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  HTMLDialogElement.prototype.showModal = originalShowModal
  HTMLDialogElement.prototype.close = originalClose
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open(path: string, pageSize?: string, preview?: string) {
  const policyFixture = createPolicyFixture()
  const fetch = vi.fn(async (target: string, init?: RequestInit) => {
    const url = new URL(target, location.origin)
    if (preview && url.pathname === '/v1/repositories/overview') {
      url.searchParams.set('preview', preview)
    }
    if (pageSize && !init?.method && url.pathname === '/v1/policy-bindings') {
      url.searchParams.set('limit', pageSize)
    }
    const result =
      policyFixture(
        url,
        init?.method,
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      ) ?? respond(`${url.pathname}${url.search}`)!
    return result.status === 204
      ? new Response(null, { status: 204 })
      : Response.json(result.body, { status: result.status })
  })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  window.history.replaceState(null, '', path)
  const app = new CockpitApp()
  document.body.append(app)
  await app.updateComplete
  return { app, fetch }
}

async function policies(app: CockpitApp) {
  const view = app.shadowRoot!.querySelector('pb-policies')!
  const root =
    view.shadowRoot ??
    (await vi.waitFor(() => {
      expect(view.shadowRoot).not.toBeNull()
      return view.shadowRoot!
    }))
  await vi.waitFor(() =>
    expect(root.querySelector('#history-heading')).not.toBeNull(),
  )
  return root
}

const active = (root: ShadowRoot) =>
  root.querySelector('[aria-labelledby="bindings-heading"]')!
const history = (root: ShadowRoot) => [...root.querySelectorAll('ol li')]
const action = (root: ParentNode, selector: string) =>
  root.querySelector<HTMLButtonElement>(selector)!
const text = (element: Node | null) =>
  element?.textContent?.trim().replace(/\s+/gu, ' ')

// @verifies REQ-0046, REQ-0047.
test('renders source, actor, registration and paged history without viewer write controls', async () => {
  const { app, fetch } = await open(reviewTargets.policiesViewer, '2')
  const root = await policies(app)
  expect(root.querySelector('h1')?.textContent).toBe(policyOwners.viewer)
  expect(
    [...root.querySelectorAll('pb-breadcrumb')].flatMap((crumbs) =>
      (crumbs as HTMLElement & { crumbs: { label: string }[] }).crumbs.map(
        (crumb) => crumb.label,
      ),
    ),
  ).toEqual(['Policies', policyOwners.viewer])
  expect(
    active(root)
      .querySelector('a[href*="governance/main"]')
      ?.getAttribute('href'),
  ).toBe(
    'https://github.com/acme/governance/blob/refs/heads/governance/main/policies/release%20checks/policy.toml',
  )
  expect(text(active(root))).toContain('Morgan Lee')
  expect(text(active(root))).toContain('2.1')
  expect(text(active(root))).toContain('Not registered yet')
  expect(
    [...active(root).querySelectorAll('pb-relative-time')].map(
      (time) => (time as HTMLElement & { value: string }).value,
    ),
  ).toContain('2026-10-05T10:00:00Z')
  expect(root.querySelector('button[aria-haspopup]')).toBeNull()
  expect(history(root).map((item) => text(item)?.split(' ')[0])).toEqual([
    'Bound',
    'Unbound',
  ])
  action(root, 'section:last-child > button').click()
  await vi.waitFor(() =>
    expect(history(root).map((item) => text(item)?.split(' ')[0])).toEqual([
      'Bound',
      'Unbound',
      'Bound',
      'Bound',
    ]),
  )
  expect(fetch.mock.calls.some(([target]) => target.includes('before=3'))).toBe(
    true,
  )
})

// @verifies REQ-0046.
test('renders empty bindings and history', async () => {
  const { app } = await open(reviewTargets.policiesEmpty)
  const root = await policies(app)
  expect(text(active(root))).toContain('No policies are bound')
  expect(
    text(root.querySelector('[aria-labelledby="history-heading"]')!),
  ).toContain('No binding changes recorded')
})

// @verifies REQ-0046, REQ-0047.
test('lets an administrator fix a validation error, bind, cancel removal and confirm unbinding', async () => {
  const { app, fetch } = await open(reviewTargets.policies)
  const root = await policies(app)
  action(root, '#bind-policy').click()
  const form = await vi.waitFor(() => {
    const dialog = root.querySelector('dialog[open]')
    expect(dialog).not.toBeNull()
    return dialog!.querySelector('form')!
  })
  function fill(name: string, value: string) {
    form.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value = value
  }
  fill('source', 'github.com/acme/new-policy')
  fill('branch', 'feature/policy')
  fill('path', '../invalid')
  action(form, '[type="submit"]').click()
  await vi.waitFor(() =>
    expect(text(form.querySelector('[role="alert"]')!)).toContain(
      'ledger rejected',
    ),
  )
  expect(form.querySelector<HTMLInputElement>('[name="branch"]')!.value).toBe(
    'feature/policy',
  )
  fill('path', 'governance')
  action(form, '[type="submit"]').click()
  const unbind = 'button[aria-label*="Unbind github.com/acme/new-policy"]'
  await vi.waitFor(() =>
    expect(active(root).querySelector(unbind)).not.toBeNull(),
  )
  expect(text(history(root)[0]!)).toContain('Bound github.com/acme/new-policy')

  action(active(root), unbind).click()
  await vi.waitFor(() =>
    expect(text(root.querySelector('dialog[open] h2')!)).toBe('Unbind policy'),
  )
  action(root, 'dialog button[type="button"]').click()
  expect(fetch.mock.calls.some(([target]) => target.endsWith('/remove'))).toBe(
    false,
  )
  expect(active(root).querySelector(unbind)).not.toBeNull()
  action(active(root), unbind).click()
  await vi.waitFor(() =>
    expect(root.querySelector('dialog[open]')).not.toBeNull(),
  )
  action(root, 'dialog button[type="submit"]').click()
  await vi.waitFor(() => expect(active(root).querySelector(unbind)).toBeNull())
  expect(text(history(root)[0]!)).toContain(
    'Unbound github.com/acme/new-policy',
  )
  expect(text(history(root)[0]!)).toContain('Preview Administrator')
})

const summaryTarget = (owner: string) =>
  `/v1/policy-bindings/summary?${new URLSearchParams({ platform: 'github', host: 'github.com', owner })}`

async function tableRows(root: ShadowRoot, name: string) {
  const table = root.querySelector<HTMLElement>(
    `pb-data-table[name="${name}"]`,
  )!
  return vi.waitFor(() => {
    const rows = [
      ...(table.shadowRoot?.querySelectorAll<HTMLTableRowElement>('tbody tr') ??
        []),
    ]
    expect(rows.length).toBeGreaterThan(0)
    return rows
  })
}

const shown = (node: Node): string =>
  node instanceof Element && node.localName === 'pb-date'
    ? (node.shadowRoot!.querySelector('time')?.textContent ?? '')
    : [...node.childNodes]
        .map((child) =>
          child.nodeType === Node.TEXT_NODE ? child.textContent : shown(child),
        )
        .join('')

const cells = (row: HTMLTableRowElement) =>
  [...row.cells].map((cell) => shown(cell).trim().replace(/\s+/gu, ' '))

/** The text of the page, including the tables in their own shadow roots. */
function pageText(root: ShadowRoot) {
  return [
    text(root) ?? '',
    ...[...root.querySelectorAll('pb-data-table')].map(
      (table) => text(table.shadowRoot!) ?? '',
    ),
  ].join(' ')
}

const verdict = (root: ShadowRoot) => text(root.querySelector('#verdict'))

function summaryOf(owner: string) {
  return (respond(summaryTarget(owner))!.body as PolicySummary).policies
}

/** The requirements in force of a summary, with their counts. */
function inForceOf(owner: string) {
  const assignments = summaryOf(owner).flatMap((policy) =>
    policy.assignments.map((assignment) => ({ policy, assignment })),
  )
  const inForce = assignments.filter(({ assignment }) => assignment.outcomes)
  const total = (outcomes: PolicyOutcome[]) =>
    inForce.reduce(
      (sum, { assignment }) =>
        sum +
        outcomes.reduce((count, key) => count + assignment.outcomes![key], 0),
      0,
    )
  return { assignments, inForce, total }
}

// @verifies REQ-0049.
test('states the bound policies, the unmet and waived requirements, the Rule Sets and the next start in the verdict', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  const { assignments, total } = inForceOf(policyOwners.administrator)
  const all = total([
    'met',
    'waived',
    'outdated',
    'failing',
    'missing',
    'no_evidence',
  ])
  const unmet = total(['outdated', 'failing', 'missing', 'no_evidence'])
  const waived = total(['waived'])
  const sets = new Set(assignments.map(({ assignment }) => assignment.set.id))
  const everyRepository = assignments.find(({ assignment }) =>
    assignment.classes.includes('all'),
  )!.assignment.repositories
  expect(unmet).toBeGreaterThan(1)
  expect(waived).toBe(1)
  expect(verdict(root)).toBe(
    `2 policies are bound for ${policyOwners.administrator}. 1 of them is not registered yet and requires nothing. ${unmet} of ${all} requirements are not met, 1 is waived. They require ${sets.size} Rule Sets of ${everyRepository} repositories. The next requirement starts in 16 days.`,
  )
  const definition = root.querySelector('.definition')!
  expect(text(definition)).toContain(
    'Each row is judged by its own requirement alone',
  )
  expect(definition.querySelector('a')?.getAttribute('href')).toBe(
    '/glossary#required-now',
  )
})

// @verifies REQ-0049.
test('lists one row per requirement in force with its counts linked to the list of the same requirement and outcome', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  const { inForce } = inForceOf(policyOwners.administrator)
  const rows = await tableRows(root, 'policy-required')
  expect(rows).toHaveLength(inForce.length)
  for (const [index, { policy, assignment }] of inForce.entries()) {
    const row = cells(rows[index]!)
    expect(row[0]).toBe(
      `${assignment.set.id} Needs ${assignment.stage!.minimum_version} or newer`,
    )
    expect(row[2]).toBe(
      `${assignment.classes.join(', ')} · ${assignment.repositories} repositories`,
    )
    expect(row[3]).toMatch(/^required since \S/u)
    expect(row[4]).toBe(`${assignment.outcomes!.met} met`)
    const links = [...rows[index]!.cells[5]!.querySelectorAll('a')]
    const present = Object.entries(assignment.outcomes!).filter(
      ([outcome, count]) => outcome !== 'met' && count > 0,
    )
    expect(links).toHaveLength(present.length)
    for (const link of links) {
      const url = new URL(link.href)
      const outcome = url.searchParams.get('outcome') as PolicyOutcome
      expect(url.pathname).toBe('/repositories')
      expect(JSON.parse(url.searchParams.get('assignment')!)).toEqual([
        policy.source,
        policy.path,
        policy.ref,
        assignment.position,
      ])
      expect(text(link)).toBe(
        `${assignment.outcomes![outcome]} ${outcomeLabels[outcome][0]}`,
      )
    }
    const scope = new URL(rows[index]!.cells[2]!.querySelector('a')!.href)
    expect(scope.searchParams.has('outcome')).toBe(false)
  }
  const outdated = inForce.findIndex(
    ({ assignment }) => assignment.outcomes!.outdated > 0,
  )
  expect(cells(rows[outdated]!)[5]).toContain('Version too old')
})

// @verifies REQ-0049.
test('lists the upcoming requirements by date with their readiness as text and a link to their repositories', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  const upcoming = inForceOf(policyOwners.administrator)
    .assignments.filter(({ assignment }) => assignment.next)
    .sort((left, right) =>
      left.assignment.next!.date.localeCompare(right.assignment.next!.date),
    )
  const rows = await tableRows(root, 'policy-upcoming')
  expect(rows).toHaveLength(upcoming.length)
  for (const [index, { assignment }] of upcoming.entries()) {
    const next = assignment.next!
    const row = cells(rows[index]!)
    expect(row[0]).toBe(
      `${assignment.set.id} Needs ${next.minimum_version} or newer`,
    )
    expect(row[3]).toMatch(/^required from \S.*, in \d+ days$/u)
    expect(row[4]).toBe(`${next.ready} ready · ${next.not_ready} not ready`)
    expect(rows[index]!.cells[4]!.querySelector('a')).toBeNull()
    expect(rows[index]!.cells[2]!.querySelector('a') !== null).toBe(
      assignment.repositories > 0,
    )
  }
})

// @verifies REQ-0049.
test('uses the display terms and none of the former words', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  await tableRows(root, 'policy-required')
  await tableRows(root, 'policy-upcoming')
  const page = pageText(root).toLowerCase()
  for (const word of [
    'stage in force',
    'announced stage',
    'outdated',
    'failing',
    'missing',
  ]) {
    expect(page).not.toContain(word)
  }
})

// @verifies REQ-0049.
test('collapses the requirements met by every repository and says that none is upcoming', async () => {
  const { app } = await open(reviewTargets.policiesMet)
  const root = await policies(app)
  const { inForce, total } = inForceOf(policyOwners.met)
  expect(verdict(root)).toBe(
    `1 policy is bound for ${policyOwners.met}. All ${total(['met'])} requirements are met. They require ${inForce.length} Rule Sets of ${inForce[0]!.assignment.repositories} repositories. No requirement is upcoming.`,
  )
  expect(root.querySelector('#required-now > pb-data-table')).toBeNull()
  const met = root.querySelector('#required-now details')!
  expect(text(met.querySelector('summary'))).toBe(
    `${inForce.length} requirements are met by every repository`,
  )
  expect(met.querySelector('pb-data-table')).not.toBeNull()
  expect(text(root.querySelector('#coming-up > p'))).toBe(
    'No requirement is upcoming.',
  )
})

// @verifies REQ-0049.
test('states a bound policy that its repository has not registered and a missing binding', async () => {
  const pending = await open(reviewTargets.policiesPending)
  const pendingRoot = await policies(pending.app)
  expect(verdict(pendingRoot)).toBe(
    `1 policy is bound for ${policyOwners.pending}. Its repository has not registered it yet, so it requires nothing.`,
  )
  expect(pendingRoot.querySelector('#required-now')).toBeNull()
  document.body.replaceChildren()

  const empty = await open(reviewTargets.policiesEmpty)
  const emptyRoot = await policies(empty.app)
  expect(verdict(emptyRoot)).toBe(
    `No policy is bound for ${policyOwners.empty}, so nothing is required of its repositories.`,
  )
  expect(emptyRoot.querySelector('#coming-up')).toBeNull()
})

// @verifies REQ-0046.
test('resolves the organization by the repository overview, and asks for the host where several hold it', async () => {
  const { app } = await open(
    '/policies/acme',
    undefined,
    'organizations-several',
  )
  const view = app.shadowRoot!.querySelector('pb-policies')!
  const root = await vi.waitFor(() => {
    expect(view.shadowRoot?.querySelector('#candidates-heading')).toBeTruthy()
    return view.shadowRoot!
  })
  const links = [...root.querySelectorAll('li a')].map((link) =>
    link.getAttribute('href'),
  )
  expect(links).toEqual(
    expect.arrayContaining([
      '/policies/acme?platform=github&host=github.com',
      '/policies/acme?platform=github&host=github.example.com',
    ]),
  )
  document.body.replaceChildren()

  const unknown = await open('/policies/nobody')
  const unknownView = unknown.app.shadowRoot!.querySelector('pb-policies')!
  await vi.waitFor(() =>
    expect(text(unknownView.shadowRoot!.querySelector('p'))).toBe(
      'The ledger knows no organization nobody, or you cannot see a repository of it.',
    ),
  )
})

// @verifies REQ-0049.
test('flags empty classes and attribute classes with unknown properties', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  const {
    policies: [policy],
  } = respond(summaryTarget(policyOwners.administrator))!.body as PolicySummary
  const rows = (await tableRows(root, 'policy-classes')).map(cells)
  expect(rows.map((row) => row[0])).toEqual(
    policy!.classes.map((entry) => entry.id),
  )
  for (const [index, entry] of policy!.classes.entries()) {
    const note = rows[index]![3] ?? ''
    expect(rows[index]![2]).toBe(String(entry.members))
    expect(note.includes('Empty')).toBe(entry.members === 0)
    expect(note.includes(`Properties unknown for ${entry.unknown}`)).toBe(
      (entry.unknown ?? 0) > 0,
    )
  }
  expect(policy!.classes.some((entry) => entry.members === 0)).toBe(true)
  expect(policy!.classes.some((entry) => (entry.unknown ?? 0) > 0)).toBe(true)
})
