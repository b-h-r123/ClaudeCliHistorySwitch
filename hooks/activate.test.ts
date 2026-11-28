import type { RenderSurface, UiCopyResult } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import {
  activateSession,
  resumeCommand,
  type ActivateHost,
} from './activate'

function fakeHost(config: {
  nextId: () => string
  commandRun?: (input: { command: string; args?: string }) => Promise<unknown>
  processRun?: (
    argv: readonly string[],
    init?: { cwd?: string; timeoutMs?: number },
  ) => Promise<{ exitCode: number }>
  copyResult?: UiCopyResult
}) {
  const commandCalls: { command: string; args?: string }[] = []
  const processCalls: {
    argv: readonly string[]
    init?: { cwd?: string; timeoutMs?: number }
  }[] = []
  const copies: string[] = []
  const copyInputs: { text: string; surface?: RenderSurface }[] = []
  let sleeps = 0

  const host: ActivateHost = {
    command: {
      run: async input => {
        commandCalls.push(input)
        return config.commandRun ? config.commandRun(input) : {}
      },
    },
    session: {
      id: async () => config.nextId(),
    },
    process: {
      run: async (argv, init) => {
        processCalls.push({ argv, init })
        return config.processRun
          ? config.processRun(argv, init)
          : { exitCode: 0 }
      },
    },
    ui: {
      copy: async input => {
        copyInputs.push(input)
        copies.push(input.text)
        return config.copyResult ?? { isCopied: true }
      },
    },
    clock: {
      sleep: async () => {
        sleeps += 1
      },
    },
  }

  return {
    host,
    commandCalls,
    processCalls,
    copies,
    copyInputs,
    sleeps: () => sleeps,
  }
}

const target = {
  id: 'target',
  path: 'D:\\work\\p\\target.jsonl',
  cwd: 'D:\\work',
}

const options = {
  currentTranscriptPath: 'D:\\work\\p\\cur.jsonl',
  platform: 'windows',
  pluginRoot: 'D:\\plugin',
  canOpenWindow: true,
}

test('the current session is a no-op', async () => {
  const f = fakeHost({ nextId: () => 'target' })

  const result = await activateSession(f.host, target, options)

  expect(result).toBe('current')
  expect(f.commandCalls).toEqual([])
  expect(f.processCalls).toEqual([])
})

test('a same-project session resumes in place once the id changes', async () => {
  let idCalls = 0
  const f = fakeHost({
    nextId: () => {
      idCalls += 1
      return idCalls >= 3 ? 'target' : 'current'
    },
  })

  const result = await activateSession(f.host, target, options)

  expect(result).toBe('switched')
  expect(f.commandCalls).toEqual([{ command: 'resume', args: 'target' }])
  expect(f.processCalls).toEqual([])
})

test('a cross-project session never calls /resume and opens a window', async () => {
  const f = fakeHost({ nextId: () => 'current' })
  const other = {
    id: 'target',
    path: 'C:\\other\\p\\target.jsonl',
    cwd: 'C:\\other',
  }

  const result = await activateSession(f.host, other, options)

  expect(result).toBe('opened-window')
  expect(f.commandCalls).toEqual([])
  expect(f.processCalls).toHaveLength(1)
  expect(f.processCalls[0]?.argv).toContain('powershell.exe')
  expect(f.processCalls[0]?.argv).toContain('C:\\other')
  expect(f.processCalls[0]?.argv).toContain('target')
  expect(f.processCalls[0]?.init?.cwd).toBe('C:\\other')
})

test('a failed or timed-out resume falls back to a window, then the clipboard', async () => {
  const f = fakeHost({
    nextId: () => 'current',
    processRun: async () => ({ exitCode: 1 }),
  })

  const result = await activateSession(f.host, target, options)

  expect(result).toBe('copied')
  expect(f.commandCalls).toHaveLength(1)
  expect(f.copies).toEqual([
    "Set-Location -LiteralPath 'D:\\work'; claude --resume target",
  ])
})

test('a rejected resume still falls back to a window', async () => {
  const f = fakeHost({
    nextId: () => 'current',
    commandRun: async () => {
      throw new Error('refused')
    },
  })

  const result = await activateSession(f.host, target, options)

  expect(result).toBe('opened-window')
  expect(f.commandCalls).toHaveLength(1)
  expect(f.processCalls).toHaveLength(1)
})

test('a remote session skips the new window and copies', async () => {
  const f = fakeHost({ nextId: () => 'current' })
  const other = {
    id: 'target',
    path: 'C:\\other\\p\\target.jsonl',
    cwd: 'C:\\other',
  }

  const result = await activateSession(f.host, other, {
    ...options,
    canOpenWindow: false,
  })

  expect(result).toBe('copied')
  expect(f.processCalls).toEqual([])
  expect(f.copies).toHaveLength(1)
})

test('a failed clipboard copy is not reported as copied', async () => {
  const f = fakeHost({
    nextId: () => 'current',
    processRun: async () => ({ exitCode: 1 }),
    copyResult: { isCopied: false, reason: 'no-clipboard' },
  })

  const result = await activateSession(f.host, target, options)

  expect(result).toBe('copy-failed')
})

test('the copy targets the surface the person pressed', async () => {
  const f = fakeHost({
    nextId: () => 'current',
    processRun: async () => ({ exitCode: 1 }),
  })

  await activateSession(f.host, target, {
    ...options,
    surface: 'terminal',
  })

  expect(f.copyInputs).toHaveLength(1)
  expect(f.copyInputs[0]?.surface).toBe('terminal')
})

test('resumeCommand quotes the directory', () => {
  expect(resumeCommand('D:\\My Work', 'a', 'windows')).toBe(
    "Set-Location -LiteralPath 'D:\\My Work'; claude --resume a",
  )
  expect(resumeCommand("/tmp/it's", 'a', 'linux')).toBe(
    "cd '/tmp/it'\\''s' && claude --resume a",
  )
})
