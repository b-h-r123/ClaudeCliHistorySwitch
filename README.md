# Session History for Claude Code

A Claude Code plugin that adds `/history`: browse every local session across **all projects** in one keyboard-driven pane, and jump back into any of them.

It exists because the built-in `/resume` only lists sessions for the current workspace and shows very little context. The plugin package is named `session-history`; the repository is `ClaudeCliHistorySwitch`.

## Features

- **One pane, every project** — aggregates `~/.claude/projects/**/*.jsonl`.
- **Keyboard-first** — `↑`/`↓` move between sessions, `Enter` resumes, `Esc` closes. The list scrolls with the selection.
- **Useful rows** — relative time, project, and the first prompt; a detail area shows the full path, session ID, and last prompt.
- **Filter as you type** — matches title, absolute project path, and session ID; space-separated terms are ANDed.
- **Less noise** — sessions that only ran slash commands are hidden by default; press `a` to show them.
- **Resume the right way** — same-project sessions resume in place; sessions from another project open in a new terminal window, keeping your current session untouched.
- **Fast rescans** — metadata is cached in the plugin's own `$.store`, invalidated by file size and mtime.
- **Local-only** — no network, no model calls, no uploads.

## Requirements

- Claude Code **2.1.332 or newer**. The plugin uses the function-hooks / mods API, which is marked early access and may change between releases.
- **Windows** for the "open in a new terminal window" path (PowerShell 5.1+ and `claude` on `PATH`). On other platforms the plugin copies a resume command to the clipboard instead.
- The `/resume <session-id>` slash command is scoped to the current project directory. That is why sessions from another project open in a separate window rather than switching in place.

## Install

From Claude Code (recommended):

```text
/plugin install session-history --marketplace b-h-r123/ClaudeCliHistorySwitch
```

Answer yes when asked to add the marketplace, then choose the user scope.

Shell equivalent:

```bash
claude plugin install session-history --marketplace b-h-r123/ClaudeCliHistorySwitch
```

Local development, loading a checkout directly:

```bash
claude --plugin-dir "<path-to-this-repo>"
```

## Usage

Run `/history` in any Claude Code session.

| Key | Action |
| --- | --- |
| `↑` / `↓` | Move the selection (the pane scrolls to it) |
| `Enter` | Resume the selected session |
| `f` | Focus the filter box |
| `a` | Show/hide command-only sessions |
| `r` | Rescan |
| `Esc` | Close the pane |

**What `Enter` does**

- **Same project** as the current session: closes the pane and runs the built-in `/resume <full-id>` in place.
- **Another project**: opens a new terminal window running `claude --resume <id>` in that project's directory. Your current session stays as it is.
- If the new window cannot start, the resume command is copied to your clipboard. If copying also fails, the command is shown in a toast and written to the debug log — the plugin never claims a success it did not verify.

The first `/history` of a session starts with an empty filter. Running `/history` again while the pane is open only refreshes it, keeping your filter and focus.

## How it works

- Scans `~/.claude/projects/<project>/<session>.jsonl` (up to 64 KiB from the head and 32 KiB from the tail of each file) and reads `~/.claude/history.jsonl` for title fallbacks.
- Builds a list with time, project, title, and last prompt, then caches metadata in the plugin's `$.store` keyed by file size and mtime.
- Draws a focused pane of buttons and an input. The engine moves focus with the arrow keys and scrolls the focused row into view.
- Never sends transcript data anywhere.

## Limitations

- **Local sessions only.** Cloud sessions and sessions on a remote machine are not listed.
- **Cross-project resume needs a new terminal window.** In-place switching is only possible inside the current project directory.
- **New-window launch is Windows-only.** Other platforms copy the command.
- No delete, rename, export, or full-transcript preview.
- The mods API is early access; a Claude Code update may require changes.

## Development

```bash
claude plugin test "<path-to-this-repo>"
claude plugin validate "<path-to-this-repo>"
```

Layout:

- `hooks/sessions.ts` — pure parsing, filtering, formatting
- `hooks/scan.ts` — filesystem scan and cache
- `hooks/view.ts` — pane view model
- `hooks/activate.ts` — resume, new window, clipboard fallback
- `hooks/register.tsx` — command, state, pane rendering, focus
- `hooks/open-window.ps1` — Windows launcher

## Privacy

Reads only `~/.claude/projects/**/*.jsonl` and `~/.claude/history.jsonl` on the local machine. No network access. Nothing is sent to a model or any external service.

## License

MIT. See [LICENSE](LICENSE).

## 中文快速开始

- 安装：`/plugin install session-history --marketplace b-h-r123/ClaudeCliHistorySwitch`
- 使用：`/history`；`↑`/`↓` 选择，`Enter` 恢复，`f` 筛选，`a` 显示/隐藏空会话，`r` 刷新，`Esc` 关闭。
- 同项目会话原地切换；其他项目会话在 Windows 新终端窗口打开，当前会话保持不变。
- 只读本机会话文件，不联网。
