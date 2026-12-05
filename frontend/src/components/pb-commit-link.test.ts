import { afterEach, expect, test } from 'vitest'
import { CommitLink } from './pb-commit-link'
import type { Tooltip } from './pb-tooltip'

afterEach(() => document.body.replaceChildren())

async function mount(repository: string, commit: string, githubOnly = false) {
  const element = new CommitLink()
  element.githubOnly = githubOnly
  element.repository = repository
  element.commit = commit
  document.body.append(element)
  await element.updateComplete
  return element.shadowRoot!
}

// @verifies REQ-0021.
test('links the hash to the commit page and a separate control to GitHub', async () => {
  const root = await mount('github.com/acme/widget', '0123456789abcdef')
  const [page, github] = root.querySelectorAll('a')
  expect(page!.hasAttribute('data-route')).toBe(true)
  expect(page!.getAttribute('href')).toBe(
    '/commits/detail?repository=github.com%2Facme%2Fwidget&commit=0123456789abcdef',
  )
  expect(page!.querySelector('code')?.textContent).toBe('0123456')
  expect(page!.querySelector('.assistive')?.textContent).toBe(
    '0123456789abcdef',
  )
  expect(root.querySelector<Tooltip>('pb-tooltip')?.description).toBe(
    '0123456789abcdef',
  )
  expect(github!.getAttribute('href')).toBe(
    'https://github.com/acme/widget/commit/0123456789abcdef',
  )
  expect(github!.target).toBe('_blank')
  expect(github!.rel).toBe('noopener noreferrer')
  expect(github!.getAttribute('aria-label')).toBe(
    'Commit 0123456789abcdef on GitHub (opens in a new tab)',
  )
  expect(github!.querySelector('pb-icon')?.getAttribute('name')).toBe(
    'external-link',
  )
  expect(github!.hasAttribute('data-route')).toBe(false)
})

// @verifies REQ-0021.
test('links only to GitHub where the commit page is shown', async () => {
  const root = await mount('github.com/acme/widget', '0123456789abcdef', true)
  expect(root.querySelectorAll('a')).toHaveLength(1)
  const link = root.querySelector('a')!
  expect(link.href).toBe(
    'https://github.com/acme/widget/commit/0123456789abcdef',
  )
  expect(link.rel).toBe('noopener noreferrer')
  expect(root.querySelector('code')!.textContent).toBe('0123456')
  expect(root.querySelector<Tooltip>('pb-tooltip')?.description).toBe(
    '0123456789abcdef',
  )
  expect(link.querySelector('code')?.getAttribute('aria-hidden')).toBe('true')
  expect(link.querySelector('pb-icon')?.getAttribute('name')).toBe(
    'external-link',
  )
  expect(link.querySelector('.assistive')?.textContent).toBe(
    '0123456789abcdef (opens in a new tab)',
  )
})

// @verifies REQ-0021.
test('shows plain text for other repository values and keeps short commits whole', async () => {
  const root = await mount('github.com/acme/widget/<img>', 'abc')
  expect(root.querySelector('a')).toBeNull()
  expect(root.querySelector('code')!.textContent).toBe('abc')
  expect(root.querySelector('pb-tooltip')).toBeNull()
})
