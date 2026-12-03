# Session History for Claude Code

A Claude Code plugin that adds `/history`: browse every local session across **all projects** in one keyboard-driven pane, and jump back into any of them.

It exists because the built-in `/resume` only lists sessions for the current workspace and shows very little context. The plugin package is named `session-history`; the repository is `ClaudeCliHistorySwitch`.

## Features

- **One pane, every project** — aggregates `~/.claude/projects/**/*.jsonl`.
- **Keyboard-first** — `↑`/`↓` move between sessions, `Enter` resumes, `Esc` closes. The list scrolls with the selection.
- **Useful rows** — relative time, project, and the first prompt, in a native picker that handles lists longer than the pane.
- **Filter as you type** — matches title, absolute project path, and session ID; space-separated terms are ANDed.
- **Less noise** — sessions that only ran slash commands are hidden by default; press `a` to show them.
- **Resume the right way** — same-project sessions resume in place; sessions from another project open in a new terminal window, keeping your current session untouched.
- **Fast rescans** — metadata is cached in the plugin's own `$.store`, invalidated by file size and mtime.
- **Local-only** — no network, no model calls, no uploads.

## Requirements

- Claude Code **2.1.332 or newer**. The plugin uses the function-hooks / mods API, which is marked early access and may change between releases.
- **Windows** for the "open in a new terminal window" path (PowerShell 5.1+ and `claude` on `PATH`). On other platforms the plugin copies a resume command to the clipboard instead.
- The `/resume <session-id>` slash command is scoped to the current project directory. That is why sessions from another project open in a separate window rather than switching in place.
- Developed against Claude Code **2.1.332**. The mods API is early access; the pane detects whether it actually holds the keyboard and shows a hint instead of silently failing when it does not.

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
| `↑` / `↓` | Move the selection in the picker (it scrolls internally) |
| `Enter` | Resume the selected session, or run the selected action |
| `Ctrl+X Tab` | Give the pane the keyboard if it opened without it |
| `Esc` | Close the pane |

The first three options in the picker are actions:

- `↻ 刷新` — rescan the projects.
- `◐ 显示/隐藏空会话` — toggle sessions that only ran slash commands.
- `⌕ 筛选…` — focus the filter box.

Press `↑` from the first session to reach them. The footer buttons do the same thing; `Tab` to them if you prefer the `f`/`a`/`r` hotkeys. While the picker has focus it owns printable keys, so letter hotkeys are not delivered there.

**What `Enter` does**

- **Same project** as the current session: closes the pane and runs the built-in `/resume <full-id>` in place.
- **Another project**: opens a new terminal window running `claude --resume <id>` in that project's directory. Your current session stays as it is.
- If the new window cannot start, the resume command is copied to your clipboard. If copying also fails, the command is shown in a toast and written to the debug log — the plugin never claims a success it did not verify.

The first `/history` of a session starts with an empty filter. Running `/history` again while the pane is open only refreshes it, keeping your filter and focus.

## How it works

- Scans `~/.claude/projects/<project>/<session>.jsonl` (up to 64 KiB from the head and 32 KiB from the tail of each file) and reads `~/.claude/history.jsonl` for title fallbacks.
- Builds a list with time, project, title, and last prompt, then caches metadata in the plugin's `$.store` keyed by file size and mtime.
- Draws a focused pane with a native `Select` picker and a filter input. The picker owns the arrow keys, so `↑`/`↓` move the selection even when there are more sessions than the pane can show; it scrolls internally.
- Never sends transcript data anywhere.

## Limitations

- **Local sessions only.** Cloud sessions and sessions on a remote machine are not listed.
- **Cross-project resume needs a new terminal window.** In-place switching is only possible inside the current project directory.
- **New-window launch is Windows-only.** Other platforms copy the command.
- No delete, rename, export, or full-transcript preview.
- The mods API is early access; a Claude Code update may require changes.

## Troubleshooting

**`↑`/`↓` do not move the selection**

The pane can open without the keyboard. `focus` is a request: Claude Code refuses it while the prompt holds a draft or another pane/dialog has the keyboard. When that happens the pane shows a dim line saying it is not focused. Click the pane or press `Ctrl+X Tab` to give it the keyboard, then use `↑`/`↓` and `Enter`.

Also note: `↑`/`↓` only move the selection; **`Enter` is what resumes the session**. If the pane is focused but shows nothing selectable, choose `↻ 刷新` or `⌕ 筛选…` at the top of the picker. A long list is fine: the picker scrolls internally, and `↑`/`↓` keep moving the selection.

**`f` / `a` / `r` do nothing**

The picker owns printable keys while it has focus, so the pane's button hotkeys do not receive them. Use the three action options at the top of the picker (`↑` from the first session), or press `Tab` to reach the footer buttons and then use the hotkeys.

**A session from another project does not switch in place**

The built-in `/resume <id>` is scoped to the current project directory. Sessions from other projects open in a new terminal window instead. If the window cannot start, the plugin copies the resume command (or shows it when copying fails).

**The new window flashes and closes**

The launcher waits 1.5 s and treats an immediate exit as a failure; the plugin then falls back to the clipboard. Run with `claude --debug` and check the log if it keeps happening.

## Changelog

- **0.1.3** — make the actions reachable from the picker: the first three options are 刷新, 显示/隐藏空会话, and 筛选… (the native picker consumes printable keys, so `f`/`a`/`r` do not reach the pane's buttons). Also resets the filter-focus state when the picker takes the keyboard, so the footer hotkeys are not blocked when they do receive keys.
- **0.1.2** — use a native `Select` picker instead of one button per row. Claude Code binds `↑`/`↓` to scrolling when a pane's content overflows; the picker owns the arrows, so they move the selection even with many sessions. The live detail panel was removed; row labels still carry time, project, and title.
- **0.1.1** — keep arrow-key navigation working: open the pane in dialog mode (`holdToasts`), reopen an unfocused open pane so it can take the keyboard again, and show a visible hint when the pane did not get the keyboard.
- **0.1.0** — first release.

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
- 使用：`/history`；`↑`/`↓` 移动选择，`Enter` 恢复；刷新/空会话/筛选在列表顶部，按 `↑` 到达后 `Enter`；`Esc` 关闭。
- 上下键没反应时，面板可能没拿到键盘：点击面板或按 `Ctrl+X Tab`；面板未聚焦时会显示提示。
- 同项目会话原地切换；其他项目会话在 Windows 新终端窗口打开，当前会话保持不变。
- 只读本机会话文件，不联网。
