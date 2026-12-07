import { get } from 'lodash'
import React, { Suspense, lazy, useCallback, useState } from 'react'
import { Col, Row } from 'react-bootstrap'
import {
  BsArrowCounterclockwise,
  BsArrowRepeat,
  BsClipboard,
  BsCloud,
  BsFolder,
  BsGift,
  BsSearch,
  BsUpload,
} from 'react-icons/bs'
import { DATA_LOADER_MODE } from '../../hooks/useDataLoader'
import DataGrid from '../DataGrid/DataGrid'
import DataSamples from '../DataSamples/DataSamples'
import JsonViewer from '../JsonViewer'
import ParsingOptions from '../ParsingOptions'
import styles from './DataLoader.module.scss'
import LoadProject from './loaders/LoadProject'
import Paste from './loaders/Paste'
import UploadFile from './loaders/UploadFile'
import UrlFetch from './loaders/UrlFetch'
import Loading from './loading'
import WarningMessage from '../WarningMessage'
import DataMismatchModal from './DataMismatchModal'
// sparqljs, sparql-http-client and lit-html/sparql-editor are only needed
// by this one loader, and are sizeable enough to be worth keeping out of
// the main bundle.
const SparqlFetch = lazy(() => import('./loaders/SparqlFetch'))
import { tsvFormat } from 'd3-dsv'
import { CopyToClipboardButton } from '../CopyToClipboardButton'
import {
  countEmptyCells,
  getErrorColumn,
  getErrorMessage,
  summarizeCellErrors,
} from '../../hooks/useDataLoaderUtils/dataModel'

function ErrorLocationButton({ error, onLocate }) {
  const column = getErrorColumn(error)
  return (
    <button
      type="button"
      className="btn btn-link p-0 mr-2 align-baseline"
      onClick={() => onLocate(error)}
      data-testid={`locate-error-row-${error.row + 1}-column-${column}`}
    >
      row {error.row + 1}
      {column ? (
        <>
          {' '}
          at column <span className="font-weight-bold">{column}</span>
        </>
      ) : null}
    </button>
  )
}

function ParseErrorSummary({ errors, onLocate }) {
  const summary = summarizeCellErrors(errors)
  const visibleErrors = errors.slice(0, 4)
  return (
    <div className="data-parse-error-summary">
      <div>
        Ops, please check{' '}
        <span className="font-weight-bold">{summary.count}</span>{' '}
        {summary.count === 1 ? 'cell' : 'cells'} in{' '}
        <span className="font-weight-bold">{summary.rowCount}</span>{' '}
        {summary.rowCount === 1 ? 'row' : 'rows'}. Empty cells are treated as
        legitimate null values, not errors.
      </div>
      <ul className="mb-2 mt-1 pl-4">
        {visibleErrors.map((error, index) => {
          const column = getErrorColumn(error)
          return (
            <li key={`${error.row}-${column}-${index}`}>
              <ErrorLocationButton error={error} onLocate={onLocate} />
              <span>{getErrorMessage(error, column)}</span>
            </li>
          )
        })}
      </ul>
      {errors.length > visibleErrors.length && (
        <div className="mb-2">
          {errors.length - visibleErrors.length} more error(s) are highlighted
          in the table.
        </div>
      )}
      <button
        type="button"
        className="btn btn-sm btn-outline-primary"
        onClick={() => onLocate(errors[0])}
        data-testid="locate-first-error"
      >
        Locate and edit first error cell
      </button>
    </div>
  )
}

