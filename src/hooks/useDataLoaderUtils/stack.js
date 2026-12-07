import { flatMap, omit, map } from 'lodash'

export const STACK_COLUMN_FIELD = 'column'
export const STACK_VALUE_FIELD = 'value'

/*
 * The fields we add while stacking a wide table are synthetic. Their names
 * must not clash with any source column: if they do, a source column used as
 * the stacking identifier (for example one literally named "column" or
 * "value") is overwritten while the row is built. The same clash would also
 * make a mapping created for the wide dataset look valid for the stacked
 * dataset (or vice versa), even though the columns now mean different things.
 */
function uniqueFieldName(base, usedNames) {
  let candidate = base
  let suffix = 2
  while (usedNames.has(candidate)) {
    candidate = `${base}_${suffix}`
    suffix += 1
  }
  usedNames.add(candidate)
  return candidate
}

export function getStackedFieldNames(data, column) {
  const usedNames = new Set()
  for (const record of data || []) {
    for (const key of Object.keys(record)) {
      usedNames.add(key)
    }
  }
  if (column !== undefined && column !== null) {
    usedNames.add(column)
  }

  return {
    columnField: uniqueFieldName(STACK_COLUMN_FIELD, usedNames),
    valueField: uniqueFieldName(STACK_VALUE_FIELD, usedNames),
  }
}

export function stackData(data, column) {
  const { columnField, valueField } = getStackedFieldNames(data, column)
  return flatMap(data, (record) => {
    const key = record[column]
    const others = omit(record, column)
    return map(others, (value, prop) => {
      return {
        [column]: key,
        [columnField]: prop,
        [valueField]: value,
      }
    })
  })
}
