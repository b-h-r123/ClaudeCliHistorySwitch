import type { RenderSurface, UiCopyResult } from 'claude-code'

import { isSameProject } from './sessions'

export type ActivateTarget = {
  id: string
  path: string
  cwd: string
}

export type ActivateResult =
  | 'current'
  | 'switched'
  | 'opened-window'
  | 'copied'
  | 'copy-failed'

export type ActivateHost = {
  command: {
    run(input: { command: string; args?: string }): Promise<unknown>
  }
  session: {
    id(): Promise<string>
  }
  process: {
    run(
      argv: readonly string[],
      init?: { cwd?: string; timeoutMs?: number },
    ): Promise<{ exitCode: number }>
  }
  ui: {
    copy(input: {
      text: string
      surface?: RenderSurface
    }): Promise<UiCopyResult>
  }
  clock: {
    sleep(ms: number): Promise<void>
  }
}

const POLL_ATTEMPTS = 10
const POLL_INTERVAL_MS = 300
const WINDOW_TIMEOUT_MS = 15_000

export function resumeCommand(
  cwd: string,
  id: string,
  platform: string,
): string {
  if (platform === 'windows') {
    return `Set-Location -LiteralPath '${cwd.replace(/'/g, "''")}'; claude --resume ${id}`
  }
  return `cd '${cwd.replace(/'/g, "'\\''")}' && claude --resume ${id}`
}

export async function activateSession(
  $: ActivateHost,
  target: ActivateTarget,
  options: {
    currentTranscriptPath: string
    platform: string
    pluginRoot: string
    canOpenWindow: boolean
    surface?: RenderSurface
  },
): Promise<ActivateResult> {
  if (target.id === (await $.session.id())) return 'current'

  const sameProject = isSameProject(
    target.path,
    options.currentTranscriptPath,
    options.platform === 'windows',
  )

  if (sameProject) {
    try {
      await $.command.run({ command: 'resume', args: target.id })
    } catch {
      // the new-window path below is the fallback
    }

    for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
      if ((await $.session.id()) === target.id) return 'switched'
      if (attempt < POLL_ATTEMPTS - 1) await $.clock.sleep(POLL_INTERVAL_MS)
    }
  }

  if (options.platform === 'windows' && options.canOpenWindow) {
    try {
      const result = await $.process.run(
        [
          'powershell.exe',
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          `${options.pluginRoot}/hooks/open-window.ps1`,
          target.cwd,
          target.id,
        ],
        { cwd: target.cwd, timeoutMs: WINDOW_TIMEOUT_MS },
      )
      if (result.exitCode === 0) return 'opened-window'
    } catch {
      // fall through to the clipboard
    }
  }

  const command = resumeCommand(target.cwd, target.id, options.platform)
  const copy = await $.ui.copy({
    text: command,
    ...(options.surface !== undefined ? { surface: options.surface } : {}),
  })

  return copy.isCopied ? 'copied' : 'copy-failed'
}
