/**
 * Small, framework-free helpers for the three-stage data model:
 *
 *   raw input text -> parsed/editable cell text (userData)
 *                 -> typed chart dataset (data.dataset/dataTypes)
 *
 * Empty cells are legitimate nulls. They must never be rendered or reported
 * as coercion errors; only entries returned by raw-core's `errors` array are
 * invalid values.
 */

export function isEmptyCellValue(value) {
  return value === null || value === undefined || value === ''
}

export function countEmptyCells(rows, columns) {
  if (!Array.isArray(rows) || !Array.isArray(columns)) {
    return 0
  }
  return rows.reduce((count, row) => {
    if (!row || typeof row !== 'object') {
      return count
    }
    return (
      count +
      columns.reduce(
        (cellCount, column) =>
          cellCount + (isEmptyCellValue(row[column]) ? 1 : 0),
        0
      )
    )
  }, 0)
}

export function getErrorColumn(errorEntry) {
  const errorMap = errorEntry?.error
  if (!errorMap || typeof errorMap !== 'object') {
    return null
  }
  const column = Object.keys(errorMap)[0]
  return column || null
}

export function getErrorMessage(
  errorEntry,
  column = getErrorColumn(errorEntry)
) {
  const message = errorEntry?.error?.[column]
  if (message === undefined || message === null || message === '') {
    return 'This value cannot be interpreted with the selected column type.'
  }
  if (typeof message === 'string') {
    return message
  }
  try {
    return JSON.stringify(message)
  } catch (e) {
    return String(message)
  }
}

export function summarizeCellErrors(errors) {
  const list = Array.isArray(errors) ? errors : []
  const rows = new Set()
  const columns = new Set()
  list.forEach((entry) => {
    if (Number.isInteger(entry?.row)) {
      rows.add(entry.row)
    }
    const column = getErrorColumn(entry)
    if (column) {
      columns.add(column)
    }
  })
  return {
    count: list.length,
    rowCount: rows.size,
    columnCount: columns.size,
    rows: Array.from(rows).sort((a, b) => a - b),
    columns: Array.from(columns),
  }
}

export function hasBlockingParseErrors(result) {
  return Boolean(
    result && Array.isArray(result.errors) && result.errors.length > 0
  )
}
