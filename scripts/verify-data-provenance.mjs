import assert from 'node:assert/strict'

import { normalizeDelimitedText } from '../src/hooks/useDataLoaderUtils/csvText.js'
import {
  countEmptyCells,
  getErrorColumn,
  summarizeCellErrors,
} from '../src/hooks/useDataLoaderUtils/dataModel.js'

const indentedMultilineCsv = [
  'name,note,score',
  'Alpha,"first line',
  '  two leading spaces',
  '\tthree a tab",12',
  'Beta,"  quoted indent",',
  'Gamma,plain,25',
  '',
].join('\n')

const normalized = normalizeDelimitedText(indentedMultilineCsv)
assert.ok(
  normalized.includes('first line\n  two leading spaces\n\tthree a tab'),
  'quoted multi-line indentation must be preserved'
)
assert.ok(
  normalized.includes('Beta,"  quoted indent",'),
  'indentation at the start of a quoted continuation field must be preserved'
)
assert.ok(
  !normalized.endsWith('\n'),
  'a trailing blank physical line outside quotes should be removed'
)

const rows = [
  { name: 'Alpha', score: '12', note: 'line\n  indent' },
  { name: 'Beta', score: '', note: '' },
  { name: 'Gamma', score: 'bad', note: 'kept' },
]
assert.equal(
  countEmptyCells(rows, ['name', 'score', 'note']),
  2,
  'exact empty strings are legitimate empty cells'
)

const errors = [
  { row: 2, error: { score: 'Invalid number' } },
  { row: 2, error: { note: 'Invalid date' } },
]
assert.equal(getErrorColumn(errors[0]), 'score')
const summary = summarizeCellErrors(errors)
assert.deepEqual(summary, {
  count: 2,
  rowCount: 1,
  columnCount: 2,
  rows: [2],
  columns: ['score', 'note'],
})

console.log('data provenance regression checks passed')
