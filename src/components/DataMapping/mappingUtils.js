import get from 'lodash/get'
import {
  getDefaultDimensionAggregation,
  getTypeName,
} from '@rawgraphs/rawgraphs-core'

export function findDimension(dimensions, dimensionId) {
  return (dimensions || []).find((dimension) => dimension.id === dimensionId)
}

export function getMappingIds(mapping) {
  return get(mapping, 'ids', []) || []
}

export function getMappingValues(mapping) {
  return get(mapping, 'value', []) || []
}

export function getConfiguredAggregations(mapping) {
  return get(mapping, 'config.aggregation', []) || []
}

export function getDefaultAggregation(dimension, dataTypes, value) {
  if (!dimension || !dimension.aggregation) {
    return undefined
  }
  const dataType = dataTypes ? dataTypes[value] : undefined
  if (dataType === undefined) {
    return undefined
  }
  return getDefaultDimensionAggregation(dimension, dataType)
}

/*
 * Return one aggregation per mapped value. Some transitions (moving a card
 * between dimensions, replacing a value while a drag is in progress, loading
 * an older project) can leave the mapping with fewer aggregation entries than
 * values. Filling the gaps with the dimension's default here keeps the three
 * arrays (ids, values, aggregations) aligned for every operation.
 */
export function getDimensionAggregations(mapping, dimension, dataTypes) {
  if (!dimension || !dimension.aggregation) {
    return []
  }
  const values = getMappingValues(mapping)
  const configured = getConfiguredAggregations(mapping)
  return values.map((value, index) => {
    const current = configured[index]
    if (current === undefined || current === null) {
      return getDefaultAggregation(dimension, dataTypes, value)
    }
    return current
  })
}

export function getMappingTypeInfo(value, dimension, dataTypes) {
  const dataType = dataTypes ? dataTypes[value] : undefined
  if (dataType === undefined) {
    return { mappedType: undefined, isValid: true }
  }
  const mappedType = getTypeName(dataType)
  const validTypes = dimension && dimension.validTypes
  const isValid =
    !validTypes || validTypes.length === 0 || validTypes.includes(mappedType)
  return { mappedType, isValid }
}

export function getMappingValidity(mapping, dimension, dataTypes) {
  const values = getMappingValues(mapping)
  if (values.length === 0) {
    return {}
  }

  let mappedType
  let isValid = true
  for (const value of values) {
    const typeInfo = getMappingTypeInfo(value, dimension, dataTypes)
    if (typeInfo.mappedType !== undefined) {
      mappedType = typeInfo.mappedType
    }
    if (!typeInfo.isValid) {
      isValid = false
      break
    }
  }
  return { mappedType, isValid }
}

export function withoutAggregationConfig(mapping) {
  if (!mapping || !mapping.config || !('aggregation' in mapping.config)) {
    return mapping
  }
  const { aggregation, ...config } = mapping.config
  if (Object.keys(config).length === 0) {
    const { config: _config, ...rest } = mapping
    return rest
  }
  return { ...mapping, config }
}

export function withAggregationConfig(mapping, dimension, dataTypes) {
  if (!dimension || !dimension.aggregation) {
    return withoutAggregationConfig(mapping)
  }
  return {
    ...mapping,
    config: {
      ...(mapping.config || {}),
      aggregation: getDimensionAggregations(mapping, dimension, dataTypes),
    },
  }
}

export function normalizeDimensionMapping(mapping, dimension, dataTypes) {
  if (!mapping) {
    return mapping
  }
  const withConfig =
    dimension && dimension.aggregation
      ? withAggregationConfig(mapping, dimension, dataTypes)
      : withoutAggregationConfig(mapping)
  return {
    ...withConfig,
    ...getMappingValidity(withConfig, dimension, dataTypes),
  }
}

export function arrayReplace(arr, index, value) {
  const list = arr || []
  if (index < 0 || index >= list.length) {
    const next = [...list]
    next.splice(Math.max(index, 0), 0, value)
    return next
  }
  return list.map((item, i) => (i === index ? value : item))
}

export function arrayInsertValue(arr, index, value) {
  const list = [...(arr || [])]
  const position = Math.min(
    Math.max(index === undefined || index === null ? list.length : index, 0),
    list.length
  )
  list.splice(position, 0, value)
  return list
}

