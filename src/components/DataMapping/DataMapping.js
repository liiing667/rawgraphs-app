import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useState,
} from 'react'
import { Row, Col } from 'react-bootstrap'
import map from 'lodash/map'
import { HTML5Backend } from 'react-dnd-html5-backend'
import { DndProvider } from 'react-dnd'
import ColumnCard from './ColumnCard'
import ChartDimensionCard from './ChartDimensionCard'
import uniqueId from 'lodash/uniqueId'
import { handleReplaceLocalMapping } from './mappingUtils'

export { handleReplaceLocalMapping }

function DataMapping({ dataTypes, dimensions, mapping, setMapping }, ref) {
  const [localMappding, setLocalMapping] = useState(mapping)
  const [draggingId, setDraggingId] = useState(null)

  /*
   * The local copy only exists to preview a drag before it is committed.
   * Whenever the authoritative mapping changes (chart switch, project load,
   * column set change after stacking/unstacking), it must be discarded so an
   * old mapping can never be rendered against a new set of columns.
   */
  useEffect(() => {
    setLocalMapping(mapping)
    setDraggingId(null)
  }, [mapping, dataTypes, dimensions])

  const updateMapping = useCallback(
    (dimension, mappingConf, isLocal) => {
      // Local
      setLocalMapping((prev) => ({
        ...prev,
        [dimension]: mappingConf,
      }))
      if (!isLocal) {
        // Global mapping
        setMapping((prev) => ({
          ...prev,
          [dimension]: mappingConf,
        }))
      }
    },
    [setMapping]
  )
  const replaceDimension = useCallback(
    (
      fromDimension,
      toDimension,
      fromIndex,
      toIndex,
      multiple = false,
      fromItemId
    ) => {
      const nextId = uniqueId()
      if (multiple) {
        setDraggingId(nextId)
      }
      setLocalMapping((prev) => {
        return handleReplaceLocalMapping(
          nextId,
          prev,
          fromDimension,
          toDimension,
          fromIndex,
          toIndex,
          dimensions,
          dataTypes,
          multiple,
          fromItemId
        )
      })
      if (!multiple) {
        setMapping((prev) => {
          return handleReplaceLocalMapping(
            nextId,
            prev,
            fromDimension,
            toDimension,
            fromIndex,
            toIndex,
            dimensions,
            dataTypes,
            false,
            fromItemId
          )
        })
      }
    },
    [dataTypes, dimensions, setMapping]
  )

  const rollbackLocalMapping = useCallback(() => {
    setLocalMapping(mapping)
    setDraggingId(null)
  }, [mapping])

  const commitLocalMapping = () => {
    // Read the true latest localMappding via the setState updater callback,
    // rather than a ref synced by a separate effect: under React 18's
    // automatic batching, that ref could still hold the previous mapping
    // when this runs, committing a stale snapshot to the real mapping.
    setLocalMapping((currentLocalMapping) => {
      setMapping(currentLocalMapping)
      return currentLocalMapping
    })
    setDraggingId(null)
  }

  useImperativeHandle(ref, () => ({
    clearLocalMapping: () => {
      setLocalMapping({})
      setDraggingId(null)
    },
  }))

  return (
    <DndProvider backend={HTML5Backend}>
      <Row className="flex-nowrap">
        <Col xs={3}>
          <h5 className="text-uppercase">Dimensions</h5>
          {map(dataTypes, (dataType, columnName) => {
            return (
              <ColumnCard
                key={columnName}
                dimensionName={columnName}
                dimensionType={dataType}
                commitLocalMapping={commitLocalMapping}
                rollbackLocalMapping={rollbackLocalMapping}
              />
            )
          })}
        </Col>
        <Col style={{ minWidth: 0 }}>
          <h5 className="text-uppercase">Chart Variables</h5>
          <Row
            className="sticky-top"
            style={{ top: 'calc(var(--header-height) + 16px)' }}
          >
            {dimensions.map((d) => {
              return (
                <ChartDimensionCard
                  key={d.id}
                  dimension={d}
                  dataTypes={dataTypes}
                  mapping={localMappding[d.id] || {}}
                  setMapping={(mappingConf, isLocal = false) =>
                    updateMapping(d.id, mappingConf, isLocal)
                  }
                  commitLocalMapping={commitLocalMapping}
                  rollbackLocalMapping={rollbackLocalMapping}
                  draggingId={draggingId}
                  setDraggingId={setDraggingId}
                  replaceDimension={replaceDimension}
                  localMappding={localMappding}
                />
              )
            })}
          </Row>
        </Col>
      </Row>
    </DndProvider>
  )
}

export default React.memo(React.forwardRef(DataMapping))
