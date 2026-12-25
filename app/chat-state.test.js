import test from 'node:test'
import assert from 'node:assert/strict'
import { chatState, plainWords, resultRevision } from './public/chat.js'

test('a new save to the same file refreshes the preview, streaming does not', () => {
  const chat = { messages: [{ work: { status: 'done', id: 'one' } }] }
  const original = resultRevision(chat)
  chat.messages.push({ content: 'Working', changes: { id: 'two', status: 'pending' } })
  assert.equal(resultRevision(chat), original)
  chat.messages[1].changes.status = 'applied'
  assert.notEqual(resultRevision(chat), original)
  chat.messages[1].changes.status = 'undone'
  assert.equal(resultRevision(chat), original)
})

test('both sides contribute and approvals take priority', () => {
  const first = { pair: 'pair', status: 'running', next: {} }
  const second = { pair: 'pair', messages: [{ changes: { status: 'pending' } }, { asks: [{ status: 'waiting' }] }] }
  const sides = [first, second]
  assert.equal(chatState(sides), 'Waiting for you')
  second.messages.pop()
  assert.equal(chatState(sides), 'Review edits')
  second.messages.pop()
  assert.equal(chatState(sides), 'Follow-up queued')
  first.status = 'ready'
  assert.equal(chatState(sides), 'Follow-up paused')
  first.status = 'running'
  delete first.next
  assert.equal(chatState(sides), 'Replying…')
  first.status = 'done'
  second.status = 'failed'
  assert.equal(chatState(sides), 'No answer')
  second.status = 'done'
  assert.equal(chatState(sides), 'Side by side')
  assert.equal(chatState([{}]), '')
  assert.equal(chatState([{ status: 'ready', messages: [{ stopped: true }] }]), 'Stopped')
})

test('the short text on Home keeps prices, sums and minus signs', () => {
  assert.equal(plainWords('It costs $5 now and $10 later.'), 'It costs $5 now and $10 later.')
  assert.equal(plainWords('-5 degrees, 3 * 4 = 12'), '-5 degrees, 3 * 4 = 12')
  assert.equal(plainWords('# Title\n\n- **Bold** and *soft* `code`\n1. see [the docs](https://a.b/c)'), 'Title Bold and soft code see the docs')
  assert.equal(plainWords('Inline $E = mc^2$ here\n\n$$x$$\n\n```js\nlet a\n```\nEnd'), 'Inline E = mc^2 here End')
  assert.equal(plainWords('| Item | Cost |\n| --- | ---: |\n| Tea | 3 |'), 'Item Cost Tea 3')
  assert.equal(plainWords('snake_case and a|b'), 'snake_case and a|b')
  assert.equal(plainWords(undefined), '')
})
