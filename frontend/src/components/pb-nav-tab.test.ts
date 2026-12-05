import { afterEach, expect, test, vi } from 'vitest'
import { NavTab } from './pb-nav-tab'
import type { Tooltip } from './pb-tooltip'

afterEach(() => document.body.replaceChildren())

// @verifies REQ-0015.
test('renders a focusable native link and updates its current-page state', async () => {
  const tab = new NavTab()
  tab.href = '/attestations'
  tab.label = 'Attestations'
  tab.append(document.createElement('pb-icon'))
  document.body.append(tab)
  await tab.updateComplete

  const link = tab.shadowRoot!.querySelector('a')!
  expect(link.getAttribute('href')).toBe('/attestations')
  expect(link.getAttribute('aria-label')).toBe('Attestations')
  expect(link.querySelector('slot')?.assignedNodes()).toEqual([
    ...tab.childNodes,
  ])
  expect(link.hasAttribute('aria-current')).toBe(false)

  link.focus()
  expect(tab.shadowRoot!.activeElement).toBe(link)
  expect(link.tabIndex).toBe(0)

  tab.active = true
  await tab.updateComplete
  expect(link.getAttribute('aria-current')).toBe('page')

  tab.active = false
  await tab.updateComplete
  expect(link.hasAttribute('aria-current')).toBe(false)
})

// @verifies REQ-0015.
test('reveals only a hidden name and leaves the first touch tap available for navigation', async () => {
  const tab = new NavTab()
  tab.href = '#deployments'
  tab.label = 'Deployments'
  document.body.append(tab)
  await tab.updateComplete

  const link = tab.shadowRoot!.querySelector('a')!
  const label = link.querySelector<HTMLElement>('.label')!
  const wrapper = tab.shadowRoot!.querySelector<Tooltip>('pb-tooltip')!
  await wrapper.updateComplete
  const tooltip =
    wrapper.shadowRoot!.querySelector<HTMLElement>('[role="tooltip"]')!

  const labelWidth = vi.spyOn(label, 'clientWidth', 'get').mockReturnValue(80)
  vi.spyOn(label, 'scrollWidth', 'get').mockReturnValue(80)
  link.focus()
  expect(tooltip.hidden).toBe(true)
  link.blur()

  labelWidth.mockReturnValue(1)
  link.focus()
  expect(tooltip.hidden).toBe(false)
  expect(tooltip.textContent?.trim()).toBe('Deployments')
  expect(tooltip.getAttribute('aria-hidden')).toBe('true')
  link.blur()

  expect(
    link.dispatchEvent(
      new PointerEvent('click', {
        pointerType: 'touch',
        bubbles: true,
        composed: true,
        cancelable: true,
      }),
    ),
  ).toBe(true)
  expect(tooltip.hidden).toBe(true)
})
