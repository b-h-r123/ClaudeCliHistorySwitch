import type { EngineInterface } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { scanSessions } from './scan'

const head = (cwd: string, text: string) =>
  JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: text } })

const tail = (ts: string) =>
  JSON.stringify({
    type: 'user',
    timestamp: ts,
    message: { role: 'user', content: '最后' },
  })

function parentOf(path: string): string | undefined {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut <= 0 ? undefined : path.slice(0, cut)
}

function leafOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return path.slice(cut + 1)
}

function fakeHost(
  files: Record<string, string>,
  mtimes: Record<string, number> = {},
  options: { failList?: boolean } = {},
) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const reads: string[] = []
  const store = new Map<string, unknown>()

  const dirs = new Set<string>()
  for (const path of Object.keys(files)) {
    let dir = parentOf(path)
    while (dir !== undefined && !dirs.has(dir)) {
      dirs.add(dir)
      dir = parentOf(dir)
    }
  }

  const childrenOf = (dir: string) => {
    const out: {
      name: string
      kind: 'file' | 'dir'
      size: number
      mtimeMs: number
      isLink: boolean
    }[] = []

    for (const sub of dirs) {
      if (parentOf(sub) === dir) {
        out.push({
          name: leafOf(sub),
          kind: 'dir',
          size: 0,
          mtimeMs: 0,
          isLink: false,
        })
      }
    }
    for (const [path, content] of Object.entries(files)) {
      if (parentOf(path) === dir) {
        out.push({
          name: leafOf(path),
          kind: 'file',
          size: encoder.encode(content).length,
          mtimeMs: mtimes[path] ?? 0,
          isLink: false,
        })
      }
    }
    return out
  }

  const host = {
    fs: {
      list: async (dir: string) => {
        if (options.failList && dir.endsWith('projects')) {
          throw new Error('boom')
        }
        return childrenOf(dir)
      },
      read: async (
        path: string,
        range?: { offset?: number; length?: number },
      ) => {
        const content = files[path]
        if (content === undefined) throw new Error(`ENOENT ${path}`)
        reads.push(path)
        const bytes = encoder.encode(content)
        const start = Math.max(0, range?.offset ?? 0)
        const end =
          range?.length === undefined
            ? bytes.length
            : Math.min(bytes.length, start + range.length)
        return decoder.decode(bytes.slice(start, end))
      },
      stat: async (path: string) => {
        const content = files[path]
        if (content === undefined) throw new Error(`ENOENT ${path}`)
        return {
          kind: 'file' as const,
          size: encoder.encode(content).length,
          mtimeMs: mtimes[path] ?? 0,
          isLink: false,
        }
      },
    },
    store: {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => {
        store.set(key, value)
      },
      delete: async (key: string) => {
        store.delete(key)
      },
      keys: async () => [...store.keys()],
    },
    env: {
      get: async (name: string) =>
        name === 'USERPROFILE' ? 'C:\\home' : undefined,
      set: async () => ({}),
    },
  }

  return { host: host as unknown as EngineInterface, reads, store }
}

test('scanSessions reads head/tail, sorts, and counts projects', async () => {
  const { host } = fakeHost(
    {
      'C:\\home\\.claude\\projects\\P1\\a.jsonl': [
        head('D:\\a', 'A 会话'),
        tail('2026-11-28T01:00:00.000Z'),
      ].join('\n'),
      'C:\\home\\.claude\\projects\\P2\\b.jsonl': [
        head('D:\\b', 'B 会话'),
        tail('2026-11-28T02:00:00.000Z'),
      ].join('\n'),
      'C:\\home\\.claude\\history.jsonl': '',
    },
    {
      'C:\\home\\.claude\\projects\\P1\\a.jsonl': 100,
      'C:\\home\\.claude\\projects\\P2\\b.jsonl': 200,
    },
  )

  const result = await scanSessions(host, {
    currentTranscriptPath: 'C:\\home\\.claude\\projects\\P1\\current.jsonl',
    platform: 'windows',
  })

  expect(result.entries.map(entry => entry.id)).toEqual(['b', 'a'])
  expect(result.projectCount).toBe(2)
  expect(result.error).toBeUndefined()
})

test('the second scan reuses the cache and a changed file is re-read', async () => {
  const mtimes = {
    'C:\\home\\.claude\\projects\\P1\\a.jsonl': 100,
    'C:\\home\\.claude\\projects\\P2\\b.jsonl': 200,
  }
  const { host, reads } = fakeHost(
    {
      'C:\\home\\.claude\\projects\\P1\\a.jsonl': [
        head('D:\\a', 'A 会话'),
        tail('2026-11-28T01:00:00.000Z'),
      ].join('\n'),
      'C:\\home\\.claude\\projects\\P2\\b.jsonl': [
        head('D:\\b', 'B 会话'),
        tail('2026-11-28T02:00:00.000Z'),
      ].join('\n'),
      'C:\\home\\.claude\\history.jsonl': '',
    },
    mtimes,
  )
  const options = {
    currentTranscriptPath: 'C:\\home\\.claude\\projects\\P1\\current.jsonl',
    platform: 'windows' as const,
  }

  await scanSessions(host, options)
  const afterFirst = reads.length

  await scanSessions(host, options)
  expect(reads.length).toBe(afterFirst)

  mtimes['C:\\home\\.claude\\projects\\P1\\a.jsonl'] = 101
  const beforeThird = reads.length
  await scanSessions(host, options)

  const rereads = reads.slice(beforeThird)
  expect(rereads).toContain('C:\\home\\.claude\\projects\\P1\\a.jsonl')
  expect(rereads).not.toContain('C:\\home\\.claude\\projects\\P2\\b.jsonl')
})

test('a listing failure becomes an error result, not a throw', async () => {
  const { host } = fakeHost({}, {}, { failList: true })

  const result = await scanSessions(host, {
    currentTranscriptPath: 'C:\\home\\.claude\\projects\\P1\\current.jsonl',
    platform: 'windows',
  })

  expect(result.entries).toEqual([])
  expect(result.error).toContain('boom')
})

test('a malformed line does not drop the session', async () => {
  const { host } = fakeHost({
    'C:\\home\\.claude\\projects\\P1\\a.jsonl': [
      'not json',
      head('D:\\a', '仍然可见'),
      tail('2026-11-28T01:00:00.000Z'),
    ].join('\n'),
    'C:\\home\\.claude\\history.jsonl': '',
  })

  const result = await scanSessions(host, {
    currentTranscriptPath: 'C:\\home\\.claude\\projects\\P1\\current.jsonl',
    platform: 'windows',
  })

  expect(result.entries[0]?.title).toBe('仍然可见')
})
