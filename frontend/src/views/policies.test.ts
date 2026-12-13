import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  createPolicyFixture,
  policyOwners,
  respond,
  reviewTargets,
} from '../../../tools/preview/fixtures.mjs'
import { CockpitApp } from '../components/app'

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

async function open(path: string, pageSize?: string) {
  const policyFixture = createPolicyFixture()
  const fetch = vi.fn(async (target: string, init?: RequestInit) => {
    const url = new URL(target, location.origin)
    if (pageSize && !init?.method && url.pathname === '/v1/policy-bindings') {
      url.searchParams.set('limit', pageSize)
    }
    const result =
      policyFixture(
        url,
        init?.method,
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      ) ?? respond(target)!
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
  expect(root.querySelector('h1')?.textContent).toBe(
    `Policies for ${policyOwners.viewer}`,
  )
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

// @verifies REQ-0046.
test('opens the organization policy page from the dashboard repository map', async () => {
  const { app } = await open('/')
  const link = await vi.waitFor(() => {
    const map = app
      .shadowRoot!.querySelector('pb-dashboard')
      ?.shadowRoot?.querySelector('pb-repository-map')
    const sections = [
      ...(map?.shadowRoot?.querySelectorAll('pb-section') ?? []),
    ]
    const link = sections
      .map((section) =>
        section.shadowRoot?.querySelector<HTMLAnchorElement>(
          `a[href="${reviewTargets.policies}"]`,
        ),
      )
      .find(Boolean)
    expect(link).toBeTruthy()
    return link!
  })
  link.click()
  await vi.waitFor(() =>
    expect(app.shadowRoot!.querySelector('pb-policies')).not.toBeNull(),
  )
  const root = await policies(app)
  expect(root.querySelector('h1')?.textContent).toBe(
    `Policies for ${policyOwners.administrator}`,
  )
})
