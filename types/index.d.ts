export type SessionEntry = {
  id: string
  path: string
  cwd: string
  project: string
  title: string
  isCommandOnly: boolean
  lastUser: string
  lastActivity: number
  mtimeMs: number
  sizeBytes: number
}

export type ScanStatus = 'idle' | 'scanning' | 'ready' | 'error'

export type SessionContext = {
  currentId: string
  transcriptPath: string
  platform: string
}

declare module 'claude-code' {
  interface PluginState {
    'session-history': {
      sessions: Shaped<SessionEntry[]>
      context: Shaped<SessionContext>
      filter: string
      focusedId: string
      isFilterFocused: boolean
      isShowingAll: boolean
      status: ScanStatus
      message: string
    }
  }
}
