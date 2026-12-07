import React from 'react'
import { Badge, Button, Modal, Table } from 'react-bootstrap'
import { getTypeName } from '@rawgraphs/rawgraphs-core'
import get from 'lodash/get'

function typeLabel(type) {
  if (type === undefined || type === null) {
    return '—'
  }
  const name = getTypeName(type)
  const format = get(type, 'format')
  return format ? `${name} (${format})` : name
}

const STATUS = {
  missing: { label: 'Missing', variant: 'danger' },
  'type-changed': { label: 'Type changed', variant: 'warning' },
  added: { label: 'New', variant: 'info' },
  unchanged: { label: 'Unchanged', variant: 'light' },
}

/*
 * Review dialog for a data replacement plan.
 *
 * Shows a field-by-field comparison between the current data and the
 * candidate data, plus the separately-computed issue families (parse
 * errors, missing columns, type changes, coercion errors, mapping
 * invalidation). Nothing is applied until the user confirms: cancelling
 * rolls back to the previously loaded data, chart and mapping untouched.
 */
function DataMismatchModal({
  replacePlan,
  mappingImpact,
  onCommit,
  onCancel,
}) {
  const {
    currentDataTypes = {},
    newDataTypes = {},
    issues = {},
  } = replacePlan
  const {
    parseErrors = [],
    missingColumns = [],
    addedColumns = [],
    typeChanges = [],
    coercionErrors = [],
  } = issues

  const typeChangedColumns = new Set(typeChanges.map((t) => t.column))
  const allColumns = Object.keys(currentDataTypes).concat(addedColumns)

  function columnStatus(column) {
    if (!(column in newDataTypes)) {
      return 'missing'
    }
    if (!(column in currentDataTypes)) {
      return 'added'
    }
    if (typeChangedColumns.has(column)) {
      return 'type-changed'
    }
    return 'unchanged'
  }

  return (
    <Modal
      className="raw-modal"
      show={true}
      onHide={onCancel}
      backdrop="static"
      keyboard={false}
      size="lg"
      aria-labelledby="contained-modal-title-vcenter"
      centered
    >
      <Modal.Header>
        <Modal.Title as="h5">Review data replacement</Modal.Title>
      </Modal.Header>

      <Modal.Body>
        <p>
          The new data differs from the data currently loaded. Review the
          changes below before replacing: your current data, chart and mapping
          are kept until you confirm, and cancelling restores them unchanged.
        </p>

        {parseErrors.length > 0 && (
          <div className="alert alert-danger">
            <span className="font-weight-bold">Parsing errors.</span>{' '}
            {parseErrors.length} row(s) could not be parsed
            {parseErrors[0] && typeof parseErrors[0].row === 'number' && (
              <> (first at row {parseErrors[0].row + 1})</>
            )}
            . You can load the new data and fix the errors afterwards, or
            cancel and keep the current data.
          </div>
        )}

        {missingColumns.length > 0 && (
          <div className="alert alert-danger">
            <span className="font-weight-bold">Missing columns.</span> The new
            data does not contain{' '}
            <span className="font-weight-bold">
              {missingColumns.join(', ')}
            </span>
            . Confirming will invalidate the mapping that relies on{' '}
            {missingColumns.length === 1 ? 'this column' : 'these columns'}.
          </div>
        )}

        {typeChanges.length > 0 && (
          <div className="alert alert-warning">
            <span className="font-weight-bold">Type changes.</span>{' '}
            {typeChanges.length} column(s) have a different data type in the
            new data (see the comparison below).
          </div>
        )}

        {coercionErrors.length > 0 && (
          <div className="alert alert-warning">
            <span className="font-weight-bold">Type mismatch.</span> The data
            types previously set can't be applied to the new data (
            {coercionErrors.length} row(s) affected). Confirming keeps the
            newly inferred types instead.
          </div>
        )}

        {mappingImpact && mappingImpact.length > 0 && (
          <div className="alert alert-warning">
            <span className="font-weight-bold">Mapping invalidation.</span>
            <ul className="mb-0 mt-1">
              {mappingImpact.map((impact) => (
                <li key={impact.dimensionId}>
                  Dimension{' '}
                  <span className="font-weight-bold">
                    {impact.dimensionName}
                  </span>
                  {impact.required && ' (required)'}
                  {impact.missing.length > 0 && (
                    <> loses mapped field(s): {impact.missing.join(', ')}</>
                  )}
                  {impact.invalidType.length > 0 && (
                    <>
                      {' '}
                      has field(s) with no longer valid type:{' '}
                      {impact.invalidType.join(', ')}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <h6 className="mt-3">Fields comparison</h6>
        <Table size="sm" bordered>
          <thead>
            <tr>
              <th>Column</th>
              <th>Current type</th>
              <th>New type</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {allColumns.map((column) => {
              const status = columnStatus(column)
              const statusDef = STATUS[status]
              return (
                <tr key={column}>
                  <td className="font-weight-bold">{column}</td>
                  <td>{typeLabel(currentDataTypes[column])}</td>
                  <td>{typeLabel(newDataTypes[column])}</td>
                  <td>
                    <Badge variant={statusDef.variant}>
                      {statusDef.label}
                    </Badge>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </Table>
      </Modal.Body>

      <Modal.Footer>
        <Button variant="warning" onClick={onCommit}>
          Replace data
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel and keep current data
        </Button>
      </Modal.Footer>
    </Modal>
  )
}

export default DataMismatchModal