export function handleReplaceLocalMapping(
  nextId,
  prev,
  fromDimension,
  toDimension,
  fromIndex,
  toIndex,
  dimensions,
  dataTypes,
  multiple = false,
  fromItemId
) {
  // Reordering within one dimension is handled by ChartDimensionItem. Doing
  // a remove+insert here would make the moved item appear twice.
  if (fromDimension === toDimension) {
    return prev
  }

  const fromDimensionDef = findDimension(dimensions, fromDimension)
  const toDimensionDef = findDimension(dimensions, toDimension)
  const prevFromMapping = prev[fromDimension] || {}
  const prevToMapping = prev[toDimension] || {}

  const fromIds = getMappingIds(prevFromMapping)
  const fromValues = getMappingValues(prevFromMapping)
  const matchedSourceIndex =
    fromItemId === undefined || fromItemId === null
      ? -1
      : fromIds.indexOf(fromItemId)
  const sourceIndex = matchedSourceIndex === -1 ? fromIndex : matchedSourceIndex
  const fromAggregations = getDimensionAggregations(
    prevFromMapping,
    fromDimensionDef,
    dataTypes
  )
  const removedValue = fromValues[sourceIndex]
  const removedAggregation =
    fromDimensionDef && fromDimensionDef.aggregation
      ? fromAggregations[sourceIndex]
      : undefined

  const moveFn = multiple ? arrayInsertValue : arrayReplace
  const toIds = getMappingIds(prevToMapping)
  const toValues = getMappingValues(prevToMapping)

  let toDimensionMapping = {
    ...prevToMapping,
    ids: moveFn(toIds, toIndex, nextId),
    value: moveFn(toValues, toIndex, removedValue),
  }

  if (toDimensionDef && toDimensionDef.aggregation) {
    const toAggregations = getDimensionAggregations(
      prevToMapping,
      toDimensionDef,
      dataTypes
    )
    const targetAggregation = toAggregations[toIndex]
    const newAggregation =
      removedAggregation === undefined || removedAggregation === null
        ? targetAggregation === undefined || targetAggregation === null
          ? getDefaultAggregation(toDimensionDef, dataTypes, removedValue)
          : targetAggregation
        : removedAggregation
    toDimensionMapping.config = {
      ...(prevToMapping.config || {}),
      aggregation: moveFn(toAggregations, toIndex, newAggregation),
    }
  } else {
    toDimensionMapping = withoutAggregationConfig(toDimensionMapping)
  }
  toDimensionMapping = {
    ...toDimensionMapping,
    ...getMappingValidity(toDimensionMapping, toDimensionDef, dataTypes),
  }

  let fromDimensionMapping = {
    ...prevFromMapping,
    ids: fromIds.filter((_, j) => j !== sourceIndex),
    value: fromValues.filter((_, j) => j !== sourceIndex),
  }
  if (fromDimensionDef && fromDimensionDef.aggregation) {
    fromDimensionMapping.config = {
      ...(prevFromMapping.config || {}),
      aggregation: fromAggregations.filter((_, j) => j !== sourceIndex),
    }
  } else {
    fromDimensionMapping = withoutAggregationConfig(fromDimensionMapping)
  }
  fromDimensionMapping = {
    ...fromDimensionMapping,
    ...getMappingValidity(fromDimensionMapping, fromDimensionDef, dataTypes),
  }

  return {
    ...prev,
    [fromDimension]: fromDimensionMapping,
    [toDimension]: toDimensionMapping,
  }
}

export function removeMappingIndex(mapping, index, dimension, dataTypes) {
  const ids = getMappingIds(mapping).filter((_, i) => i !== index)
  const values = getMappingValues(mapping).filter((_, i) => i !== index)
  let next = { ...mapping, ids, value: values }

  if (dimension && dimension.aggregation) {
    next = withAggregationConfig(
      {
        ...next,
        config: {
          ...(mapping.config || {}),
          aggregation: getDimensionAggregations(
            mapping,
            dimension,
            dataTypes
          ).filter((_, i) => i !== index),
        },
      },
      dimension,
      dataTypes
    )
  } else {
    next = withoutAggregationConfig(next)
  }

  return {
    ...next,
    ...getMappingValidity(next, dimension, dataTypes),
  }
}
