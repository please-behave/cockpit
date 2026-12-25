// @verifies REQ-0083, REQ-0087.
import { html } from 'lit'
import { expect, test } from 'vitest'
import { flowHeight, lineWidth, linkLine, textHeight } from './text-lines'

const textLine = textHeight('one', 60)

const link = html`<a class="x" href=${'/a very long address that no one sees'}>name</a>`

test.each([
  ['nothing', undefined, 0],
  ['a text that fits', 'one two', textLine],
  ['a text that breaks at a space', 'eleven letters', 2 * textLine],
  ['a text that breaks after a hyphen', 'eleven-letters', 2 * textLine],
  ['a word longer than two lines', 'n'.repeat(18), 3 * textLine],
  ['a link, whose address takes no room', link, linkLine],
  [
    'a line without a link after one',
    html`${link}<br>text`,
    linkLine + textLine,
  ],
])('estimates the height of %s', (_case, content, height) => {
  expect(textHeight(content, 60)).toBeCloseTo(height)
})

test('counts the text of nested templates once and none of their tags', () => {
  expect(lineWidth(html`<b>${['na', html`<i>me</i>`]}</b>`)).toBeCloseTo(
    lineWidth('name'),
  )
})

test('moves a part that does not fit to the next line, and what follows a list of several lines', () => {
  const name = lineWidth('name')
  expect(flowHeight(['name', 'name'], [], 2 * name + 16, 16)).toBe(linkLine)
  expect(flowHeight(['name', 'name'], [], 2 * name + 15, 16)).toBe(2 * linkLine)
  expect(flowHeight(['name', 'name'], ['x'], name + 40, 16)).toBe(3 * linkLine)
  expect(flowHeight(['name'], ['x'], name + 40, 16)).toBe(linkLine)
})
