import test from 'node:test'
import assert from 'node:assert/strict'
import { chatState, resultRevision } from './public/chat.js'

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
