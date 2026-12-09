import { afterEach, expect, test, vi } from 'vitest'
import { ColumnDivider } from './pb-column-divider'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

async function divider() {
  const element = new ColumnDivider()
  element.label = 'Resize boundary between Name and Kind'
  element.value = 40
  element.minimum = 5
  element.maximum = 90
  element.setPointerCapture = vi.fn()
  document.body.append(element)
  await element.updateComplete
  return element
}

// @verifies REQ-0018.
test('is a focusable separator that exposes the columns it sits between and its value', async () => {
  const element = await divider()
  expect(element.getAttribute('role')).toBe('separator')
  expect(element.getAttribute('aria-orientation')).toBe('vertical')
  expect(element.tabIndex).toBe(0)
  expect(element.getAttribute('aria-label')).toBe(
    'Resize boundary between Name and Kind',
  )
  expect(element.getAttribute('aria-valuenow')).toBe('40')
  expect(element.getAttribute('aria-valuemin')).toBe('5')
  expect(element.getAttribute('aria-valuemax')).toBe('90')
})

// @verifies REQ-0018.
test('reports a pointer drag from its start until it ends and captures the pointer', async () => {
  const element = await divider()
  const phases: unknown[] = []
  element.addEventListener('divider-drag', (event) =>
    phases.push((event as CustomEvent).detail),
  )
  element.dispatchEvent(
    new PointerEvent('pointerdown', { clientX: 100, pointerId: 3 }),
  )
  element.dispatchEvent(new PointerEvent('pointermove', { clientX: 130 }))
  element.dispatchEvent(new PointerEvent('pointerup', { clientX: 120 }))
  element.dispatchEvent(new PointerEvent('pointermove', { clientX: 400 }))
  expect(element.setPointerCapture).toHaveBeenCalledWith(3)
  expect(phases).toEqual([
    { phase: 'start', offset: 0 },
    { phase: 'move', offset: 30 },
    { phase: 'end', offset: 20 },
  ])
})

// @verifies REQ-0018.
test('reverses pointer and arrow key movement in a right-to-left context', async () => {
  const element = await divider()
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    direction: 'rtl',
  } as CSSStyleDeclaration)
  const steps: unknown[] = []
  element.addEventListener('divider-step', (event) =>
    steps.push((event as CustomEvent).detail),
  )
  element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
  element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
  expect(steps).toEqual([{ offset: -16 }, { offset: 16 }])

  const drag: unknown[] = []
  element.addEventListener('divider-drag', (event) =>
    drag.push((event as CustomEvent).detail),
  )
  element.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100 }))
  element.dispatchEvent(new PointerEvent('pointermove', { clientX: 130 }))
  expect(drag[1]).toEqual({ phase: 'move', offset: -30 })
})
