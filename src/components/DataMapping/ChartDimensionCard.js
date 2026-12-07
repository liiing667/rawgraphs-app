import React, { useCallback } from 'react'
import DataTypeIcon from './DataTypeIcon'
import RequiredIcon from './RequiredIcon'
import { Col } from 'react-bootstrap'
import { useDrop } from 'react-dnd'
import get from 'lodash/get'
import uniqueId from 'lodash/uniqueId'
import classnames from 'classnames'
import arrayMove from 'array-move'
import arrayInsert from 'array-insert'

import { dataTypeIcons } from '../../constants'
import { getTypeName, getAggregatorNames } from '@rawgraphs/rawgraphs-core'
import ChartDimensionItem from './ChartDimensionItem'
import {
  getDefaultAggregation,
  getDimensionAggregations,
  getMappingValidity,
  removeMappingIndex,
  withoutAggregationConfig,
} from './mappingUtils'

import styles from './DataMapping.module.scss'

const aggregators = getAggregatorNames()
const emptyList = []

const ChartDimensionCard = ({
  dimension,
  dataTypes,
  mapping,
  setMapping,
  commitLocalMapping,
  rollbackLocalMapping,
  draggingId,
  setDraggingId,
  replaceDimension,
  localMappding,
}) => {
  const [{ isOver }, drop] = useDrop({
    accept: ['column', 'card'],
    collect: (monitor) => ({
      isOver: monitor.isOver(),
    }),
    drop: (item, monitor) => {
      if (monitor.getItemType() === 'column') {
        let nextMapping = {
          ...mapping,
          ids: (mapping.ids || []).concat(uniqueId()),
          value: [...(mapping.value || []), item.id],
        }

        if (dimension.aggregation) {
          nextMapping.config = {
            ...(mapping.config || {}),
            aggregation: [
              ...getDimensionAggregations(mapping, dimension, dataTypes),
              getDefaultAggregation(dimension, dataTypes, item.id),
            ],
          }
        } else {
          nextMapping = withoutAggregationConfig(nextMapping)
        }

        setMapping({
          ...nextMapping,
          ...getMappingValidity(nextMapping, dimension, dataTypes),
        })
      } else if (item.dimensionId !== dimension.id) {
        replaceDimension(
          item.dimensionId,
          dimension.id,
          item.index,
          mapping.value ? mapping.value.length : 0,
          true,
          item.renderId
        )
      }
    },
  })

  const setAggregation = useCallback(
    (newAggregations) => {
      setMapping({
        ...mapping,
        config: {
          ...(mapping.config || {}),
          aggregation: [...newAggregations],
        },
      })
    },
    [mapping, setMapping]
  )

  const idsMappedHere = get(mapping, 'ids', emptyList)
  const columnsMappedHere = get(mapping, 'value', emptyList)
  const aggregationsMappedHere = dimension.aggregation
    ? getDimensionAggregations(mapping, dimension, dataTypes)
    : emptyList

  const onChangeAggregation = useCallback(
    (i, aggregatorName) => {
      const newAggregations = [...aggregationsMappedHere]
      newAggregations[i] = aggregatorName
      setAggregation(newAggregations)
    },
    [aggregationsMappedHere, setAggregation]
  )

  const onDeleteItem = useCallback(
    (i) => {
      setMapping(removeMappingIndex(mapping, i, dimension, dataTypes))
    },
    [dataTypes, dimension, mapping, setMapping]
  )

  const onChangeDimension = useCallback(
    (i, newCol) => {
      let nextMapping = {
        ...mapping,
        value: (mapping.value || []).map((col, j) => (j === i ? newCol : col)),
      }

      if (dimension.aggregation) {
        // Keep the aggregation the user configured for this slot. When a
        // card is dragged onto an existing slot we are replacing the value,
        // not resetting its aggregation semantics.
        nextMapping.config = {
          ...(mapping.config || {}),
          aggregation: getDimensionAggregations(mapping, dimension, dataTypes),
        }
      } else {
        nextMapping = withoutAggregationConfig(nextMapping)
      }

      setMapping({
        ...nextMapping,
        ...getMappingValidity(nextMapping, dimension, dataTypes),
      })
    },
    [dataTypes, dimension, mapping, setMapping]
  )

  const onMove = useCallback(
    (dragIndex, hoverIndex) => {
      let nextMapping = {
        ...mapping,
        ids: arrayMove(mapping.ids || [], dragIndex, hoverIndex),
        value: arrayMove(mapping.value || [], dragIndex, hoverIndex),
      }

      if (dimension.aggregation) {
        nextMapping.config = {
          ...(mapping.config || {}),
          aggregation: arrayMove(
            getDimensionAggregations(mapping, dimension, dataTypes),
            dragIndex,
            hoverIndex
          ),
        }
      }

      setMapping(nextMapping, true)
    },
    [dataTypes, dimension, mapping, setMapping]
  )

  const onInsertColumn = useCallback(
    (index, item) => {
      const nextId = uniqueId()
      setDraggingId(nextId)

      let nextMapping = {
        ...mapping,
        ids: arrayInsert(mapping.ids ?? [], index, nextId),
        value: arrayInsert(mapping.value ?? [], index, item.id),
      }

      if (dimension.aggregation) {
        nextMapping.config = {
          ...(mapping.config || {}),
          aggregation: arrayInsert(
            getDimensionAggregations(mapping, dimension, dataTypes),
            index,
            getDefaultAggregation(dimension, dataTypes, item.id)
          ),
        }
      } else {
        nextMapping = withoutAggregationConfig(nextMapping)
      }

      setMapping(
        {
          ...nextMapping,
          ...getMappingValidity(nextMapping, dimension, dataTypes),
        },
        true
      )
    },
    [dataTypes, dimension, mapping, setDraggingId, setMapping]
  )

  return (
    <Col xs={6} lg={4} xl={4}>
      <div className={styles['chart-dimension'] + ' user-select-none'}>
        {/* This is the card header */}
        <div
          className={`d-flex flex-row justify-content-between align-items-center ${styles['chart-dimension-header']}`}
        >
          <span className="text-left">
            {dimension.validTypes.map((t) => {
              return <DataTypeIcon key={t} type={t} />
            })}
          </span>
          <span className="text-capitalize text-center">{dimension.name}</span>
          <span
            className={styles['dimension-required'] + ' text-right'}
            style={{ opacity: dimension.required ? 1 : 0 }}
          >
            {dimension.required && <RequiredIcon />}
          </span>
        </div>

        {/* These are the columns that have been dropped on the current dimension */}
        {idsMappedHere.map((renderId, i) => {
          const columnId = columnsMappedHere[i]
          const columnDataType = getTypeName(dataTypes[columnId])
          const relatedAggregation = dimension.aggregation
            ? aggregationsMappedHere[i] ??
              getDefaultAggregation(dimension, dataTypes, columnId)
            : undefined
          const isValid =
            dimension.validTypes?.length === 0 ||
            dimension.validTypes?.includes(columnDataType)

          const DataTypeIcon = dataTypeIcons[columnDataType]

          return (
            <ChartDimensionItem
              id={renderId}
              key={renderId}
              index={i}
              onMove={onMove}
              onChangeDimension={onChangeDimension}
              onChangeAggregation={onChangeAggregation}
              onDeleteItem={onDeleteItem}
              isValid={isValid}
              DataTypeIcon={DataTypeIcon}
              columnId={columnId}
              dimension={dimension}
              aggregators={aggregators}
              relatedAggregation={relatedAggregation}
              commitLocalMapping={commitLocalMapping}
              rollbackLocalMapping={rollbackLocalMapping}
              onInsertColumn={onInsertColumn}
              draggingColumn={draggingId === renderId}
              replaceDimension={replaceDimension}
              localMappding={localMappding}
            />
          )
        })}

        {/* This is the dropzone */}
        {(dimension.multiple || columnsMappedHere.length === 0) && (
          <div
            className={classnames('dropzone', styles['dropzone'], {
              [styles['active']]: isOver,
            })}
            ref={drop}
          >
            {!dimension.multiple && 'Drop dimension here'}
            {dimension.multiple &&
              columnsMappedHere.length === 0 &&
              'Drop dimensions here'}
            {dimension.multiple &&
              columnsMappedHere.length > 0 &&
              'Drop another dimension here'}
          </div>
        )}
      </div>
    </Col>
  )
}

export default ChartDimensionCard
