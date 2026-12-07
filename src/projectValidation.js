import { get, isPlainObject } from 'lodash'
import { deserializeProject } from '@rawgraphs/rawgraphs-core'

/*
 * Strict project-file validation.
 *
 * The stock deserializer converts the `rawData` matrix back into row objects
 * positionally, so a row whose cell count does not match the declared
 * `dataTypes` columns would be silently truncated (extra cells dropped) or
 * padded (missing cells becoming `undefined`). We reject such projects up
 * front with an explicit error instead, so no data is ever lost or invented
 * without the user knowing.
 */
export function validateProjectDataShape(project) {
  if (!isPlainObject(project)) {
    throw new Error('Selected project is not valid')
  }
  const dataTypes = get(project, 'dataTypes')
  const rawData = get(project, 'rawData')
  if (dataTypes === undefined || rawData === undefined) {
    // Not a tabular payload we can check: leave it to the deserializer,
    // which already validates required fields.
    return
  }
  if (!isPlainObject(dataTypes)) {
    throw new Error('Invalid project: "dataTypes" is not a column map')
  }
  if (!Array.isArray(rawData)) {
    throw new Error('Invalid project: "rawData" is not a data matrix')
  }
  const declaredColumns = Object.keys(dataTypes)
  rawData.forEach((row, index) => {
    const rowLength = Array.isArray(row) ? row.length : null
    if (rowLength !== declaredColumns.length) {
      const found =
        rowLength === null ? 'a non-tabular value' : `${rowLength} cell(s)`
      throw new Error(
        `Invalid project: row ${index + 1} contains ${found}, but the ` +
          `project declares ${declaredColumns.length} column(s) ` +
          `(${declaredColumns.join(', ')}). The project was not loaded ` +
          `because loading it would truncate or pad your data.`
      )
    }
  })
}

/*
 * Drop-in replacement for rawgraphs-core `deserializeProject` that validates
 * the data shape before deserializing. Throws a descriptive Error on
 * malformed projects; callers are expected to surface `error.message` and
 * leave the current session editable.
 */
export function deserializeProjectChecked(projectString, charts) {
  let parsed
  try {
    parsed = JSON.parse(projectString)
  } catch (e) {
    throw new Error('Selected project is not valid JSON')
  }
  validateProjectDataShape(parsed)
  return deserializeProject(projectString, charts)
}
