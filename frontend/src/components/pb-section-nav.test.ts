import { afterEach, expect, test, vi } from 'vitest'
import { type SectionItem, SectionNav } from './pb-section-nav'

afterEach(() => document.body.replaceChildren())

const items: SectionItem[] = [
  { label: 'Requirements', section: 'requirements', detail: '2 not met' },
  { label: 'Checks', section: 'checks' },
]

async function mount() {
  const element = new SectionNav()
  element.items = items
  document.body.append(element)
  await element.updateComplete
  const root = element.shadowRoot!
  return { element, root, links: [...root.querySelectorAll('a')] }
}

// @verifies REQ-0015.
test('is a named navigation landmark with one link per item in order, wrapping onto lines', async () => {
  const { root, links } = await mount()
  expect(root.querySelector('nav')!.getAttribute('aria-label')).toBe(
    'Sections of this page',
  )
  expect(
    links.map((link) => [
      link.getAttribute('href'),
      link.textContent!.replace(/\s+/gu, ' ').trim(),
    ]),
  ).toEqual([
    ['#requirements', 'Requirements · 2 not met'],
    ['#checks', 'Checks'],
  ])
  expect(links[0]!.querySelector('.muted')).not.toBeNull()
  const styles = (SectionNav.styles as { cssText: string }[])
    .map((sheet) => sheet.cssText)
    .join('')
  expect(styles).toContain('flex-wrap: wrap')
  expect(styles).toContain('var(--target-min-size)')
})

test('asks for the section on a plain click and leaves a modified click to the browser', async () => {
  const { element, links } = await mount()
  const opened = vi.fn()
  element.addEventListener('section-open', (event) =>
    opened((event as CustomEvent<string>).detail),
  )
  const plain = new MouseEvent('click', { bubbles: true, cancelable: true })
  links[1]!.dispatchEvent(plain)
  expect(plain.defaultPrevented).toBe(true)
  expect(opened).toHaveBeenCalledExactlyOnceWith('checks')
  const modified = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    metaKey: true,
  })
  links[1]!.dispatchEvent(modified)
  expect(modified.defaultPrevented).toBe(false)
  expect(opened).toHaveBeenCalledOnce()
})
