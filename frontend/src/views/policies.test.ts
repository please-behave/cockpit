import { shortName } from '../components/pb-short-name'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { TimeSeries } from '../components/pb-time-series'
import {
  createPolicyFixture,
  hiddenPolicy,
  policyDays,
  policyOwners,
  policyRegistrationFixture,
  policyWaivers,
  respond,
  reviewTargets,
} from '../../../tools/preview/fixtures.mjs'
import type {
  ComplianceReport,
  ExemptionReport,
  PoliciesAsOf,
  PolicyBindings,
  PolicyOutcome,
  PolicySummary,
  RepositoryOverview,
} from '../api/client'
import { nextChange } from '../coming-up'
import type { Tooltip } from '../components/pb-tooltip'
import { CockpitApp } from '../components/app'
import type { Widget } from '../components/pb-widget'
import { defaultRefreshInterval } from '../refresh-interval'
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

/** Changes the answer to one read, as a test of a state needs. */
type Alter = (
  url: URL,
  result: { status: number; body: unknown },
) => { status: number; body: unknown }

async function open(
  path: string,
  pageSize?: string,
  preview?: string,
  alter: Alter = (_url, result) => result,
) {
  const policyFixture = createPolicyFixture()
  const fetch = vi.fn(async (target: string, init?: RequestInit) => {
    const url = new URL(target, location.origin)
    if (
      preview &&
      (url.pathname === '/v1/repositories/overview' ||
        (preview === 'organizations-policies' &&
          url.pathname.startsWith('/v1/reports/')))
    ) {
      url.searchParams.set('preview', preview)
    }
    if (pageSize && !init?.method && url.pathname === '/v1/policy-bindings') {
      url.searchParams.set('limit', pageSize)
    }
    const result = alter(
      url,
      policyFixture(
        url,
        init?.method,
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      ) ?? respond(`${url.pathname}${url.search}`)!,
    )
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
    expect(
      root.querySelector('#policies-and-classes, #what-a-policy-does'),
    ).not.toBeNull(),
  )
  return root
}

const block = (root: ShadowRoot) => root.querySelector('#policies-and-classes')!
const history = (root: ShadowRoot) => [
  ...root.querySelectorAll('.binding-history ol li'),
]
const action = (root: ParentNode, selector: string) =>
  root.querySelector<HTMLButtonElement>(selector)!
const text = (element: Node | null) =>
  element?.textContent?.trim().replace(/\s+/gu, ' ')
const dialog = (root: ShadowRoot) =>
  root.querySelector<HTMLDialogElement>('#binding-dialog[open]')
const field = (root: ShadowRoot, id: string) =>
  root.querySelector<HTMLInputElement>(`#${id}`)!

/** The Unbind button of a row of the policies table. */
async function unbindButton(
  root: ShadowRoot,
  { source, path }: { source: string; path: string },
) {
  const rows = await tableRows(root, 'policy-bindings')
  return rows
    .find(
      (row) =>
        cells(row)[0] === source.split('/').slice(1).join('/') &&
        cells(row)[1] === path,
    )
    ?.querySelector<HTMLButtonElement>('button')
}

// @verifies REQ-0046, REQ-0047.
test('lists one row per binding, folds the paged binding history and offers a viewer no write control', async () => {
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
  const { bindings } = respond(
    `/v1/policy-bindings?${new URLSearchParams({ platform: 'github', host: 'github.com', owner: policyOwners.viewer, limit: '2' })}`,
  )!.body as PolicyBindings
  const rows = (await tableRows(root, 'policy-bindings')).map(cells)
  expect(rows.map((row) => row.slice(1, 3))).toEqual(
    bindings.map(({ policy }) => [policy.path, policy.ref.slice(11)]),
  )
  expect(rows.map((row) => row[3]?.replace(/ registered$/u, ''))).toEqual(
    bindings.map(({ registration }) =>
      registration
        ? `commit ${registration.commit.slice(0, 7)}`
        : 'Not registered yet',
    ),
  )
  expect(rows.map((row) => row[4]?.split(',')[0])).toEqual(
    bindings.map((entry) => entry.actor_name),
  )
  expect(rows.every((row) => row.length === 5)).toBe(true)
  expect(text(block(root))).toContain(
    'A policy not registered yet applies once a CI run of its repository registers it from the bound branch.',
  )
  expect(text(block(root))).toContain(
    `Only administrators of github.com/${policyOwners.viewer} can bind or unbind its policies.`,
  )
  expect(root.querySelector('button[aria-haspopup]')).toBeNull()
  expect(root.querySelector('dialog')).toBeNull()
  const folded = root.querySelector('details.binding-history')!
  expect(folded.hasAttribute('open')).toBe(false)
  expect(text(folded.querySelector('summary'))).toBe('2 changes')
  expect(history(root).map((item) => text(item)?.split(' ')[0])).toEqual([
    'Bound',
    'Unbound',
  ])
  action(root, '#load-older').click()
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

// @verifies REQ-0020. The page reads again with its blocks; an open dialog keeps the automatic read waiting.
test('reads the page and its blocks again and keeps the loaded binding changes', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const { app, fetch } = await open(reviewTargets.policies, '2')
  const root = await policies(app)
  action(root, '#load-older').click()
  await vi.waitFor(() => expect(history(root).length).toBeGreaterThan(2))
  const loaded = history(root).length
  const reads = (path: string) =>
    fetch.mock.calls.filter(([target]) => target.startsWith(path)).length
  await vi.waitFor(() =>
    expect(reads('/v1/reports/exemptions')).toBeGreaterThan(0),
  )
  fetch.mockClear()
  await vi.advanceTimersByTimeAsync(defaultRefreshInterval)
  await vi.waitFor(() => {
    expect(reads('/v1/policy-bindings?')).toBe(1)
    expect(reads('/v1/reports/exemptions')).toBe(1)
    expect(reads('/v1/reports/compliance')).toBe(1)
  })
  expect(history(root)).toHaveLength(loaded)
  action(root, '#bind-policy').click()
  await vi.waitFor(() => expect(dialog(root)).not.toBeNull())
  fetch.mockClear()
  await vi.advanceTimersByTimeAsync(defaultRefreshInterval)
  expect(fetch).not.toHaveBeenCalled()
  vi.useRealTimers()
})

const sections = (root: ShadowRoot) =>
  [...root.children]
    .filter((child) => ['SECTION', 'PB-WIDGET'].includes(child.tagName))
    .map((section) => section.id || section.className)

/** Opens the policies page of an owner without a bound policy and waits for its blocks to settle. */
async function openUnbound(
  path: string,
  alter?: Alter,
  settled: (root: ShadowRoot) => boolean = (root) =>
    !text(root)?.includes('Loading the'),
) {
  const { app, fetch } = await open(
    path,
    undefined,
    'organizations-policies',
    alter,
  )
  const root = await policies(app)
  await vi.waitFor(() => expect(settled(root)).toBe(true))
  return { root, fetch }
}

// @verifies REQ-0049, REQ-0075.
test('says what a policy does for an organization without one, and leaves the empty blocks out', async () => {
  const { root } = await openUnbound(
    reviewTargets.policiesEmpty,
    (url, result) =>
      url.pathname === '/v1/reports/compliance'
        ? {
            status: 200,
            body: {
              ...(result.body as ComplianceReport),
              repositories: 0,
            },
          }
        : result,
  )
  expect(verdict(root)).toBe(
    `No policy is bound for ${policyOwners.empty}. Its 1 repository is judged by its latest CI run only. 1 repository has nothing required.`,
  )
  const part = root.querySelector('#what-a-policy-does')!
  expect([...part.querySelectorAll('p')].map(text)).toEqual([
    'A policy makes versions of Rule Sets mandatory for classes of repositories, each from a date. Until one is bound, nothing is required of these repositories. What a requirement is',
    `Only administrators of github.com/${policyOwners.empty} can bind or unbind its policies.`,
  ])
  expect(part.querySelector('a')!.getAttribute('href')).toContain(
    '/glossary#requirements',
  )
  expect(sections(root)).toEqual(['verdict', 'what-a-policy-does'])
  expect(root.querySelector('button')).toBeNull()
})

// @verifies REQ-0047, REQ-0049, REQ-0075.
test('offers an administrator Bind policy above the monitoring exemptions and history of an organization without a policy', async () => {
  const { root } = await openUnbound(reviewTargets.policiesUnbound)
  expect(verdict(root)).toBe(
    `No policy is bound for ${policyOwners.unbound}. Its 2 repositories are judged by their latest CI run only. 2 repositories have nothing required.`,
  )
  expect(sections(root)).toEqual([
    'verdict',
    'what-a-policy-does',
    'exemptions',
    'history',
  ])
  expect(
    root.querySelector('pb-data-table[name="policy-exemptions-standing"]'),
  ).not.toBeNull()
  root.querySelector<HTMLButtonElement>('#bind-policy')!.click()
  await vi.waitFor(() => expect(dialog(root)).not.toBeNull())
})

const formerBinding = (url: URL, result: ReturnType<Alter>) => {
  if (url.pathname === '/v1/reports/compliance') {
    return {
      status: 200,
      body: { ...(result.body as ComplianceReport), repositories: 0 },
    }
  }
  return url.pathname === '/v1/policy-bindings'
    ? {
        status: 200,
        body: {
          ...(result.body as PolicyBindings),
          history: [
            {
              id: '1',
              event: 'unbound',
              policy: {
                source: 'github.com/policy-unbound/governance',
                ref: 'refs/heads/main',
                path: '.',
              },
              actor: '1',
              actor_name: 'Morgan Lee',
              occurred_at: '2026-10-01T10:00:00Z',
            },
          ],
        },
      }
    : result
}

// @verifies REQ-0046, REQ-0075.
test('keeps the binding history and Show as of of an organization that unbound its policies', async () => {
  const { root } = await openUnbound(
    reviewTargets.policiesUnbound,
    (url, result) =>
      url.pathname === '/v1/policy-bindings/as-of'
        ? {
            status: 200,
            body: { bindings_recorded_since: '2026-10-01', policies: [] },
          }
        : formerBinding(url, result),
  )
  expect(root.querySelector('#history')).toBeNull()
  const kept = block(root)
  expect(history(root)).toHaveLength(1)
  expect(kept.querySelector('.as-of-form')).not.toBeNull()
  expect(kept.querySelector('pb-data-table')).toBeNull()
  expect(text(kept)).not.toContain('Classes')
})

// @verifies REQ-0075.
test('keeps a failed read of an organization without a policy as an error with Retry', async () => {
  const { root } = await openUnbound(
    reviewTargets.policiesUnbound,
    (url, result) =>
      url.pathname.startsWith('/v1/reports/') ? unavailable : result,
  )
  await vi.waitFor(() =>
    expect(
      [...root.querySelectorAll('pb-error-state')].map((state) =>
        state.getAttribute('heading'),
      ),
    ).toEqual(['Exemptions unavailable', 'History unavailable']),
  )
})

// @verifies REQ-0047, REQ-0073.
test('binds by repository name after naming each missing field beside it, and lists the policy as not registered yet', async () => {
  const { app, fetch } = await open(reviewTargets.policies)
  const root = await policies(app)
  const opener = action(root, '#bind-policy')
  opener.click()
  await vi.waitFor(() => expect(dialog(root)).not.toBeNull())
  const { bindings } = respond(
    `/v1/policy-bindings?${new URLSearchParams({ platform: 'github', host: 'github.com', owner: policyOwners.administrator })}`,
  )!.body as PolicyBindings
  expect(text(dialog(root)!.querySelector('p'))).toBe(
    `${bindings.length} of 100 allowed policies are bound for ${policyOwners.administrator}. A policy applies once its repository registers it.`,
  )
  expect(
    [...root.querySelectorAll('#bind-repositories option')].length,
  ).toBeGreaterThan(0)
  expect(field(root, 'bind-directory').value).toBe('.')
  action(root, '#binding-dialog [type="submit"]').click()
  await vi.waitFor(() =>
    expect(text(root.querySelector('#bind-repository-problem'))).toBe(
      'Enter the name of the repository that holds the policy.',
    ),
  )
  const repository = field(root, 'bind-repository')
  expect(repository.getAttribute('aria-invalid')).toBe('true')
  expect(repository.getAttribute('aria-describedby')).toContain(
    'bind-repository-problem',
  )
  expect(root.activeElement).toBe(repository)
  repository.value = 'new-policy'
  repository.dispatchEvent(
    new Event('input', { bubbles: true, composed: true }),
  )
  await vi.waitFor(() =>
    expect(root.querySelector('#bind-repository-problem')).toBeNull(),
  )
  action(root, '#binding-dialog [type="submit"]').click()
  await vi.waitFor(() =>
    expect(text(root.querySelector('#bind-branch-problem'))).toBe(
      'Enter the branch the policy is read from.',
    ),
  )
  field(root, 'bind-branch').value = 'feature/policy'
  field(root, 'bind-directory').value = '../invalid'
  action(root, '#binding-dialog [type="submit"]').click()
  await vi.waitFor(() =>
    expect(text(root.querySelector('#binding-dialog-alert'))).toContain(
      'ledger rejected',
    ),
  )
  expect(dialog(root)).not.toBeNull()
  expect(field(root, 'bind-branch').value).toBe('feature/policy')
  field(root, 'bind-directory').value = 'governance'
  action(root, '#binding-dialog [type="submit"]').click()
  await vi.waitFor(() => expect(dialog(root)).toBeNull())
  const written = fetch.mock.calls.filter(
    ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
  )
  expect(
    JSON.parse(String((written.at(-1)![1] as RequestInit).body)).policy,
  ).toEqual({
    source: `github.com/${policyOwners.administrator}/new-policy`,
    path: 'governance',
    ref: 'refs/heads/feature/policy',
  })
  await vi.waitFor(() =>
    expect(text(root.querySelector('[role="status"]'))).toBe(
      'Policy bound. It is not registered yet.',
    ),
  )
  const added = (await tableRows(root, 'policy-bindings'))
    .map(cells)
    .find((row) => row[0] === `${policyOwners.administrator}/new-policy`)
  expect(added?.[3]).toBe('Not registered yet')
  expect(text(history(root)[0]!)).toContain(
    `Bound github.com/${policyOwners.administrator}/new-policy`,
  )
  expect(root.activeElement).toBe(action(root, '#bind-policy'))
})

/** Binds the policy of an entered repository and returns the source sent, what the page says and the new row. */
async function bind(entered: string, directory = '.') {
  const { app, fetch } = await open(reviewTargets.policies)
  const root = await policies(app)
  action(root, '#bind-policy').click()
  await vi.waitFor(() => expect(dialog(root)).not.toBeNull())
  field(root, 'bind-repository').value = entered
  field(root, 'bind-branch').value = 'main'
  field(root, 'bind-directory').value = directory
  const content = text(dialog(root))
  const reads = fetch.mock.calls.length
  action(root, '#binding-dialog [type="submit"]').click()
  await vi.waitFor(() => expect(dialog(root)).toBeNull())
  const status = await vi.waitFor(() => {
    const shownStatus = text(
      root.querySelector('#policies-and-classes [role="status"]'),
    )
    expect(shownStatus).toContain('Policy bound.')
    return shownStatus
  })
  const [[, init]] = fetch.mock.calls.slice(reads) as [[string, RequestInit]]
  const { source } = JSON.parse(String(init.body)).policy
  const label = source.split('/').slice(1).join('/')
  const row = (await tableRows(root, 'policy-bindings')).find(
    (candidate) => cells(candidate)[0] === label,
  )!
  document.body.replaceChildren()
  return { source, content, status, row }
}

// @verifies REQ-0047.
test('binds a policy of another organization, and does the same for a repository that is hidden, unknown or visible', async () => {
  const visible = (
    respond('/v1/repositories/overview')!.body as RepositoryOverview
  ).repositories.find(({ repository }) =>
    repository.startsWith('github.com/unpolicied/'),
  )!.repository
  const outcomes: unknown[][] = []
  for (const source of [
    visible,
    'github.com/holding/not-registered',
    'github.com/holding/does-not-exist',
  ]) {
    const bound = await bind(source.split('/').slice(1).join('/'))
    expect(bound.source).toBe(source)
    const registration = cells(bound.row)[3]
    outcomes.push([bound.content, bound.status, registration])
  }
  expect(outcomes[0]!.slice(1)).toEqual([
    'Policy bound. It is not registered yet.',
    'Not registered yet',
  ])
  expect(outcomes[1]).toEqual(outcomes[0])
  expect(outcomes[2]).toEqual(outcomes[0])
})

// @verifies REQ-0047.
test('does not call a bound policy unregistered that its repository has registered before', async () => {
  const { source, status, row } = await bind(
    hiddenPolicy.source.split('/').slice(1).join('/'),
    hiddenPolicy.path,
  )
  expect(source).toBe(hiddenPolicy.source)
  expect(status).toBe('Policy bound.')
  expect(cells(row)[3]).toContain('registered')
  expect(cells(row)[3]).not.toContain('Not registered')
  expect(row.querySelector('a')).toBeNull()
})

// @verifies REQ-0047.
test('says how to name a repository and suggests every visible one of the host, the own organization first', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  action(root, '#bind-policy').click()
  await vi.waitFor(() => expect(dialog(root)).not.toBeNull())
  expect(text(root.querySelector('#bind-repository-hint'))).toBe(
    `A name alone means a repository of ${policyOwners.administrator}. For another organization on github.com, enter organization/repository.`,
  )
  const { repositories } = respond('/v1/repositories/overview')!
    .body as RepositoryOverview
  const own = `github.com/${policyOwners.administrator}/`
  const names = repositories
    .map(({ repository }) => repository)
    .filter((repository) => /^github\.com\/[^/]+\/[^/]+$/u.test(repository))
  expect(
    [
      ...root.querySelectorAll<HTMLOptionElement>('#bind-repositories option'),
    ].map((option) => option.getAttribute('value')),
  ).toEqual([
    ...names
      .filter((name) => name.startsWith(own))
      .map((name) => name.slice(own.length)),
    ...names
      .filter((name) => !name.startsWith(own))
      .map((name) => name.slice('github.com/'.length)),
  ])
})

/** Every link and text of an element, through the shadow roots below it. */
function rendered(node: ParentNode): string {
  return [...node.querySelectorAll('*')]
    .map((element) =>
      [
        ...[...element.attributes].map(({ value }) => value),
        ...[...element.childNodes]
          .filter(({ nodeType }) => nodeType === Node.TEXT_NODE)
          .map(({ textContent }) => textContent),
        element.shadowRoot ? rendered(element.shadowRoot) : '',
      ].join(' '),
    )
    .join(' ')
}

// @verifies REQ-0046, REQ-0091.
test('shows what a policy requires whose repository the viewer cannot see, without a link to it or a hidden name', async () => {
  const { app, fetch } = await open(reviewTargets.policiesHidden)
  const root = await policies(app)
  const label = hiddenPolicy.source.split('/').slice(1).join('/')
  await vi.waitFor(() =>
    expect(text(root.querySelector('.withheld'))).toBe(
      `No registered states are shown of ${label}: you have no access to the repository, or it is unknown.`,
    ),
  )
  expect(await tableRows(root, 'policy-required')).not.toHaveLength(0)
  const classes = (await tableRows(root, 'policy-classes')).map(cells)
  expect(classes.map((row) => row[1])).toContain(
    'Listed: no repository you can see',
  )
  const page = rendered(root)
  expect(page).toContain(label)
  expect(page).not.toContain(`https://${hiddenPolicy.source}`)
  const { classes: definitions } = policyRegistrationFixture.document
  const named = Object.values(definitions).flatMap((definition) =>
    definition.type === 'repositories' ? definition.repositories : [],
  )
  expect(named.length).toBeGreaterThan(0)
  for (const repository of [
    ...named,
    ...policyWaivers.map((waiver) => waiver.repository),
  ]) {
    expect(page).not.toContain(repository)
  }
  expect(
    fetch.mock.calls.filter(([target]) =>
      target.startsWith('/v1/policy-registrations/detail'),
    ),
  ).toEqual([])
})

// @verifies REQ-0091.
test('links the policy of another organization where the viewer can see its repository', async () => {
  const { app } = await open(reviewTargets.policiesViewer)
  const root = await policies(app)
  const [row] = await tableRows(root, 'policy-bindings')
  expect(cells(row!)[0]).toBe('acme/governance')
  expect(row!.querySelector('a')?.getAttribute('href')).toContain(
    'https://github.com/acme/governance/blob/',
  )
  expect(root.querySelector('.withheld')).toBeNull()
})

// @verifies REQ-0047, REQ-0073.
test('states what stops applying before unbinding, cancels without a change and marks the confirming action', async () => {
  const { app, fetch } = await open(reviewTargets.policies)
  const root = await policies(app)
  const {
    policies: [registered],
  } = respond(summaryTarget(policyOwners.administrator))!.body as PolicySummary
  const requirements = registered!.assignments.reduce(
    (total, entry) =>
      total + (entry.stage ? 1 : 0) + (entry.next === null ? 0 : 1),
    0,
  )
  const everyRepository = registered!.classes.find(
    (entry) => entry.type === 'all',
  )!
  const button = (await unbindButton(root, registered!))!
  button.click()
  await vi.waitFor(() => expect(dialog(root)).not.toBeNull())
  expect(text(root.querySelector('#binding-dialog-title'))).toBe(
    'Unbind policy',
  )
  expect(text(root.querySelector('#binding-dialog-consequence'))).toBe(
    `${requirements} requirements of this policy stop applying to the ${everyRepository.members} repositories of ${policyOwners.administrator}. History and past statements keep what applied.`,
  )
  const confirm = action(root, '#binding-dialog [type="submit"]')
  expect(text(confirm)).toBe('Unbind policy')
  expect(confirm.classList.contains('destructive')).toBe(true)
  action(root, '#binding-dialog button[type="button"]').click()
  await vi.waitFor(() => expect(dialog(root)).toBeNull())
  expect(fetch.mock.calls.some(([target]) => target.endsWith('/remove'))).toBe(
    false,
  )
  expect((button.getRootNode() as ShadowRoot).activeElement).toBe(button)

  const pending = (await tableRows(root, 'policy-bindings'))
    .map(cells)
    .findIndex((row) => row[3] === 'Not registered yet')
  ;(await tableRows(root, 'policy-bindings'))
    [pending]!.querySelector<HTMLButtonElement>('button')!
    .click()
  await vi.waitFor(() => expect(dialog(root)).not.toBeNull())
  expect(text(root.querySelector('#binding-dialog-consequence'))).toBe(
    'Its repository has not registered it, so no requirement stops applying. History and past statements keep what applied.',
  )
  action(root, '#binding-dialog [type="submit"]').click()
  await vi.waitFor(() =>
    expect(text(root.querySelector('[role="status"]'))).toBe('Policy unbound.'),
  )
  expect(text(history(root)[0]!)).toContain('Unbound')
  expect(text(history(root)[0]!)).toContain('Preview Administrator')
  expect([...root.querySelectorAll('dialog')].map((entry) => entry.id)).toEqual(
    [],
  )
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
  node instanceof Element &&
  ['pb-date', 'pb-commit-link'].includes(node.localName)
    ? (node.shadowRoot!.querySelector('time, code')?.textContent ?? '')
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

/** The filled share of the bar of a cell, or null without a bar. */
function filledShare(cell: HTMLTableCellElement) {
  const svg = cell
    .querySelector('pb-share-bar')!
    .shadowRoot!.querySelector('svg')
  return (
    svg &&
    Number(svg.querySelector('.filled')!.getAttribute('width')) /
      Number(svg.getAttribute('viewBox')!.split(' ')[2])
  )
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
test('states the unmet and waived requirements, the next start and what is not registered in the verdict', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  const { total } = inForceOf(policyOwners.administrator)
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
  expect(unmet).toBeGreaterThan(1)
  expect(waived).toBe(1)
  expect(verdict(root)).toBe(
    `${unmet} of ${all} requirements not met, 1 waived. Next requirement in 16 days. 1 of 2 policies is not registered yet. 10 repositories have nothing required.`,
  )
  const notes = root.querySelector<HTMLDetailsElement>('#counting')!
  expect(notes.open).toBe(false)
  expect(text(notes)).toContain(
    'each row is judged by its own requirement alone',
  )
  expect(notes.querySelector('a')?.getAttribute('href')).toBe(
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
    expect(rows[index]!.cells[0]!.querySelector('a')!.hash).toBe('#not-met')
    expect(row[2]).toBe(
      `${assignment.classes.join(', ')} · ${assignment.repositories} repositories`,
    )
    expect(row[3]).toMatch(/^[A-Z][a-z]+ \d+, \d{4}$/u)
    const { met } = assignment.outcomes!
    expect(row[4]).toBe(`${met} of ${assignment.repositories}`)
    expect(filledShare(rows[index]!.cells[4]!)).toBeCloseTo(
      met / assignment.repositories,
    )
    const metLink = rows[index]!.cells[4]!.querySelector('a')!
    expect(text(metLink)).toBe(`${met} of ${assignment.repositories}`)
    expect(new URL(metLink.href).searchParams.get('outcome')).toBe('met')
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
test('lists the upcoming requirements by date with their readiness, those not ready linked to the Rule Set page', async () => {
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
    expect(row[3]).toMatch(/^[A-Z][a-z]+ \d+, \d{4} \(in \d+ days\)$/u)
    expect(row[4]).toBe(`${next.ready} ready · ${next.not_ready} not ready`)
    const total = next.ready + next.not_ready
    const share = filledShare(rows[index]!.cells[4]!)
    if (total > 0) {
      expect(share).toBeCloseTo(next.ready / total)
    } else {
      expect(share).toBeNull()
    }
    const notReady = rows[index]!.cells[4]!.querySelector('a')
    if (next.not_ready > 0) {
      expect(notReady?.getAttribute('href')).toContain('#who-is-not-ready')
    } else {
      expect(notReady).toBeNull()
    }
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
    `All ${total(['met'])} requirements met. No requirement is upcoming.`,
  )
  expect(root.querySelector('#required-now > pb-data-table')).toBeNull()
  const met = root.querySelector('#required-now details')!
  expect(text(met.querySelector('summary'))).toBe(
    `${inForce.length} requirements are met by every repository`,
  )
  for (const [index, row] of (
    await tableRows(root, 'policy-required-met')
  ).entries()) {
    const { repositories } = inForce[index]!.assignment
    expect(cells(row)[4]).toBe(`${repositories} of ${repositories}`)
    expect(row.cells).toHaveLength(5)
    expect(filledShare(row.cells[4]!)).toBe(1)
  }
  expect(root.querySelector('#coming-up')).toBeNull()
})

// @verifies REQ-0049.
test('states a bound policy that its repository has not registered', async () => {
  const pending = await open(reviewTargets.policiesPending)
  const pendingRoot = await policies(pending.app)
  expect(verdict(pendingRoot)).toBe(
    'The bound policy is not registered yet, so nothing is required.',
  )
  expect(pendingRoot.querySelector('#required-now')).toBeNull()
  expect(pendingRoot.querySelector('#coming-up')).toBeNull()
  expect(pendingRoot.querySelector('#what-a-policy-does')).toBeNull()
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

// @verifies REQ-0046, REQ-0039.
test('links the note on unknown properties only where the repository list finds as many', async () => {
  const noteLinks = async (preview?: string, missing = false) => {
    const { app } = await open(
      reviewTargets.policies,
      undefined,
      preview,
      (url, result) =>
        missing && url.pathname === '/v1/repositories/overview' && result
          ? {
              ...result,
              body: {
                ...(result.body as RepositoryOverview),
                repositories: (
                  result.body as RepositoryOverview
                ).repositories.filter(
                  ({ repository }) => repository !== 'github.com/acme/widget',
                ),
              },
            }
          : result,
    )
    const rows = await tableRows(await policies(app), 'policy-classes')
    const links = rows.flatMap((row) =>
      [...row.querySelectorAll('a')]
        .filter((link) => link.textContent!.startsWith('Properties unknown'))
        .map((link) => link.getAttribute('href')),
    )
    app.remove()
    return links
  }
  expect(new Set(await noteLinks('overview-details'))).toEqual(
    new Set(['/repositories?properties=unknown&org=acme&mine=0']),
  )
  expect(await noteLinks('overview-details', true)).toEqual([])
  expect(await noteLinks()).toEqual([])
})

// @verifies REQ-0046.
test('defines each class, links its repositories by the same count and flags unknown properties', async () => {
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
    expect(note.includes(`Properties unknown for ${entry.unknown}`)).toBe(
      (entry.unknown ?? 0) > 0,
    )
  }
  expect(policy!.classes.some((entry) => entry.members === 0)).toBe(true)
  expect(policy!.classes.some((entry) => (entry.unknown ?? 0) > 0)).toBe(true)

  const { classes: definitions } = policyRegistrationFixture.document
  expect(rows.map((row) => row[1])).toEqual(
    policy!.classes.map(({ id }) => {
      const definition = definitions[id]!
      if (definition.type === 'all') {
        return 'Every repository of the organization except forks'
      }
      return definition.type === 'attribute'
        ? `Property ${definition.name} is ${definition.values.join(' or ')}`
        : `Listed: ${definition.repositories.join(', ') || 'no repository you can see'}`
    }),
  )
  const links = (await tableRows(root, 'policy-classes')).map((row) =>
    row.cells[2]!.querySelector('a'),
  )
  for (const [index, entry] of policy!.classes.entries()) {
    const link = links[index]
    expect(link === null).toBe(entry.members === 0)
    if (link) {
      const href = new URL(link.href)
      expect(href.pathname).toBe('/repositories')
      expect(href.searchParams.get('org')).toBe(policyOwners.administrator)
      expect(JSON.parse(href.searchParams.get('class')!)).toEqual([
        policy!.source,
        policy!.path,
        policy!.ref,
        entry.id,
      ])
    }
  }
})

const unavailable = { status: 503, body: { code: 'ledger_unavailable' } }

/** The rows of a table of a block, once drawn, as their cells' text. */
async function blockRows(root: ShadowRoot, name: string) {
  return (await tableRows(root, name)).map(cells)
}

/** The exemptions report of the administrator's organization over the last 90 days, as the page reads it. */
function exemptionsOf(fetch: ReturnType<typeof vi.fn>) {
  const call = fetch.mock.calls
    .map(([target]) => new URL(target as string, location.origin))
    .find((url) => url.pathname === '/v1/reports/exemptions')!
  expect(call.searchParams.get('owner')).toBe(policyOwners.administrator)
  return respond(`${call.pathname}${call.search}`)!.body as ExemptionReport
}

const daysFromToday = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

type Exemption = ExemptionReport['exemptions'][number]
const isWaived = (
  entry: Exemption,
): entry is Extract<Exemption, { kind: 'waived' }> => entry.kind === 'waived'
const isMonitored = (
  entry: Exemption,
): entry is Exclude<Exemption, { kind: 'waived' }> => entry.kind !== 'waived'

/** The report with other exemptions, for a case the fixtures do not hold. */
const withExemptions =
  (change: (entries: Exemption[]) => Exemption[]): Alter =>
  (url, result) => {
    if (url.pathname !== '/v1/reports/exemptions') {
      return result
    }
    const body = result.body as ExemptionReport
    return {
      ...result,
      body: { ...body, exemptions: change(body.exemptions) },
    }
  }

const dateIn = (cell: Element) =>
  cell.querySelector<HTMLElement & { value: string }>('pb-date')?.value

// @verifies REQ-0075.
test('splits the exemptions in effect into ending waivers and standing monitoring modes, each with who granted it', async () => {
  const { app, fetch } = await open(reviewTargets.policies)
  const root = await policies(app)
  const ending = await tableRows(root, 'policy-exemptions-ending')
  const standing = await tableRows(root, 'policy-exemptions-standing')
  const current = exemptionsOf(fetch).exemptions.filter(
    (entry) => entry.end === null,
  )
  expect(ending.length + standing.length).toBe(current.length)

  const waivers = current.filter(isWaived)
  expect(ending.map((row) => cells(row).slice(0, 4)).toSorted()).toEqual(
    waivers
      .map(({ repository, set, waiver }) => [
        shortName(repository),
        set.id,
        waiver?.reason ?? 'Not recorded',
        waiver?.sender ?? 'Not recorded',
      ])
      .toSorted(),
  )
  const ends = ending.map((row) => dateIn(row.cells[4]!))
  expect(ends).toEqual([
    ...waivers.flatMap(({ waiver }) => waiver?.expires ?? []).toSorted(),
    ...waivers.filter(({ waiver }) => !waiver).map(() => undefined),
  ])
  expect(ends.at(-1)).toBeUndefined()
  expect(cells(ending.at(-1)!).slice(4)).toEqual(['Not recorded', 'Not known'])
  expect(new URL(ending[0]!.cells[1]!.querySelector('a')!.href).pathname).toBe(
    '/rule-sets/detail',
  )

  const modes = current
    .filter(isMonitored)
    .toSorted((left, right) => left.start.localeCompare(right.start))
  expect(new Set(modes.map(({ kind }) => kind)).size).toBe(2)
  expect(new Set(modes.map(({ actor }) => actor)).size).toBeGreaterThan(1)
  expect(standing.map((row) => dateIn(row.cells[4]!))).toEqual(
    modes.map(({ start }) => start.slice(0, 10)),
  )
  expect(standing.map((row) => cells(row).slice(0, 4)).toSorted()).toEqual(
    modes
      .map((entry) => [
        shortName(entry.repository),
        entry.kind === 'lenient' ? 'Lenient' : 'Ignored',
        entry.note,
        entry.actor_name,
      ])
      .toSorted(),
  )
  expect(root.querySelector('#exemptions img')).toBeNull()
})

// @verifies REQ-0075.
test('says per waiver whether its repository is ready for the end and hints only at an unready one within 30 days', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  const rows = await tableRows(root, 'policy-exemptions-ending')
  const { repositories } = respond('/v1/repositories/overview')!
    .body as RepositoryOverview
  const seen = new Set<string>()
  for (const row of rows) {
    const [name, , , , , readiness] = cells(row)
    const end = dateIn(row.cells[4]!)
    if (end === undefined) {
      continue
    }
    const change = nextChange(
      repositories.find(({ repository }) => shortName(repository) === name)!,
    )!
    const hinted = row.querySelector('.hint') !== null
    expect(hinted, name).toBe(
      change.date === end && !change.ready && end <= daysFromToday(30),
    )
    if (change.date < end) {
      expect(readiness).toBe('An earlier change comes first')
      expect(new URL(row.cells[5]!.querySelector('a')!.href).pathname).toBe(
        `/repositories/acme/${name}`,
      )
      seen.add('earlier')
    } else if (change.ready) {
      expect(readiness).toBe('Ready')
      seen.add('ready')
    } else {
      expect(readiness).toMatch(
        new RegExp(`^Not ready: ${change.unmet[0]!.set.id} \\S`, 'u'),
      )
      seen.add(hinted ? 'unready soon' : 'unready later')
    }
  }
  expect(seen).toEqual(
    new Set(['earlier', 'ready', 'unready soon', 'unready later']),
  )
})

// @verifies REQ-0075.
test.each([
  ['today', 0, true],
  ['on the 30th day', 30, true],
  ['on the 31st day', 31, false],
])(
  'hints at an unready waiver that ends %s: %s days, %s',
  async (_name, days, hinted) => {
    const expires = daysFromToday(days)
    const { app } = await open(
      reviewTargets.policies,
      undefined,
      undefined,
      (url, result) => {
        if (url.pathname === '/v1/repositories/overview') {
          const body = result.body as RepositoryOverview
          return {
            ...result,
            body: {
              ...body,
              repositories: body.repositories.map((entry) =>
                entry.policy_next
                  ? {
                      ...entry,
                      policy_next: { ...entry.policy_next, date: expires },
                    }
                  : entry,
              ),
            },
          }
        }
        return withExemptions((entries) =>
          entries
            .filter(isWaived)
            .filter(({ repository }) =>
              repository.endsWith('/policy-waiver-soon'),
            )
            .map((entry) => ({
              ...entry,
              waiver: { ...entry.waiver!, expires },
            })),
        )(url, result)
      },
    )
    const [row] = await tableRows(
      await policies(app),
      'policy-exemptions-ending',
    )
    expect(cells(row!)[5]).toMatch(/^Not ready: /u)
    expect(row!.querySelector('.hint') !== null).toBe(hinted)
  },
)

// @verifies REQ-0075.
test('shows an unknown readiness for a repository outside the overview and the actor where the name is empty', async () => {
  const { app } = await open(
    reviewTargets.policies,
    undefined,
    undefined,
    withExemptions((entries) =>
      entries.map((entry) =>
        isMonitored(entry)
          ? { ...entry, actor: 'actor-7', actor_name: '' }
          : { ...entry, repository: 'github.com/acme/outside' },
      ),
    ),
  )
  const root = await policies(app)
  const ending = await blockRows(root, 'policy-exemptions-ending')
  expect(new Set(ending.map((row) => row[5]))).toEqual(new Set(['Not known']))
  const standing = await blockRows(root, 'policy-exemptions-standing')
  expect(new Set(standing.map((row) => row[3]))).toEqual(new Set(['actor-7']))
})

// @verifies REQ-0075.
test('lists the exemptions that ended in the last 90 days with who granted them, and the declared waivers that wait', async () => {
  const { app, fetch } = await open(reviewTargets.policies)
  const root = await policies(app)
  const { exemptions } = exemptionsOf(fetch)
  const current = exemptions.filter((entry) => entry.end === null)
  const ended = exemptions.filter((entry) => entry.end !== null)
  expect(ended.length).toBeGreaterThan(0)
  expect(
    (await blockRows(root, 'policy-exemptions-ended')).map((row) => [
      row[0],
      row[3],
    ]),
  ).toEqual(
    ended.map((entry) => [
      shortName(entry.repository),
      isWaived(entry)
        ? (entry.waiver?.sender ?? 'Not recorded')
        : entry.actor_name,
    ]),
  )

  const today = daysFromToday(0)
  const declared = policyWaivers
    .toSorted(
      (left, right) =>
        left.repository.localeCompare(right.repository) ||
        left.rule_set.id.localeCompare(right.rule_set.id),
    )
    .filter(
      (waiver) =>
        waiver.expires >= today &&
        !current.some(
          (entry) =>
            entry.kind === 'waived' &&
            entry.repository === waiver.repository &&
            entry.set.id === waiver.rule_set.id,
        ),
    )
  expect(declared.length).toBeGreaterThan(0)
  expect(declared.length).toBeLessThan(policyWaivers.length - 1)
  const declaredRows = await blockRows(root, 'policy-exemptions-declared')
  expect(declaredRows.map((row) => [row[0], row[2]])).toEqual(
    declared.map((waiver) => [shortName(waiver.repository), waiver.reason]),
  )
  const link = (
    await tableRows(root, 'policy-exemptions-declared')
  )[0]!.querySelector('a')!
  expect(new URL(link.href).pathname).toBe(
    `/repositories/${declared[0]!.repository.split('/').slice(1).join('/')}`,
  )
  const folded = [
    ...root.querySelectorAll<HTMLDetailsElement>('#exemptions details'),
  ]
  expect(folded.map(({ open: shows }) => shows)).toEqual([false, false])
  expect(folded.map((part) => text(part.querySelector('summary')))).toEqual([
    `${ended.length} ended in the last 90 days`,
    `${declared.length} declared, not in effect yet`,
  ])
  expect((root.querySelector('#exemptions') as Widget | null)?.link?.href).toBe(
    '/glossary#exemptions',
  )
})

// @verifies REQ-0075.
test('says in one line that there is no exemption, and when the registered policy cannot be read', async () => {
  const empty = await open(
    reviewTargets.policiesMet,
    undefined,
    undefined,
    (url, result) =>
      url.pathname === '/v1/policy-bindings/as-of'
        ? {
            ...result,
            body: {
              ...(result.body as PoliciesAsOf),
              policies: (result.body as PoliciesAsOf).policies.map(
                (policy) => ({ ...policy, waivers: [] }),
              ),
            },
          }
        : result,
  )
  const emptyRoot = await policies(empty.app)
  await vi.waitFor(() =>
    expect(
      [...emptyRoot.querySelectorAll('#exemptions .exemption-parts p')].map(
        text,
      ),
    ).toEqual([
      'No waiver in effect, no standing exemption, none ended in the last 90 days, none declared for later.',
    ]),
  )
  document.body.replaceChildren()

  const failing = await open(
    reviewTargets.policies,
    undefined,
    undefined,
    (url, result) =>
      url.pathname === '/v1/policy-bindings/as-of' ? unavailable : result,
  )
  const root = await policies(failing.app)
  await vi.waitFor(() =>
    expect(text(root.querySelector('#exemptions'))).toContain(
      'The registered policies could not be read',
    ),
  )
  expect(
    root.querySelector('pb-data-table[name="policy-exemptions-declared"]'),
  ).toBeNull()
})

// @verifies REQ-0075.
test('draws the requirements per day with the days a requirement started marked and says when the history starts', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  const series = await vi.waitFor(() => {
    const chart = root.querySelector<TimeSeries>('#history pb-time-series')
    expect(chart).not.toBeNull()
    return chart!
  })
  const started = policyRegistrationFixture.document.assignments.flatMap(
    ({ stages }) => stages.map(({ date }) => date),
  )
  expect(series.markers.length).toBeGreaterThan(0)
  expect(series.markers.every(({ date }) => started.includes(date))).toBe(true)
  expect(series.markers.map(({ label }) => label)).toContain(
    'baseline\u00a0·\u00a02.0\u00a0required',
  )
  expect(root.querySelector('#history .movement')).not.toBeNull()
  expect(root.querySelector('#history pb-period-control')).not.toBeNull()
})

// @verifies REQ-0075.
test("shows today's distribution while the history is young, and keeps the page usable when the history fails", async () => {
  const today = new Date().toISOString().slice(0, 10)
  const young = await open(
    reviewTargets.policies,
    undefined,
    undefined,
    (url, result) =>
      url.pathname === '/v1/reports/compliance'
        ? {
            ...result,
            body: {
              ...(result.body as ComplianceReport),
              recorded_since: today,
            },
          }
        : result,
  )
  const youngRoot = await policies(young.app)
  await vi.waitFor(() =>
    expect(text(youngRoot.querySelector('#history'))).toContain(
      'The trend appears from',
    ),
  )
  expect(youngRoot.querySelector('#history pb-time-series')).toBeNull()
  expect(
    youngRoot.querySelectorAll('#history ul.rows > li').length,
  ).toBeGreaterThan(0)
  document.body.replaceChildren()

  const failing = await open(
    reviewTargets.policies,
    undefined,
    undefined,
    (url, result) =>
      url.pathname === '/v1/reports/compliance' ? unavailable : result,
  )
  const root = await policies(failing.app)
  await vi.waitFor(() =>
    expect(root.querySelector('#history pb-error-state')).not.toBeNull(),
  )
  expect(text(root.querySelector('#verdict'))).toContain('requirements not met')
  expect(
    root.querySelector('pb-data-table[name="policy-required"]'),
  ).not.toBeNull()
})

/** The page as of a past day, which has neither the history nor the binding history of today's page. */
async function pastPolicies(app: CockpitApp) {
  const view = app.shadowRoot!.querySelector('pb-policies')!
  return vi.waitFor(() => {
    expect(view.shadowRoot?.querySelector('#verdict')).toBeTruthy()
    return view.shadowRoot!
  })
}

const asOfFixture = (date: string) =>
  respond(
    `/v1/policy-bindings/as-of?${new URLSearchParams({
      platform: 'github',
      host: 'github.com',
      owner: policyOwners.administrator,
      date,
    })}`,
  )!.body as PoliciesAsOf

// @verifies REQ-0046, REQ-0049.
test('shows what the policies required on a past day, read-only and without the counts of today', async () => {
  const day = policyDays.replaced
  const { app, fetch } = await open(reviewTargets.policiesOnDay)
  const root = await pastPolicies(app)
  const [policy] = asOfFixture(day).policies
  const assignments = policy!.assignments
  const inForce = assignments.filter(({ stage }) => stage !== null)
  const ahead = assignments.flatMap(({ stages }) =>
    stages.filter(({ started }) => !started),
  )
  expect(policy!.commit).not.toBe(policyRegistrationFixture.commit)
  const bar = root.querySelector<HTMLElement & { day: string; today: string }>(
    'pb-as-of',
  )!
  expect([bar.day, bar.today]).toEqual([
    day,
    `/policies/${policyOwners.administrator}`,
  ])
  expect(text(root.querySelector('#verdict'))).toBe(
    `1 policy was bound for ${policyOwners.administrator} at the end of that day. ${inForce.length} of ${assignments.length} requirements ${inForce.length === 1 ? 'was' : 'were'} in force.`,
  )
  expect(await tableRows(root, 'policy-required-on-day')).toHaveLength(
    inForce.length,
  )
  // The header names the kind of date, so the cell holds the date alone.
  for (const name of ['policy-required-on-day', 'policy-ahead-on-day']) {
    for (const row of await tableRows(root, name)) {
      expect(cells(row)[3]).not.toMatch(/^required/u)
    }
  }
  expect(await tableRows(root, 'policy-ahead-on-day')).toHaveLength(
    ahead.length,
  )
  const heading = root.querySelector('#policies-on-day h3')!
  const named = shown(heading).replace(/\s+/gu, ' ')
  expect(named).toContain(`commit ${policy!.commit.slice(0, 7)}`)
  expect(named).not.toContain(policy!.version!)
  expect(
    (await tableRows(root, 'policy-classes-on-day')).map(
      (row) => cells(row)[0],
    ),
  ).toEqual(policy!.classes.map(({ id }) => id))
  expect(
    (await tableRows(root, 'policy-waivers-on-day')).map((row) =>
      cells(row).at(-1),
    ),
  ).toEqual(
    policy!.waivers.map(({ in_force }) => (in_force ? 'In force' : 'Expired')),
  )
  const statement = new URL(
    root.querySelector<HTMLAnchorElement>('#today-only a')!.href,
  )
  expect(statement.searchParams.get('to')).toBe(day)
  for (const selector of [
    '#bind-policy',
    '#exemptions',
    '#history pb-period-control',
    '#policies-and-classes',
  ]) {
    expect(root.querySelector(selector)).toBeNull()
  }
  const paths = fetch.mock.calls.map(
    ([target]) => new URL(String(target), location.origin).pathname,
  )
  expect(paths).not.toContain('/v1/policy-bindings/summary')
  expect(paths).not.toContain('/v1/reports/exemptions')
})

// @verifies REQ-0046.
test('says that nothing was required on a day before the first binding', async () => {
  const { app } = await open(reviewTargets.policiesBeforeBindings)
  const root = await pastPolicies(app)
  const since = asOfFixture(policyDays.beforeBindings).bindings_recorded_since
  expect(text(root.querySelector('#verdict'))).toBe(
    `The policy bindings of ${policyOwners.administrator} are recorded from ${since}, so nothing was required on that day.`,
  )
  expect(root.querySelector('pb-data-table')).toBeNull()
})

const dayField = (root: ShadowRoot) =>
  root.querySelector<HTMLInputElement>(
    '#history form.as-of-form input[name="on"]',
  )!

// @verifies REQ-0046.
test('offers the day from the first binding to yesterday under History, today and on a past day, as the repository page does', async () => {
  const since = asOfFixture(policyDays.beforeBindings).bindings_recorded_since
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  await vi.waitFor(() => expect(dayField(root)).toBeTruthy())
  expect([
    dayField(root).min,
    dayField(root).max,
    dayField(root).value,
  ]).toEqual([since, yesterday, ''])
  expect(text(root.querySelector('#history form label'))).toBe('Show as of')
  dayField(root).value = '2001-01-01'
  root.querySelector<HTMLButtonElement>('#history form button')!.click()
  await vi.waitFor(() =>
    expect(text(root.querySelector('#day-problem'))).toBe(
      'Choose a day from the start of the history to yesterday.',
    ),
  )
  expect(dayField(root).getAttribute('aria-invalid')).toBe('true')
  dayField(root).value = policyDays.replaced
  root.querySelector<HTMLButtonElement>('#history form button')!.click()
  await vi.waitFor(() =>
    expect(window.location.search).toBe(`?on=${policyDays.replaced}`),
  )
  const past = await pastPolicies(app)
  await vi.waitFor(() => expect(dayField(past).value).toBe(policyDays.replaced))
})

// @verifies REQ-0046.
test('names repositories without host and organization, with the full name in the popup', async () => {
  const { app } = await open(reviewTargets.policies)
  const root = await policies(app)
  const rows = await vi.waitFor(() =>
    tableRows(root, 'policy-exemptions-ending'),
  )
  for (const row of rows) {
    const reference = row.cells[0]!.querySelector<Tooltip>('pb-tooltip')!
    expect(shortName(reference.description)).toBe(cells(row)[0])
    expect(reference.description).toContain('github.com/')
    expect(cells(row)[0]).not.toContain('/')
  }
})

// @verifies REQ-0046.
test('lists the registered states of the policies, each linked to the page as of its day', async () => {
  const { app } = await open(reviewTargets.policiesViewer)
  const root = await policies(app)
  const fold = await vi.waitFor(() => {
    const found = root.querySelector<HTMLDetailsElement>('.policy-states')
    expect(found).not.toBeNull()
    return found!
  })
  expect(fold.open).toBe(false)
  expect(text(fold.querySelector('summary'))).toBe('2 states')
  const table = fold.querySelector('pb-data-table')!
  await vi.waitFor(() =>
    expect(table.shadowRoot!.querySelector('tbody th a')).not.toBeNull(),
  )
  const days = [...table.shadowRoot!.querySelectorAll('tbody th a')].map(
    (link) =>
      new URL(link.getAttribute('href')!, location.origin).searchParams.get(
        'on',
      ),
  )
  expect(days).toEqual(['2026-10-05', '2026-10-01'])
})

// @verifies REQ-0046.
test('says when the registered states could not be read and keeps the page', async () => {
  const { app } = await open(
    reviewTargets.policiesViewer,
    undefined,
    undefined,
    (url, result) =>
      url.pathname === '/v1/policy-registrations'
        ? { status: 503, body: { code: 'ledger_unavailable' } }
        : result,
  )
  const root = await policies(app)
  await vi.waitFor(() =>
    expect(text(block(root))).toContain(
      'The registered states of the policies could not be read.',
    ),
  )
  expect(history(root).length).toBeGreaterThan(0)
})
