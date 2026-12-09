import { afterEach, expect, test } from 'vitest'
import { FactChip } from './pb-fact-chip'
import type { Tooltip } from './pb-tooltip'

afterEach(() => document.body.replaceChildren())

async function chip() {
  const element = new FactChip()
  element.label = 'Evidence'
  const detail = document.createElement('p')
  detail.slot = 'detail'
  detail.textContent = 'The latest head has direct check evidence.'
  element.append('Current', detail)
  document.body.append(element)
  await element.updateComplete
  return element
}

// @verifies REQ-0042.
test('shows its label and value in a button and keeps the detail in the shared tooltip', async () => {
  const element = await chip()
  const root = element.shadowRoot!
  const button = root.querySelector('button')!
  expect(button.type).toBe('button')
  expect(button.querySelector('.label')!.textContent).toBe('Evidence')
  const tooltip = root.querySelector<Tooltip>('pb-tooltip')!
  expect(tooltip.hasAttribute('interactive')).toBe(true)
  expect(tooltip.hasAttribute('external-trigger')).toBe(true)
  expect(tooltip.description).toBe('Evidence details')
  expect(
    root
      .querySelector<HTMLSlotElement>('slot[name="detail"]')!
      .assignedElements()[0]!.textContent,
  ).toBe('The latest head has direct check evidence.')
})

// @verifies REQ-0042.
test('opens the detail from the keyboard-focusable button and closes it with Escape', async () => {
  const element = await chip()
  const tooltip = element.shadowRoot!.querySelector('pb-tooltip')!
  const popup = tooltip.shadowRoot!.querySelector<HTMLElement>('#description')!
  expect(popup.hidden).toBe(true)
  element.shadowRoot!.querySelector('button')!.click()
  expect(popup.hidden).toBe(false)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  expect(popup.hidden).toBe(true)
})