function DataLoader({
  userInput,
  setUserInput,
  userData,
  userDataType,
  parseError,
  unstackedColumns,
  separator,
  setSeparator,
  thousandsSeparator,
  setThousandsSeparator,
  decimalsSeparator,
  setDecimalsSeparator,
  locale,
  setLocale,
  stackDimension,
  dataSource,
  data,
  parseResult,
  parseFailure,
  loading,
  coerceTypes,
  loadSample,
  handleInlineEdit,
  handleStackOperation,
  setJsonData,
  resetDataLoader,
  dataLoaderMode,
  startDataReplace,
  cancelDataReplace,
  commitDataReplace,
  replaceRequiresConfirmation,
  hydrateFromProject,
}) {
  const [loadingError, setLoadingError] = useState()
  const [initialOptionState, setInitialOptionState] = useState(null)
  const [locateRequest, setLocateRequest] = useState(null)

  // The grid always shows the newest attempt. `data` remains the last clean
  // chart-ready result and is what App.js uses for preview/mapping/export.
  const activeParse = parseResult ?? data
  const parseErrors = get(activeParse, 'errors', []) || []
  const emptyCellCount = userData
    ? countEmptyCells(userData, Object.keys(get(activeParse, 'dataTypes', {})))
    : 0

  const locateError = useCallback(
    (error) => {
      const target = error || parseErrors[0]
      if (!target) {
        return
      }
      const column = getErrorColumn(target)
      if (!column) {
        return
      }
      setLocateRequest({
        row: target.row,
        column,
        nonce: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      })
    },
    [parseErrors]
  )

  const locateCellError = useCallback((row, column) => {
    setLocateRequest({
      row,
      column,
      nonce: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    })
  }, [])

  const options = [
    {
      id: 'paste',
      name: 'Paste your data',
      loader: (
        <Paste
          userInput={userInput}
          setUserInput={(rawInput) => setUserInput(rawInput, { type: 'paste' })}
          setLoadingError={setLoadingError}
        />
      ),
      message:
        'Copy and paste your data from other applications or websites. You can use tabular (TSV, CSV, DSV) or JSON data.',
      icon: BsClipboard,
      allowedForReplace: true,
    },
    {
      id: 'upload',
      name: 'Upload your data',
      loader: (
        <UploadFile
          userInput={userInput}
          setUserInput={(rawInput) =>
            setUserInput(rawInput, { type: 'upload' })
          }
          setLoadingError={setLoadingError}
        />
      ),
      message: 'You can load tabular (TSV, CSV, DSV) or JSON data.',
      icon: BsUpload,
      allowedForReplace: true,
    },
    {
      id: 'sample',
      name: 'Try our data samples',
      message: '',
      loader: (
        <DataSamples
          onSampleReady={loadSample}
          setLoadingError={setLoadingError}
        />
      ),
      icon: BsGift,
      allowedForReplace: true,
    },
    {
      id: 'sparql',
      name: 'SPARQL query',
      message: 'Load data with a SparQL query',
      loader: (
        <Suspense fallback={<Loading />}>
          <SparqlFetch
            userInput={userInput}
            setUserInput={(rawInput, source) => setUserInput(rawInput, source)}
            setLoadingError={setLoadingError}
            initialState={
              initialOptionState?.type === 'sparql' ? initialOptionState : null
            }
          />
        </Suspense>
      ),
      icon: BsCloud,
      disabled: false,
      allowedForReplace: true,
    },
    {
      id: 'url',
      name: 'From URL',
      message:
        'Enter a web address (URL) pointing to the data (e.g. a public Dropbox file, a public API, ...). Please, be sure the server is CORS-enabled.',
      loader: (
        <UrlFetch
          userInput={userInput}
          setUserInput={(rawInput, source) => setUserInput(rawInput, source)}
          setLoadingError={setLoadingError}
          initialState={
            initialOptionState?.type === 'url' ? initialOptionState : null
          }
        />
      ),
      icon: BsSearch,
      disabled: false,
      allowedForReplace: true,
    },
    {
      id: 'project',
      name: 'Open your project',
      message: 'Load a .rawgraphs project.',
      loader: (
        <LoadProject
          onProjectSelected={hydrateFromProject}
          setLoadingError={setLoadingError}
        />
      ),
      icon: BsFolder,
      allowedForReplace: false,
    },
  ]
  const [optionIndex, setOptionIndex] = useState(0)
  const selectedOption = options[optionIndex]

  let mainContent
  if (userData && activeParse) {
    mainContent = (
      <DataGrid
        userDataset={userData}
        dataset={activeParse.dataset}
        errors={activeParse.errors}
        dataTypes={activeParse.dataTypes}
        coerceTypes={coerceTypes}
        onDataUpdate={handleInlineEdit}
        locateRequest={locateRequest}
        onLocateError={locateCellError}
      />
    )
  } else if (userDataType === 'json' && userData === null) {
    mainContent = (
      <JsonViewer
        context={JSON.parse(userInput)}
        selectFilter={(ctx) => Array.isArray(ctx)}
        onSelect={(ctx, path) => {
          setJsonData(ctx, path)
        }}
      />
    )
  } else if (loading && !data) {
    mainContent = <Loading />
  } else {
    mainContent = (
      <>
        {selectedOption.loader}
        <p className="mt-3">
          {selectedOption.message}
          {/*<a
            href="https://rawgraphs.io/learning"
            target="_blank"
            rel="noopener noreferrer"
          >
            Check out our guides
          </a>*/}
        </p>
      </>
    )
  }

  const reloadRAW = useCallback(() => {
    window.location.replace(window.location.pathname)
  }, [])

  const copyToClipboardButton = !!userData ? (
    <CopyToClipboardButton content={tsvFormat(userData)} />
  ) : null

  return (
    <>
      <Row className="flex-nowrap">
        {!userData && (
          <Col
            xs={3}
            lg={2}
            className="d-flex flex-column justify-content-start pl-3 pr-0 options"
          >
            {options
              .filter((opt) => {
                return (
                  dataLoaderMode !== DATA_LOADER_MODE.REPLACE ||
                  opt.allowedForReplace
                )
              })
              .map((d, i) => {
                const classnames = [
                  'w-100',
                  'd-flex',
                  'align-items-center',
                  'user-select-none',
                  'cursor-pointer',
                  styles['loading-option'],
                  d.disabled ? styles['disabled'] : null,
                  d.id === selectedOption.id && !userDataType
                    ? styles.active
                    : null,
                  userDataType ? styles.disabled : null,
                ]
                  .filter((c) => c !== null)
                  .join(' ')
                return (
                  <div
                    key={d.id}
                    className={classnames}
                    onClick={() => {
                      setOptionIndex(i)
                    }}
                  >
                    <d.icon className="w-25" />
                    <h4 className="m-0 d-inline-block">{d.name}</h4>
                  </div>
                )
              })}

            {dataLoaderMode === DATA_LOADER_MODE.REPLACE && (
              <>
                <div className="divider mb-3 mt-0" />
                <div
                  className={`w-100 mb-2 d-flex justify-content-center align-items-center ${styles['start-over']} user-select-none cursor-pointer`}
                  onClick={reloadRAW}
                >
                  <BsArrowRepeat className="mr-2" />
                  <h4 className="m-0 d-inline-block">{'Reset'}</h4>
                </div>

                <div
                  className={`w-100 d-flex justify-content-center align-items-center ${styles['start-over']} ${styles['cancel']} user-select-none cursor-pointer mb-3`}
                  onClick={() => {
                    cancelDataReplace()
                  }}
                >
                  <h4 className="m-0 d-inline-block">{'Cancel'}</h4>
                </div>
              </>
            )}
          </Col>
        )}
        {userData && (
          <Col
            xs={3}
            lg={2}
            className="d-flex flex-column justify-content-start pl-3 pr-0 options"
          >
            <ParsingOptions
              locale={locale}
              setLocale={setLocale}
              separator={separator}
              setSeparator={setSeparator}
              thousandsSeparator={thousandsSeparator}
              setThousandsSeparator={setThousandsSeparator}
              decimalsSeparator={decimalsSeparator}
              setDecimalsSeparator={setDecimalsSeparator}
              dimensions={
                activeParse ? unstackedColumns || activeParse.dataTypes : []
              }
              stackDimension={stackDimension}
              setStackDimension={handleStackOperation}
              userDataType={userDataType}
              dataSource={dataSource}
              onDataRefreshed={(rawInput) => setUserInput(rawInput, dataSource)}
            />

            <div className="divider mb-3 mt-0" />

            <div
              className={`w-100 mb-2 d-flex justify-content-center align-items-center ${styles['start-over']} user-select-none cursor-pointer`}
              onClick={reloadRAW}
            >
              <BsArrowRepeat className="mr-2" />
              <h4 className="m-0 d-inline-block">{'Reset'}</h4>
            </div>

            <div
              className={`w-100 d-flex justify-content-center align-items-center ${styles['start-over']} user-select-none cursor-pointer`}
              onClick={() => {
                setInitialOptionState(dataSource)
                const dataSourceIndex = options.findIndex(
                  (opt) => opt.id === dataSource?.type
                )
                setOptionIndex(Math.max(dataSourceIndex, 0))
                startDataReplace()
              }}
            >
              <BsArrowCounterclockwise className="mr-2" />
              <h4 className="m-0 d-inline-block">{'Change data'}</h4>
            </div>
          </Col>
        )}
        <Col style={{ minWidth: 0 }}>
          <Row className="h-100">
            <Col className="h-100">
              {mainContent}

              {activeParse && !parseError && parseErrors.length === 0 && (
                <WarningMessage
                  variant="success"
                  message={
                    <span>
                      <span className="font-weight-bold">
                        {activeParse.dataset.length} rows
                      </span>{' '}
                      (
                      {activeParse.dataset.length *
                        Object.keys(activeParse.dataTypes).length}{' '}
                      cells) have been successfully parsed, now you can choose a
                      chart!
                      {emptyCellCount > 0 && (
                        <>
                          {' '}
                          <span className="font-weight-bold">
                            {emptyCellCount} empty{' '}
                            {emptyCellCount === 1 ? 'cell is' : 'cells are'}
                          </span>{' '}
                          preserved as null.
                        </>
                      )}
                    </span>
                  }
                  action={copyToClipboardButton}
                />
              )}

              {parseFailure && (
                <WarningMessage
                  variant="danger"
                  message={parseFailure.message}
                  action={copyToClipboardButton}
                />
              )}

              {parseError && (
                <WarningMessage
                  variant="danger"
                  message={parseError}
                  action={copyToClipboardButton}
                />
              )}

              {parseErrors.length > 0 && (
                <WarningMessage
                  variant="warning"
                  message={
                    <ParseErrorSummary
                      errors={parseErrors}
                      onLocate={locateError}
                    />
                  }
                  action={copyToClipboardButton}
                />
              )}

              {loadingError && (
                <WarningMessage
                  variant="danger"
                  message={loadingError}
                  action={copyToClipboardButton}
                />
              )}
            </Col>
          </Row>
        </Col>
      </Row>
      {replaceRequiresConfirmation && (
        <DataMismatchModal
          replaceRequiresConfirmation={replaceRequiresConfirmation}
          commitDataReplace={commitDataReplace}
          cancelDataReplace={cancelDataReplace}
        />
      )}
    </>
  )
}

export default React.memo(DataLoader)
