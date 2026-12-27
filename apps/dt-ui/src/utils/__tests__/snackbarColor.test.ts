import { expect, it } from 'vitest'
import { snackbarColor } from '../snackbarColor'

it('keeps the colour of a warning and an error, and gives a success or a note none', () => {
  expect(snackbarColor('error')).toBe('error')
  expect(snackbarColor('warning')).toBe('warning')
  expect(snackbarColor('success')).toBeUndefined()
  expect(snackbarColor('info')).toBeUndefined()
  expect(snackbarColor(undefined)).toBeUndefined()
})
