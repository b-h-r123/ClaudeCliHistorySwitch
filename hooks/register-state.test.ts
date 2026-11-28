import type { EngineInterface } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { resetFilterForOpen } from './register'

test('opening resets the filter unless the pane is already open', async () => {
  const writes: unknown[] = []
  const fake = {
    state: {
      get: async () => ({ value: 'deploy', version: 1 }),
      set: async (_ref: unknown, value: unknown) => {
        writes.push(value)
        return { isSet: true, version: 2 }
      },
    },
  } as unknown as EngineInterface

  await resetFilterForOpen(fake, false)
  expect(writes).toEqual([''])

  writes.length = 0
  await resetFilterForOpen(fake, true)
  expect(writes).toEqual([])
})
