import { html, render } from 'lit'
import { afterEach, expect, test } from 'vitest'
import { chartFixtures } from '../../../tools/preview/fixtures.mjs'
import type { ShareBar } from './pb-share-bar'
import './pb-share-bar'

afterEach(() => {
  render(null, document.body)
})

async function show(value: number, total: number, counts: string) {
  render(
    html`<pb-share-bar tone="passed" .value=${value} .total=${total}>${counts}</pb-share-bar>`,
    document.body,
  )
  const element = document.querySelector<ShareBar>('pb-share-bar')!
  await element.updateComplete
  return element
}

const bar = (element: ShareBar) => element.shadowRoot!.querySelector('svg')
const widthOf = (element: ShareBar, part: string) =>
  Number(bar(element)!.querySelector(part)!.getAttribute('width'))

/** The filled part and the rest in CSS pixels. */
async function parts({ value, total }: { value: number; total: number }) {
  const element = await show(value, total, `${value} met of ${total}`)
  const length = Number(bar(element)!.getAttribute('viewBox')!.split(' ')[2])
  const filled = widthOf(element, '.filled')
  return { filled, rest: length - filled, length }
}

// @verifies REQ-0051. The bar follows its counts and adds nothing for assistive technology or the keyboard.
test('draws a hidden bar directly after the counts', async () => {
  const element = await show(16, 22, '16 met of 22')
  expect(element.textContent).toBe('16 met of 22')
  const svg = bar(element)!
  expect(svg.getAttribute('aria-hidden')).toBe('true')
  expect(svg.classList.contains('tone-passed')).toBe(true)
  expect(
    [...element.shadowRoot!.children].map(({ localName }) => localName),
  ).toEqual(['slot', 'span', 'svg'])
  expect(
    element.shadowRoot!.querySelector('[tabindex], pb-tooltip, title'),
  ).toBeNull()
})

// @verifies REQ-0051. A bar never stands without its numbers, and a share of nothing has no bar.
test('draws no bar without counts or with a total of zero', async () => {
  expect(bar(await show(16, 22, ''))).toBeNull()
  expect(bar(await show(16, 22, ' \n '))).toBeNull()
  const none = await show(0, 0, '0 ready')
  expect(bar(none)).toBeNull()
  expect(none.shadowRoot!.querySelector('slot')).not.toBeNull()
})

// @verifies REQ-0051. Only zero is empty and only the whole is full.
test('keeps a small part and a small rest visible', async () => {
  const { typical, zero, full, oneOfMany, allButOne } = chartFixtures.shareBar
  const share = await parts(typical)
  expect(share.filled / share.length).toBeCloseTo(typical.value / typical.total)
  expect((await parts(zero)).filled).toBe(0)
  expect((await parts(full)).rest).toBe(0)
  expect((await parts(oneOfMany)).filled).toBeGreaterThanOrEqual(4)
  expect((await parts(allButOne)).rest).toBeGreaterThanOrEqual(4)
})
