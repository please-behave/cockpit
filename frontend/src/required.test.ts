import { describe, expect, it } from 'vitest'
import { required } from './required'

describe('required', () => {
  it('returns a present value, including falsy ones', () => {
    expect(required(0, 'number')).toBe(0)
    expect(required('', 'text')).toBe('')
  })

  it.each([null, undefined])('names the missing value for %s', (value) => {
    expect(() => required(value, 'tooltip description')).toThrow(
      'Missing tooltip description',
    )
  })
})
