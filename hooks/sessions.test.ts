import { expect, test } from 'claude-code/testing'

import { parseHead, parseHistory, parseTail } from './sessions'

test('parseHead takes the first real prompt, cwd, and normalizes whitespace', () => {
  const text = [
    JSON.stringify({ type: 'mode', sessionId: 'x' }),
    JSON.stringify({
      type: 'user',
      isMeta: true,
      cwd: 'C:\\p',
      message: { role: 'user', content: '<local-command-caveat>x' },
    }),
    JSON.stringify({
      type: 'user',
      cwd: 'C:\\p',
      message: { role: 'user', content: '  第一行\n\n 第二行  ' },
    }),
  ].join('\n')

  expect(parseHead(text)).toEqual({
    cwd: 'C:\\p',
    title: '第一行 第二行',
    hasRealPrompt: true,
  })
})

test('parseHead reads text blocks and prefers a summary', () => {
  const text = [
    JSON.stringify({ type: 'summary', summary: '摘要标题' }),
    JSON.stringify({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: '正文' }] },
    }),
  ].join('\n')

  expect(parseHead(text)).toEqual({
    cwd: undefined,
    title: '摘要标题',
    hasRealPrompt: true,
  })
})

test('parseHead marks command-only sessions', () => {
  const text = JSON.stringify({
    type: 'user',
    message: { role: 'user', content: '<command-name>/exit</command-name>' },
  })

  expect(parseHead(text)).toEqual({
    cwd: undefined,
    title: undefined,
    hasRealPrompt: false,
  })
})

test('parseTail ignores a cut last line', () => {
  const text = [
    JSON.stringify({
      type: 'user',
      timestamp: '2026-11-28T02:00:00.000Z',
      message: { role: 'user', content: '最后一个问题' },
    }),
    '{"type":"assistant","timestamp":"2026-11-28T03:00:00.000Z"',
  ].join('\n')

  expect(parseTail(text)).toEqual({
    lastActivity: Date.parse('2026-11-28T02:00:00.000Z'),
    lastUser: '最后一个问题',
  })
})

test('parseHistory keeps first/last non-command prompts per session', () => {
  const text = [
    JSON.stringify({ sessionId: 'a', display: '/model x' }),
    JSON.stringify({ sessionId: 'a', display: '第一问' }),
    JSON.stringify({ sessionId: 'a', display: '第二问' }),
  ].join('\n')

  expect(parseHistory(text).get('a')).toEqual({
    firstAny: '/model x',
    firstNonCommand: '第一问',
    lastNonCommand: '第二问',
  })
})
