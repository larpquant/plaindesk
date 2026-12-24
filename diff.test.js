import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffLines } from './public/diff.js'

function check(before, after, expected) {
  const rows = diffLines(before, after)
  assert.deepEqual(rows, expected)
  assert.equal(rows.filter(row => row[0] !== '+').map(row => row[3]).join(''), before)
  assert.equal(rows.filter(row => row[0] !== '-').map(row => row[3]).join(''), after)
}

test('preserves final newlines and CRLF with exact line numbers', () => {
  check('a\r\nb\r\nlast', 'a\r\nb\nlast\n', [
    [' ', 1, 1, 'a\r\n'], ['-', 2, '', 'b\r\n'], ['-', 3, '', 'last'],
    ['+', '', 2, 'b\n'], ['+', '', 3, 'last\n'],
  ])
})

test('new file', () => {
  check('', 'one\ntwo', [['+', '', 1, 'one\n'], ['+', '', 2, 'two']])
})

for (const [name, oldMiddle, newMiddle] of [
  ['insertion', [], ['inserted\n']],
  ['removal', ['removed\n'], []],
  ['replacement', ['old\n'], ['new\n']],
]) {
  test(`large ${name} preserves the common suffix`, () => {
    const prefix = Array.from({ length: 800 }, (_, i) => `prefix ${i}\n`)
    const suffix = Array.from({ length: 800 }, (_, i) => `suffix ${i}\n`)
    const before = [...prefix, ...oldMiddle, ...suffix].join('')
    const after = [...prefix, ...newMiddle, ...suffix].join('')
    const expected = prefix.map((line, i) => [' ', i + 1, i + 1, line])
    if (oldMiddle.length) expected.push(['-', 801, '', oldMiddle[0]])
    if (newMiddle.length) expected.push(['+', '', 801, newMiddle[0]])
    expected.push(...suffix.map((line, i) => [' ', 801 + oldMiddle.length + i, 801 + newMiddle.length + i, line]))
    check(before, after, expected)
  })
}
