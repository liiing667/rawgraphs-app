import React, {
  useMemo,
  useRef,
  useState,
  useCallback,
  useLayoutEffect,
  useEffect,
} from 'react'
import ReactDataGrid from 'react-data-grid'
import { Overlay, OverlayTrigger } from 'react-bootstrap'
import classNames from 'classnames'
import { getTypeName, dateFormats } from '@rawgraphs/rawgraphs-core'
import S from './DataGrid.module.scss'
import { get, isEqual } from 'lodash'
import {
  dataTypeIcons,
  DateIcon,
  StringIcon,
  NumberIcon,
} from '../../constants'
import { BsFillCaretRightFill } from 'react-icons/bs'

const DATE_FORMATS = Object.keys(dateFormats)

function getDateSortTime(value) {
  if (value === null || value === undefined) {
    return 0
  }
  if (value instanceof Date) {
    return value.getTime()
  }
  const valueOf = typeof value.valueOf === 'function' ? value.valueOf() : value
  const time = Number(valueOf)
  return Number.isFinite(time) ? time : 0
}

const DateFormatSelector = React.forwardRef(
  ({ currentFormat, onChange, className, ...props }, ref) => {
    return (
      <div
        className={classNames(className, S['date-format-selector'])}
        ref={ref}
        {...props}
      >
        {DATE_FORMATS.map((dateFmt) => (
          <div
            key={dateFmt}
            className={classNames(S['date-format-selector-entry'], {
              [S.selected]: get(currentFormat, 'dateFormat', '') === dateFmt,
            })}
            onClick={(e) => {
              e.stopPropagation()
              e.preventDefault()
              onChange &&
                onChange({
                  type: 'date',
                  dateFormat: dateFmt,
                })
            }}
          >
            {dateFmt}
          </div>
        ))}
      </div>
    )
  }
)

function DataTypeSelector({
  currentType: typeDescriptor,
  onTypeChange,
  currentTypeComplete,
}) {
  const dataTypeIconDomRef = useRef(null)
  const [showPicker, setShowPicker] = useState(false)
  const currentType = get(typeDescriptor, 'type', typeDescriptor)

  const handleTypeChange = useCallback(
    (e) => {
      e.stopPropagation()
      e.preventDefault()
      const newType = e.target.dataset.datatype
      if (
        typeof onTypeChange === 'function' &&
        !isEqual(newType, typeDescriptor)
      ) {
        onTypeChange(newType)
      }
      setShowPicker(false)
    },
    [typeDescriptor, onTypeChange]
  )

  const handleTypeChangeDate = useCallback(
    (newType) => {
      if (
        typeof onTypeChange === 'function' &&
        !isEqual(newType, typeDescriptor)
      ) {
        onTypeChange(newType)
      }
      setShowPicker(false)
    },
    [typeDescriptor, onTypeChange]
  )

  const handleTargetClick = useCallback(
    (e) => {
      e.stopPropagation()
      e.preventDefault()
      setShowPicker(!showPicker)
    },
    [showPicker]
  )

  const Icon = dataTypeIcons[currentType]

  return (
    <>
      <span
        role="button"
        className={S['data-type-selector-trigger']}
        ref={dataTypeIconDomRef}
        onClick={handleTargetClick}
      >
        <Icon />
      </span>
      <Overlay
        target={dataTypeIconDomRef.current}
        show={showPicker}
        placement="bottom-start"
        rootClose={true}
        rootCloseEvent="click"
        onHide={() => {
          setShowPicker(false)
        }}
        container={document.body}
      >
        {({
          placement,
          scheduleUpdate,
          arrowProps,
          outOfBoundaries,
          show: _show,
          ...props
        }) => (
          <div
            id="data-type-selector"
            className={S['data-type-selector']}
            onClick={(e) => e.stopPropagation()}
            {...props}
          >
            <div
              data-datatype="number"
              onClick={handleTypeChange}
              className={classNames(S['data-type-selector-item'], {
                [S.selected]: currentType === 'number',
              })}
            >
              <NumberIcon /> Number
            </div>
            <OverlayTrigger
              placement="right-start"
              overlay={
                <DateFormatSelector
                  currentType={typeDescriptor}
                  onChange={handleTypeChangeDate}
                />
              }
              trigger="click"
            >
              {({ ref, ...triggerHandler }) => (
                <div
                  ref={ref}
                  data-datatype="date"
                  {...triggerHandler}
                  className={classNames(
                    S['data-type-selector-item'],
                    S['parent-type-selector'],
                    { [S.selected]: currentType === 'date' }
                  )}
                >
                  <div>
                    <DateIcon />
                    {'Date'}
                    {currentType === 'date' && (
                      <span className={S['date-format-preview']}>
                        {' (' + currentTypeComplete.dateFormat + ')  '}
                      </span>
                    )}
                  </div>
                  <BsFillCaretRightFill
                    style={{ marginRight: 0, fill: 'var(--gray-700)' }}
                  />
                </div>
              )}
            </OverlayTrigger>
            <div
              data-datatype="string"
              onClick={handleTypeChange}
              className={classNames(S['data-type-selector-item'], {
                [S.selected]: currentType === 'string',
              })}
            >
              <StringIcon /> String
            </div>
          </div>
        )}
      </Overlay>
    </>
  )
}

