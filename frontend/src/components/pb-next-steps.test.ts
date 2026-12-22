import { afterEach, expect, test } from 'vitest'
import type { ExternalLink } from './pb-external-link'
import { type NextSteps, setupGuideUrl } from './pb-next-steps'

afterEach(() => document.body.replaceChildren())

async function mount(properties: Partial<NextSteps> = {}) {
  const element = document.createElement('pb-next-steps') as NextSteps
  Object.assign(element, properties)
  document.body.append(element)
  await element.updateComplete
  return element.shadowRoot!
}

const items = (root: ShadowRoot) =>
  [...root.querySelectorAll('li')].map((item) =>
    item.textContent!.replace(/\s+/gu, ' ').trim(),
  )

// @verifies REQ-0015.
test('lists the four steps in order under its heading and links the setup guide', async () => {
  const root = await mount()
  expect(root.querySelector('h2')!.textContent).toBe('Next steps')
  expect(items(root)).toEqual([
    'Add Please Behave to the repository: please init creates .please/ with a first check.',
    'Install the Git hooks with please sync, so the rules run before a commit and a push.',
    'Run the rules in CI and send the result with please publish. The first CI run that arrives makes the repository checked.',
    'Bind a policy for the organization on the Policies page to require Rule Sets. Without one, a repository is judged by its latest CI run only.',
  ])
  expect(root.querySelector('li a')).toBeNull()

  const link = root.querySelector<ExternalLink>('pb-external-link')!
  await link.updateComplete
  const anchor = link.shadowRoot!.querySelector('a')!
  expect(anchor.getAttribute('href')).toBe(setupGuideUrl)
  expect(anchor.getAttribute('target')).toBe('_blank')
  expect(anchor.getAttribute('aria-label')).toContain('opens in a new tab')
  expect(link.shadowRoot!.querySelector('pb-icon')!.getAttribute('name')).toBe(
    'external-link',
  )
})

// @verifies REQ-0015.
test('links the policies page where one is given and shows only the chosen steps', async () => {
  const root = await mount({ policies: '/policies/acme' })
  expect(root.querySelector('li a')!.textContent).toBe('Policies page')
  expect(root.querySelector('li a')!.getAttribute('href')).toContain(
    '/policies/acme',
  )

  const one = await mount({ steps: ['publish'], level: 3 })
  expect(one.querySelector('h3')!.textContent).toBe('Next steps')
  expect(items(one)).toHaveLength(1)
  expect(items(one)[0]).toContain('please publish')
})
