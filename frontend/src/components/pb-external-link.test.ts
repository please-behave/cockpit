import { afterEach, expect, test } from 'vitest'
import { ExternalLink } from './pb-external-link'

afterEach(() => document.body.replaceChildren())

// @verifies REQ-0026.
test('opens in a new tab without referrer or opener and names GitHub and the new tab', async () => {
  const link = new ExternalLink()
  link.href = 'https://github.com/acme/widget'
  link.text = 'GitHub'
  link.description = 'Repository github.com/acme/widget'
  document.body.append(link)
  await link.updateComplete
  const anchor = link.shadowRoot!.querySelector('a')!
  expect(anchor.target).toBe('_blank')
  expect(anchor.rel).toBe('noopener noreferrer')
  expect(anchor.getAttribute('aria-label')).toBe(
    'Repository github.com/acme/widget on GitHub (opens in a new tab)',
  )
  expect(anchor.querySelector('pb-icon')?.getAttribute('name')).toBe(
    'external-link',
  )
})