function HeaderRenderer({ ...props }) {
  const { column } = props
  const { key, sortColumn, sortDirection } = column
  return (
    <div
      className={classNames(
        { [S['raw-col-header']]: true },
        {
          [S['unsorted']]:
            key !== sortColumn ||
            (key === sortColumn && sortDirection === 'NONE'),
        },
        { [S['acs']]: key === sortColumn && sortDirection === 'ASC' },
        { [S['desc']]: key === sortColumn && sortDirection === 'DESC' }
      )}
    >
      <DataTypeSelector
        currentType={column._raw_datatype}
        onTypeChange={column._raw_coerceType}
        currentTypeComplete={column._raw_datatype}
      />
      <span
        className={classNames(S['column-name'], 'text-truncate', 'd-block')}
        title={column.name}
      >
        {column.name}
      </span>
    </div>
  )
}

export default function DataGrid({
  userDataset,
  dataset,
  errors,
  dataTypes,
  coerceTypes,
  onDataUpdate,
  locateRequest,
  onLocateError,
}) {
  const [[sortColumn, sortDirection], setSort] = useState(['id', 'NONE'])

  // Multiple cells in one row can fail. Merge their column error maps instead
  // of letting lodash keyBy keep only the last entry for that row.
  const errorsByRow = useMemo(() => {
    const map = {}
    ;(errors || []).forEach((errorEntry) => {
      if (!Number.isInteger(errorEntry?.row)) {
        return
      }
      map[errorEntry.row] = {
        ...(map[errorEntry.row] || {}),
        ...(errorEntry.error || {}),
      }
    })
    return map
  }, [errors])

  const containerEl = useRef()

  const focusErrorCell = useCallback(
    (rowIndex, columnKey) => {
      const root = containerEl.current
      if (!root) {
        return () => {}
      }
      const columnIndex = Object.keys(dataTypes || {}).indexOf(columnKey)
      let attempts = 0
      const findScrollContainer = () => {
        const candidates = [
          root.querySelector('.rdg-viewport'),
          root.querySelector('.rdg'),
          ...Array.from(root.querySelectorAll('*')),
        ]
        return candidates.find((element) => {
          if (!element || element === root) return false
          const style = window.getComputedStyle(element)
          return (
            element.scrollHeight > element.clientHeight + 4 &&
            /(auto|scroll)/.test(style.overflowY)
          )
        })
      }
      const scrollContainer = findScrollContainer()
      if (scrollContainer) {
        scrollContainer.scrollTop = Math.max(0, rowIndex * 96 - 220)
      }
      const timer = window.setInterval(() => {
        attempts += 1
        const rowElement =
          root.querySelector(
            `[data-row-index="${rowIndex}"], [aria-rowindex="${rowIndex + 1}"]`
          ) || root.querySelectorAll('.rdg-row')[rowIndex]
        const rowCells = Array.from(
          rowElement?.querySelectorAll('.rdg-cell') || []
        )
        let cellElement = rowCells.find(
          (cell) =>
            cell.getAttribute('data-column-key') === columnKey ||
            cell.getAttribute('data-key') === columnKey
        )
        if (!cellElement && columnIndex >= 0) {
          // The first column is the frozen row-number column.
          cellElement = rowCells[columnIndex + 1]
        }
        if (cellElement) {
          window.clearInterval(timer)
          cellElement.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
            inline: 'center',
          })
          cellElement.classList.add('rawgraphs-error-focus')
          window.setTimeout(() => {
            cellElement.classList.remove('rawgraphs-error-focus')
          }, 2400)
          // RDG enters edit mode on double click. Dispatch it after the
          // virtualized cell has been scrolled into the rendered viewport.
          cellElement.dispatchEvent(
            new MouseEvent('dblclick', {
              bubbles: true,
              cancelable: true,
              view: window,
            })
          )
          window.setTimeout(() => {
            const editor = cellElement.querySelector('input,textarea')
            if (editor) {
              editor.focus()
              if (typeof editor.select === 'function') {
                editor.select()
              }
            }
          }, 90)
        } else if (attempts > 24) {
          window.clearInterval(timer)
        }
      }, 50)
      return () => window.clearInterval(timer)
    },
    [dataTypes]
  )

  useEffect(() => {
    if (!locateRequest) {
      return undefined
    }
    // Original row indices are stable when sorting is disabled. The error
    // summary uses the parser's zero-based row index.
    setSort(['_id', 'NONE'])
    return focusErrorCell(locateRequest.row, locateRequest.column)
  }, [locateRequest, focusErrorCell])

  // Measured after layout settles (and re-measured on resize), rather than
  // read from the ref during render: a mid-render read can race the
  // sibling flex column and lock in the full pre-layout width, which then
  // never gets a chance to correct itself.
  const [containerWidth, setContainerWidth] = useState(0)
  useLayoutEffect(() => {
    const el = containerEl.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      setContainerWidth(entries[0].contentRect.width)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Make id column just as large as needed
  // Adjust constants to fit cell padding and font size
  // (Math.floor(Math.log10(data.dataset.length)) + 1) is the number
  //   of digits of the highest id
  const idColumnWidth =
    24 + 8 * (Math.floor(Math.log10(userDataset.length)) + 1)

  const equalDinstribution =
    (containerWidth - idColumnWidth - 1) / Object.keys(dataTypes).length
  const columnWidth = equalDinstribution
    ? Math.max(equalDinstribution, 170)
    : 170

  const columns = useMemo(() => {
    if (!userDataset || !dataTypes) {
      return []
    }
    return [
      {
        key: '_id',
        name: '',
        headerRenderer: () => null,
        frozen: true,
        width: idColumnWidth,
        sortable: true,
      },
      ...Object.keys(dataTypes).map((k, i) => ({
        key: k,
        name: k,
        sortColumn: sortColumn,
        sortDirection: sortDirection,
        headerRenderer: HeaderRenderer,
        editable: true,
        formatter: ({ row }) => {
          const cellError = row?._errors?.[k]
          const cellText =
            row[k] === null || row[k] === undefined ? '' : String(row[k])
          const errorText =
            typeof cellError === 'string'
              ? cellError
              : cellError && typeof cellError === 'object'
              ? JSON.stringify(cellError)
              : 'This value cannot be interpreted with the selected type.'
          return (
            <div
              className={classNames(S['cell-text'], {
                [S['has-error']]: Boolean(cellError),
              })}
              data-testid={`data-cell-${row._id}-${k}`}
              data-error={cellError ? 'true' : undefined}
              title={cellError ? `${k}: ${errorText} (click to fix)` : cellText}
              onClick={
                cellError
                  ? (event) => {
                      event.stopPropagation()
                      onLocateError && onLocateError(row._id - 1, k)
                    }
                  : undefined
              }
            >
              <span className={S['cell-text-value']}>{cellText}</span>
              {cellError ? (
                <span className={S['error-badge']} aria-hidden="true">
                  !
                </span>
              ) : null}
            </div>
          )
        },
        _raw_datatype: dataTypes[k],
        _raw_coerceType: (nextType) =>
          coerceTypes({ ...dataTypes, [k]: nextType }),
        sortable: true,
        resizable: true,
        width: columnWidth,
      })),
    ]
  }, [
    coerceTypes,
    dataTypes,
    userDataset,
    idColumnWidth,
    columnWidth,
    sortColumn,
    sortDirection,
    onLocateError,
  ])

  const sortedDataset = useMemo(() => {
    let datasetWithIds = userDataset.map((item, i) => ({
      // Using .map ensures that we are not mutating a property
      ...item,
      _id: i + 1, // Give items some id to populate left-most column
      _stage3: dataset[i], // The dataset parsed by raw lib basing on data types is needed for sorting!
      _errors: errorsByRow[i], // Inject per-column errors to format cells
    }))
    if (sortDirection === 'NONE') return datasetWithIds

    const sortColumnType = getTypeName(dataTypes[sortColumn])

    if (sortColumnType === 'number') {
      datasetWithIds = datasetWithIds.sort(
        (a, b) => a._stage3[sortColumn] - b._stage3[sortColumn]
      )
    } else if (sortColumnType === 'date') {
      datasetWithIds = datasetWithIds.sort(
        (a, b) =>
          getDateSortTime(a._stage3[sortColumn]) -
          getDateSortTime(b._stage3[sortColumn])
      )
    } else {
      datasetWithIds = datasetWithIds.sort((a, b) =>
        a._stage3[sortColumn]
          ?.toString()
          .localeCompare(b._stage3[sortColumn].toString())
      )
    }

    return sortDirection === 'DESC' ? datasetWithIds.reverse() : datasetWithIds
  }, [userDataset, sortDirection, dataTypes, sortColumn, dataset, errorsByRow])

  const handleSort = useCallback((columnKey, direction) => {
    setSort([columnKey, direction])
  }, [])

  return (
    <div ref={containerEl}>
      <ReactDataGrid
        minColumnWidth={idColumnWidth}
        columns={columns}
        rows={sortedDataset}
        rowHeight={96}
        sortColumn={sortColumn}
        sortDirection={sortDirection}
        onSort={handleSort}
        height={432}
        onColumnResize={() => {}}
        onRowsUpdate={(update) => {
          if (update.action === 'CELL_UPDATE') {
            // RDG reports the visual row index. With sorting active that can
            // differ from the original dataset index; the injected `_id` is
            // the stable 1-based original row number.
            const originalIndex = Number.isInteger(update.updated?._id)
              ? update.updated._id - 1
              : update.fromRow
            const newDataset = userDataset.map((item, index) =>
              index === originalIndex
                ? {
                    ...item,
                    [update.cellKey]: update.updated[update.cellKey],
                  }
                : item
            )
            onDataUpdate && onDataUpdate(newDataset)
          }
        }}
      />
    </div>
  )
}
