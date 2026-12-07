import { parseDataset } from '@rawgraphs/rawgraphs-core'
import { difference, get, isEqual } from 'lodash'
import { useCallback, useRef, useState } from 'react'
import { DefaultSeparator, localeList, WEBWORKER_ACTIVE } from '../constants'
import { parseDatasetInWorker } from '../worker'
import {
  normalizeJsonArray,
  parseAndCheckData,
} from './useDataLoaderUtils/parser'
import { stackData } from './useDataLoaderUtils/stack'

export const DATA_LOADER_MODE = {
  DIRECT: 'direct',
  REPLACE: 'replace',
}

export default function useDataLoader() {
  /* Data to be plot in the chart */
  /* First stage: raw user input */
  const [userInput, setUserInput] = useState('')
  const [dataSource, setDataSource] = useState(null)

  /* Second stage: parsed data and user data type (i.e. csv, json, ...) */
  /*
   * In case user data type is json, userData is not filled immediately.
   * Instead, a JSON view is first shown asking the user to select an
   * array inside the JSON tree. The (parsed) content of the array will
   * be used to fill `userData`. In case of some error during parsing,
   * the `parseError` state holds the error description
   */
  const [userData, setUserData] = useState(null)
  const [userDataType, setUserDataType] = useState(null)
  const [parseError, setParserError] = useState(null)
  const [unstackedInfo, setUnstackedInfo] = useState([null, null])

  /* Data Parsing Options */
  const [separator, setSeparator] = useState(DefaultSeparator)
  const [thousandsSeparator, setThousandsSeparator] = useState(',')
  const [decimalsSeparator, setDecimalsSeparator] = useState('.')
  const [locale, setLocale] = useState(navigator.language || 'en-US')
  const [stackDimension, setStackDimension] = useState()

  /* Third stage: data ready to become a chart */
  const [data, setData] = useState(null)

  /* Stack operations */
  const [unstackedData, unstackedColumns] = unstackedInfo

  /* Misc */
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState(DATA_LOADER_MODE.DIRECT)
  /*
   * Pending replace plan.
   * When a data replacement cannot be applied silently (parse errors, missing
   * columns, type changes, type coercion errors) a structured plan is stored
   * here so the user can review a field-by-field comparison and either commit
   * or roll back. While a plan is pending (and during the whole replace
   * session) the previous `data` is left untouched, so the current chart and
   * mapping keep working until the user confirms.
   */
  const [
    replaceRequiresConfirmation,
    setReplaceRequiresConfirmation,
  ] = useState(null)

  /*
   * Per-instance replace session.
   * NOTE: this used to be a module-level singleton, which made two data
   * editors mounted at the same time overwrite each other's snapshots
   * (cancelling one restore the other's data). It is now scoped to the hook
   * instance via a ref.
   */
  const replaceSessionRef = useRef(null)

  /* Unpacking */
  const columnsTypes = unstackedColumns ?? data?.dataTypes

  //wrapper for async parse via web worker
  const parseDatasetAsyncAndSetData = useCallback(
    (data, dataTypes, parsingOptions) => {
      setLoading(true)
      return parseDatasetInWorker(data, dataTypes, {
        ...parsingOptions,
        dateLocale: get(localeList, parsingOptions.locale),
      })
        .then((resultData) => {
          return resultData
        })
        .catch((err) => {
          console.log('eee', err)
        })
        .finally(() => {
          setLoading(false)
        })
    },
    [setLoading]
  )

  const parseDatasetSyncAndSetData = useCallback(
    (data, dataTypes, parsingOptions) => {
      setLoading(true)
      return new Promise((resolve, reject) => {
        try {
          const resultData = parseDataset(data, dataTypes, {
            ...parsingOptions,
            dateLocale: get(localeList, parsingOptions.locale),
          })
          resolve(resultData)
        } catch (e) {
          reject(e)
        } finally {
          setLoading(false)
        }
      })
    },
    [setLoading]
  )

  const parseDatasetAuto = useCallback(
    (data, dataTypes, parsingOptions) => {
      const worker = WEBWORKER_ACTIVE
        ? parseDatasetAsyncAndSetData
        : parseDatasetSyncAndSetData
      return worker(data, dataTypes, parsingOptions)
    },
    [parseDatasetAsyncAndSetData, parseDatasetSyncAndSetData]
  )

  const parseDatasetAndSetData = useCallback(
    (data, dataTypes, parsingOptions) => {
      return parseDatasetAuto(data, dataTypes, parsingOptions).then((data) =>
        setData(data)
      )
    },
    [parseDatasetAuto]
  )

  const reset = useCallback(() => {
    setData(null)
    setUserData(null)
    setUserDataType(null)
    setUserInput('')
    setDataSource(null)
    setParserError(null)
    setStackDimension(null)
    setUnstackedInfo([null, null])
    setMode(DATA_LOADER_MODE.DIRECT)
    setReplaceRequiresConfirmation(null)
    replaceSessionRef.current = null
  }, [])

  const hydrateFromSavedProject = useCallback(
    (project) => {
      const {
        userInput,
        userData,
        userDataType,
        parseError,
        unstackedColumns,
        unstackedData,
        dataTypes,
        separator,
        thousandsSeparator,
        decimalsSeparator,
        locale,
        stackDimension,
        dataSource,
      } = project
      setUserInput(userInput)
      setUserDataType(userDataType)
      setSeparator(separator)
      setThousandsSeparator(thousandsSeparator)
      setDecimalsSeparator(decimalsSeparator)
      setLocale(locale)
      setStackDimension(stackDimension)
      setDataSource(dataSource)
      setUserData(userData)
      setParserError(parseError)
      setUnstackedInfo([unstackedData, unstackedColumns])
      setMode(DATA_LOADER_MODE.DIRECT)
      setReplaceRequiresConfirmation(null)
      replaceSessionRef.current = null
      parseDatasetAndSetData(userData, dataTypes, {
        thousandsSeparator,
        decimalsSeparator,
        locale,
      })
    },
    [parseDatasetAndSetData]
  )

  /*
   * Applies a replacement that does not need further confirmation.
   * `stackColumn` lets callers pass the stack dimension explicitly to avoid
   * stale-closure reads right after `setStackDimension`.
   */
  const applyReplacedData = useCallback(
    (nextUserData, newData, stackColumn) => {
      const stackCol = stackColumn === undefined ? stackDimension : stackColumn
      if (stackCol) {
        setUnstackedInfo([nextUserData, newData.dataTypes])
        const stackedData = stackData(nextUserData, stackCol)
        setUserData(stackedData)
        parseDatasetAuto(stackedData, data.dataTypes, {
          locale,
          decimal: decimalsSeparator,
          group: thousandsSeparator,
        }).then((data) => setData(data))
      } else {
        setData(newData)
      }
    },
    [
      data,
      decimalsSeparator,
      locale,
      parseDatasetAuto,
      stackDimension,
      thousandsSeparator,
    ]
  )

  /*
   * Builds a revisable replace plan for the candidate dataset.
   * The three issue families are computed separately:
   *  - parse errors (the new data could not be parsed at all)
   *  - missing columns (columns the current mapping/types rely on)
   *  - type changes (inferred type differs from the current one) and
   *    coercion errors (previous types cannot be applied to the new data)
   * If no issue is found the replacement is applied directly; otherwise a
   * structured plan is exposed for review and the current chart is kept as-is.
   */
  const handleReplacingData = useCallback(
    (nextUserData, options = {}) => {
      const {
        typeOverrides,
        parsingOptions,
        stackColumn,
      } = options
      const overrides =
        typeOverrides ||
        get(replaceSessionRef.current, 'typeOverrides') ||
        null
      const currentDataTypes = columnsTypes || {}
      const parseOptions = parsingOptions || {
        locale,
        decimal: decimalsSeparator,
        group: thousandsSeparator,
      }
      parseDatasetAuto(nextUserData, undefined, parseOptions).then(
        (newDataInferred) => {
          if (!newDataInferred) {
            return
          }
          const inferredTypes = newDataInferred.dataTypes || {}
          const parseErrors = newDataInferred.errors || []
          const oldColNames = Object.keys(currentDataTypes)
          const newColNames = Object.keys(inferredTypes)
          const missingColumns = difference(oldColNames, newColNames)
          const addedColumns = difference(newColNames, oldColNames)
          const typeChanges = oldColNames
            .filter((col) => newColNames.includes(col))
            .filter((col) => !isEqual(inferredTypes[col], currentDataTypes[col]))
            .map((col) => ({
              column: col,
              from: currentDataTypes[col],
              to: inferredTypes[col],
            }))
          /*
           * Best-effort candidate: re-parse keeping the previous types (and
           * any explicit user override) for the columns that still exist, so
           * committing the plan preserves the current field relations as much
           * as the new data allows.
           */
          const keptTypes = {}
          newColNames.forEach((col) => {
            if (overrides && col in overrides) {
              keptTypes[col] = overrides[col]
            } else if (col in currentDataTypes) {
              keptTypes[col] = currentDataTypes[col]
            } else {
              keptTypes[col] = inferredTypes[col]
            }
          })
          parseDatasetAuto(nextUserData, keptTypes, parseOptions).then(
            (newData) => {
              const coercionErrors = get(newData, 'errors', [])
              const hasIssues =
                parseErrors.length > 0 ||
                missingColumns.length > 0 ||
                typeChanges.length > 0 ||
                coercionErrors.length > 0
              if (replaceSessionRef.current) {
                replaceSessionRef.current.typeOverrides = overrides
              }
              if (!hasIssues) {
                setReplaceRequiresConfirmation(null)
                applyReplacedData(nextUserData, newData, stackColumn)
                /*
                 * The replacement applied cleanly: the session is over and
                 * the loader goes back to direct mode, so the whole state
                 * (raw input, parsed data, typed data) is consistent again
                 * and safe to export.
                 */
                replaceSessionRef.current = null
                setMode(DATA_LOADER_MODE.DIRECT)
              } else {
                setReplaceRequiresConfirmation({
                  userData: nextUserData,
                  currentDataTypes,
                  newDataTypes: inferredTypes,
                  candidateData:
                    parseErrors.length > 0 || coercionErrors.length > 0
                      ? newDataInferred
                      : newData,
                  issues: {
                    parseErrors,
                    missingColumns,
                    addedColumns,
                    typeChanges,
                    coercionErrors,
                  },
                })
              }
            }
          )
        }
      )
    },
    [
      applyReplacedData,
      columnsTypes,
      decimalsSeparator,
      locale,
      parseDatasetAuto,
      thousandsSeparator,
    ]
  )

  const handleNewUserData = useCallback(
    (nextUserData, parsingOptions) => {
      setUserData(nextUserData)
      const parseOptions = parsingOptions || {
        locale,
        decimal: decimalsSeparator,
        group: thousandsSeparator,
      }
      if (mode === DATA_LOADER_MODE.DIRECT) {
        parseDatasetAndSetData(nextUserData, undefined, parseOptions)
      } else if (mode === DATA_LOADER_MODE.REPLACE) {
        handleReplacingData(nextUserData, { parsingOptions: parseOptions })
      } else {
        console.error('Unknown data loader mode!')
      }
    },
    [
      decimalsSeparator,
      handleReplacingData,
      locale,
      mode,
      parseDatasetAndSetData,
      thousandsSeparator,
    ]
  )

  /*
   * Callback to handle user injecting data
   * When user uploads some data (in any possible way), we store the raw user input at first
   * Then we try to read it using different parsers (notably json and csv)
   * Finally, if read is successful, we go inferring types using the raw-core library
   */
  function setUserDataAndDetect(str, source, options) {
    const [dataType, parsedUserData, error, extra] = parseAndCheckData(str, {
      separator: get(options, 'separator', null),
    })
    setUserInput(str)
    setDataSource(source)
    setUserDataType(dataType)
    setParserError(error)
    if (extra && typeof extra === "object" && "separator" in extra) {
      setSeparator(extra.separator)
    }
    // Data parsed ok set parent data
    if (dataType !== 'json' && !error) {
      handleNewUserData(parsedUserData)
    }
    const jsonPath = dataSource?.jsonPath ?? undefined
    if (dataType === 'json' && !error && jsonPath !== undefined) {
      const jsonData = get(parsedUserData, jsonPath, null)
      if (Array.isArray(jsonData)) {
        handleNewUserData(jsonData)
      }
    }
  }

  const setJsonData = useCallback(
    (data, path) => {
      const normalized = normalizeJsonArray(data)
      setUserData(normalized)
      setDataSource({...dataSource, jsonPath: path })
      handleNewUserData(normalized)
    },
    [dataSource, handleNewUserData]
  )

  /*
   * Callback to handle user changing separator
   * When the separator is changed, a fresh parsing of raw user input is required for proper handling
   * Steps are very similar with respect to the `setUserInputAndDetect` callback, except for the
   * fact that we take user input from state instead of from parameters
   */
  function handleChangeSeparator(newSeparator) {
    const [dataType, parsedUserData, error] = parseAndCheckData(userInput, {
      separator: newSeparator,
    })
    setSeparator(newSeparator)
    setUserDataType(dataType)
    setParserError(error)
    if (dataType !== 'json' && !error && newSeparator) {
      handleNewUserData(parsedUserData)
    }
  }

  function handleChangeLocale(newLocale) {
    if (mode === DATA_LOADER_MODE.REPLACE) {
      /*
       * While replacing, the locale only affects the candidate data: the
       * current chart must stay untouched until the user confirms.
       */
      setLocale(newLocale)
      if (userData) {
        handleReplacingData(userData, {
          parsingOptions: {
            locale: newLocale,
            decimal: decimalsSeparator,
            group: thousandsSeparator,
          },
        })
      }
      return
    }
    if (!data) {
      return
    }
    parseDatasetAndSetData(data.dataset, data.dataTypes, {
      locale: newLocale,
      decimal: decimalsSeparator,
      group: thousandsSeparator,
    })
    setLocale(newLocale)
  }

  function handleChangeDecimalSeparator(newDecimalSeparator) {
    const [dataType, parsedUserData, error] = parseAndCheckData(userInput, {
      separator,
    })
    setDecimalsSeparator(newDecimalSeparator)
    setUserDataType(dataType)
    setParserError(error)
    if (dataType !== 'json' && !error) {
      handleNewUserData(parsedUserData, {
        locale,
        decimal: newDecimalSeparator,
        group: thousandsSeparator,
      })
    }
  }

  function handleChangeThousandsSeparator(newThousandsSeparator) {
    const [dataType, parsedUserData, error] = parseAndCheckData(userInput, {
      separator,
    })
    setThousandsSeparator(newThousandsSeparator)
    setUserDataType(dataType)
    setParserError(error)
    if (dataType !== 'json' && !error) {
      handleNewUserData(parsedUserData, {
        locale,
        decimal: decimalsSeparator,
        group: newThousandsSeparator,
      })
    }
  }

  /*
   * Callback to handle user coercing a type of a column
   * When this happens, we don't need to go through data parsing again, we just invoke
   * the raw-core library starting from the parsed data (stage-2 data)
   */
  function coerceTypes(nextTypes) {
    if (mode === DATA_LOADER_MODE.REPLACE) {
      /*
       * Type coercion during a replace session is recorded as an override on
       * the candidate plan instead of being applied to the live chart.
       */
      if (replaceSessionRef.current) {
        replaceSessionRef.current.typeOverrides = nextTypes
      }
      if (userData) {
        handleReplacingData(userData, { typeOverrides: nextTypes })
      }
      return
    }
    parseDatasetAndSetData(userData, nextTypes, {
      locale,
      decimal: decimalsSeparator,
      group: thousandsSeparator,
    })
  }

  /*
   * Callback to handle user selecting a data sample from RawGraphs.io
   * When this happens, we have data parsed with dsv with a proper separator out of the box
   *   since in this case data are rigorously checked
   * So we just take them as good and use the raw-core library to infer types
   */
  function loadSample(rawData, sampleSeparator) {
    setSeparator(sampleSeparator)
    setUserDataAndDetect(
      rawData,
      { type: 'sample' },
      { separator: sampleSeparator }
    )
  }

  function handleInlineEdit(newDataset) {
    if (mode === DATA_LOADER_MODE.REPLACE) {
      handleReplacingData(newDataset, {
        typeOverrides:
          get(replaceSessionRef.current, 'typeOverrides') ||
          columnsTypes ||
          undefined,
      })
      return
    }
    setUserData(newDataset)
    parseDatasetAndSetData(newDataset, data.dataTypes, {
      locale,
      decimal: decimalsSeparator,
      group: thousandsSeparator,
    })
    // setData(parseDataset(newDataset, data.dataTypes, {locale}))
  }

  function handleStackOperation(column) {
    if (mode === DATA_LOADER_MODE.REPLACE) {
      /*
       * Stacking during a replace session is recomputed on the candidate
       * data; the live chart is only updated when the replacement applies
       * cleanly (or when the user confirms the plan).
       */
      setStackDimension(column)
      if (column !== null) {
        if (unstackedData === null) {
          setUnstackedInfo([userData, columnsTypes])
        }
        handleReplacingData(unstackedData || userData, { stackColumn: column })
      } else {
        setUserData(unstackedData)
        setUnstackedInfo([null, null])
        if (unstackedData) {
          handleReplacingData(unstackedData, { stackColumn: null })
        }
      }
      return
    }
    setStackDimension(column)
    if (column !== null) {
      if (unstackedData === null) {
        setUnstackedInfo([userData, data.dataTypes])
      }
      const stackedData = stackData(unstackedData || userData, column)
      setUserData(stackedData)
      parseDatasetAndSetData(stackedData, undefined, {
        locale,
        decimal: decimalsSeparator,
        group: thousandsSeparator,
      })
      // setData(parseDataset(stackedData, undefined, { locale }))
    } else {
      setUserData(unstackedData)
      parseDatasetAndSetData(unstackedData, unstackedColumns, {
        locale,
        decimal: decimalsSeparator,
        group: thousandsSeparator,
      })
      setUnstackedInfo([null, null])
    }
  }

  const startDataReplace = useCallback(() => {
    /*
     * Snapshot the whole loader state so a failed or cancelled replacement
     * can roll back to the original project untouched. The snapshot is kept
     * on a per-instance ref: two editors replacing data at the same time no
     * longer overwrite each other.
     */
    replaceSessionRef.current = {
      snapshot: {
        userInput,
        userData,
        userDataType,
        parseError,
        separator,
        thousandsSeparator,
        decimalsSeparator,
        locale,
        stackDimension,
        unstackedInfo,
        dataSource,
      },
      typeOverrides: null,
    }
    setMode(DATA_LOADER_MODE.REPLACE)
    setReplaceRequiresConfirmation(null)
    setUserInput(null)
    setUserDataType(null)
    setDataSource(null)
    setUserData(null)
    setParserError(null)
  }, [
    dataSource,
    decimalsSeparator,
    locale,
    parseError,
    separator,
    stackDimension,
    thousandsSeparator,
    unstackedInfo,
    userData,
    userDataType,
    userInput,
  ])

  const cancelDataReplace = useCallback(() => {
    const snapshot = get(replaceSessionRef.current, 'snapshot')
    replaceSessionRef.current = null
    setReplaceRequiresConfirmation(null)
    setMode(DATA_LOADER_MODE.DIRECT)
    if (snapshot) {
      setUserInput(snapshot.userInput)
      setUserDataType(snapshot.userDataType)
      setDataSource(snapshot.dataSource)
      setUserData(snapshot.userData)
      setParserError(snapshot.parseError)
      setSeparator(snapshot.separator)
      setThousandsSeparator(snapshot.thousandsSeparator)
      setDecimalsSeparator(snapshot.decimalsSeparator)
      setLocale(snapshot.locale)
      setStackDimension(snapshot.stackDimension)
      setUnstackedInfo(snapshot.unstackedInfo)
    }
  }, [])

  const commitDataReplace = useCallback(() => {
    const plan = replaceRequiresConfirmation
    if (plan) {
      setUserData(plan.userData)
      setData(plan.candidateData)
    }
    replaceSessionRef.current = null
    setReplaceRequiresConfirmation(null)
    setParserError(null)
    setStackDimension(null)
    setUnstackedInfo([null, null])
    setMode(DATA_LOADER_MODE.DIRECT)
  }, [replaceRequiresConfirmation])

  /*
   * State to serialize when exporting a project. While a replace session is
   * pending, the loader may hold candidate data that does not match the
   * current chart; exporting must use the last confirmed (consistent) state
   * instead, so a saved project never mixes candidate rows with the previous
   * types or silently truncates/pads cells.
   */
  const getExportState = useCallback(() => {
    const snapshot = get(replaceSessionRef.current, 'snapshot')
    if (mode === DATA_LOADER_MODE.REPLACE && snapshot) {
      return {
        userInput: snapshot.userInput,
        userData: snapshot.userData,
        userDataType: snapshot.userDataType,
        parseError: snapshot.parseError,
        separator: snapshot.separator,
        thousandsSeparator: snapshot.thousandsSeparator,
        decimalsSeparator: snapshot.decimalsSeparator,
        locale: snapshot.locale,
        stackDimension: snapshot.stackDimension,
        unstackedData: get(snapshot.unstackedInfo, 0, null),
        unstackedColumns: get(snapshot.unstackedInfo, 1, null),
        dataSource: snapshot.dataSource,
      }
    }
    return {
      userInput,
      userData,
      userDataType,
      parseError,
      separator,
      thousandsSeparator,
      decimalsSeparator,
      locale,
      stackDimension,
      unstackedData,
      unstackedColumns,
      dataSource,
    }
  }, [
    dataSource,
    decimalsSeparator,
    locale,
    mode,
    parseError,
    separator,
    stackDimension,
    thousandsSeparator,
    unstackedColumns,
    unstackedData,
    userData,
    userDataType,
    userInput,
  ])

  return {
    userInput,
    setUserInput: setUserDataAndDetect,
    userData,
    userDataType,
    parseError,
    unstackedData,
    unstackedColumns,
    separator,
    setSeparator: handleChangeSeparator,
    thousandsSeparator,
    setThousandsSeparator: handleChangeThousandsSeparator,
    decimalsSeparator,
    setDecimalsSeparator: handleChangeDecimalSeparator,
    locale,
    setLocale: handleChangeLocale,
    stackDimension,
    dataSource,
    data,
    loading,
    coerceTypes,
    loadSample,
    handleInlineEdit,
    handleStackOperation,
    setJsonData,
    resetDataLoader: reset,
    hydrateFromSavedProject,
    dataLoaderMode: mode,
    startDataReplace,
    cancelDataReplace,
    commitDataReplace,
    replaceRequiresConfirmation,
    getExportState,
  }
}
