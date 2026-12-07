import classNames from 'classnames'
import React, { memo, useRef, useState } from 'react'
import { Button, Modal, Spinner } from 'react-bootstrap'
import { useDropzone } from 'react-dropzone'
import { BsArrowRepeat, BsCloud, BsTrashFill, BsUpload } from 'react-icons/bs'
import styles from './CustomChartLoader.module.scss'
import {
  REQUEST_STATUS,
  getSourceLabel,
  parseCustomChartSource,
} from '../../customCharts/sourceModel'

function LoadFromFile({ loading, load }) {
  function onDrop(acceptedFiles) {
    if (acceptedFiles.length) {
      load(acceptedFiles[0])
    }
  }
  const { getRootProps, getInputProps, isDragReject, isDragAccept } = useDropzone({
    disabled: loading,
    onDrop,
    accept: 'text/plain,text/javascript,.js',
    maxFiles: 1,
  })
  return (
    <div
      className={classNames(styles.dropzone, {
        [styles.reject]: isDragReject,
        [styles.accept]: isDragAccept,
      })}
      {...getRootProps()}
    >
      <input {...getInputProps()} />
      <span>Drag a file here or </span>
      <Button className={styles['browse-button']} color="primary">
        Browse
      </Button>
      <span>a file from your computer</span>
      <div className={styles.dropin}>
        {isDragAccept && <p>All files will be accepted</p>}
        {isDragReject && <p>Some files will be rejected</p>}
      </div>
    </div>
  )
}

function LoadFromString({ load, loading, placeholder }) {
  const [value, setValue] = useState('')
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (value.trim()) {
          load(value.trim())
        }
      }}
    >
      <input
        disabled={loading}
        className="form-control mb-2"
        placeholder={placeholder}
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <div className="text-right">
        <button
          type="submit"
          disabled={value.trim() === '' || loading}
          className="btn btn-primary"
        >
          {loading ? 'Waiting for confirmation…' : 'Load your chart'}
        </button>
      </div>
    </form>
  )
}

function StatusPill({ status }) {
  const label = {
    [REQUEST_STATUS.LOADING]: 'Restoring…',
    [REQUEST_STATUS.READY]: 'Available',
    [REQUEST_STATUS.PARTIAL]: 'Partially available',
    [REQUEST_STATUS.ERROR]: 'Unavailable',
    [REQUEST_STATUS.REMOVED]: 'Removed',
  }[status] || status
  const variant =
    status === 'ready'
      ? 'success'
      : status === 'error'
      ? 'danger'
      : status === 'partial'
      ? 'warning'
      : 'secondary'
  return (
    <span className={`badge bg-${variant}`} data-testid="source-status">
      {label}
    </span>
  )
}

function RequestStatusPill({ status }) {
  const labels = {
    [REQUEST_STATUS.PENDING]: 'Pending confirmation',
    [REQUEST_STATUS.EXECUTING]: 'Executing',
    [REQUEST_STATUS.SUCCEEDED]: 'Loaded',
    [REQUEST_STATUS.REJECTED]: 'Rejected',
    [REQUEST_STATUS.FAILED]: 'Failed',
  }
  const variant =
    status === REQUEST_STATUS.SUCCEEDED
      ? 'success'
      : status === REQUEST_STATUS.FAILED
      ? 'danger'
      : status === REQUEST_STATUS.REJECTED
      ? 'secondary'
      : status === REQUEST_STATUS.EXECUTING
      ? 'primary'
      : 'warning'
  return (
    <span className={`badge bg-${variant}`} data-testid="manager-request-status">
      {labels[status] || status}
    </span>
  )
}

function RepairFileButton({ source, onRepairFile, disabled }) {
  const inputRef = useRef(null)
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".js,text/javascript,application/javascript,text/plain"
        className="d-none"
        data-testid="repair-file-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) {
            onRepairFile(source, file)
          }
          event.target.value = ''
        }}
      />
      <Button
        size="sm"
        variant="outline-primary"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        data-testid="repair-source-button"
      >
        <BsUpload className="me-1" />
        Repair file
      </Button>
    </>
  )
}

function SourceCard({ state, onRetrySource, onRepairFile, onRemoveSource }) {
  const [busyAction, setBusyAction] = useState(null)
  const identity = state.identity || parseCustomChartSource(state.source)
  const isFile = identity?.kind === 'file'
  const isError = state.status === 'error'
  const isLoading = state.status === 'loading'
  const chartNames =
    state.chartSummaries?.map((chart) => chart.name || chart.id).filter(Boolean) ||
    state.chartIds ||
    []

  const runAction = async (actionName, action) => {
    setBusyAction(actionName)
    try {
      await action()
    } catch (error) {
      // The source state already records the failure and the modal/request
      // trace exposes the error. Avoid an unhandled rejection in the panel.
      console.warn('Custom source action failed', error)
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div
      className={classNames(styles.sourceCard, {
        [styles.sourceCardError]: isError,
        [styles.sourceCardReady]: state.status === 'ready',
      })}
      data-source={state.source}
      data-testid="custom-source-card"
    >
      <div className="d-flex align-items-start justify-content-between gap-3">
        <div className="min-w-0">
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <strong>{getSourceLabel(state.source)}</strong>
            <StatusPill status={state.status} />
            {isLoading && <Spinner animation="border" size="sm" />}
          </div>
          <div className={styles.sourceUrl} title={state.source} data-testid="source-string">
            {state.source}
          </div>
          <div className={styles.mono}>
            Version: {state.version || identity?.version || 'resolved on load'}
          </div>
          <div className="small text-muted">
            Charts: {chartNames.length ? chartNames.join(', ') : '—'}
          </div>
          {state.error && (
            <div className="text-danger small mt-1" data-testid="source-error">
              {state.error.message || 'Package unavailable'}
              {state.error.code ? ` (${state.error.code})` : ''}
            </div>
          )}
        </div>
        <div className="d-flex flex-column gap-1 flex-shrink-0">
          {isFile ? (
            <RepairFileButton
              source={state.source}
              onRepairFile={(source, file) =>
                runAction('repair', () => onRepairFile?.(source, file))
              }
              disabled={busyAction !== null}
            />
          ) : (
            <Button
              size="sm"
              variant="outline-primary"
              disabled={busyAction !== null || isLoading}
              onClick={() => runAction('retry', () => onRetrySource?.(state.source))}
              data-testid="retry-source-button"
            >
              {busyAction === 'retry' ? (
                <Spinner animation="border" size="sm" className="me-1" />
              ) : (
                <BsArrowRepeat className="me-1" />
              )}
              Retry
            </Button>
          )}
          <Button
            size="sm"
            variant="outline-danger"
            disabled={busyAction !== null}
            onClick={() => runAction('remove', () => onRemoveSource?.(state.source))}
            data-testid="remove-source-button"
          >
            <BsTrashFill className="me-1" />
            Remove package
          </Button>
        </div>
      </div>
    </div>
  )
}

function SourceRegistry({ sourceStates, ...actions }) {
  const sources = Object.values(sourceStates || {}).sort((a, b) => {
    const rank = (state) => (state.status === 'error' ? 0 : state.status === 'partial' ? 1 : 2)
    return rank(a) - rank(b) || a.source.localeCompare(b.source)
  })

  return (
    <section className={styles.managerSection} aria-labelledby="saved-sources-title">
      <h5 id="saved-sources-title" className="mb-2">
        Saved packages and recovery
      </h5>
      {sources.length === 0 ? (
        <p className="text-muted small mb-0">
          Approved packages will appear here with their source and version. A failed package
          can be retried, repaired, or removed independently.
        </p>
      ) : (
        sources.map((state) => <SourceCard key={state.source} state={state} {...actions} />)
      )}
    </section>
  )
}

function RequestActivity({ requests, onRetryRequest, onDismissRequest }) {
  if (!requests || requests.length === 0) {
    return null
  }
  const recent = requests.slice(-10).reverse()
  return (
    <section className={styles.managerSection} aria-labelledby="request-trace-title">
      <h5 id="request-trace-title" className="mb-2">
        Confirmation and execution trace
      </h5>
      {recent.map((request) => (
        <div key={request.id} className={styles.requestRow} data-testid="manager-request-row">
          <div className="d-flex align-items-center justify-content-between gap-2">
            <div className="min-w-0">
              <div className="small fw-semibold text-truncate">
                #{request.sequence} · {request.title}
              </div>
              <div className={`${styles.mono} text-muted text-truncate`} title={request.source}>
                {request.source || request.summary}
              </div>
            </div>
            <RequestStatusPill status={request.status} />
          </div>
          {request.error?.message && (
            <div className="text-danger small mt-1">{request.error.message}</div>
          )}
          <div className="d-flex justify-content-end gap-2 mt-1">
            {request.status === REQUEST_STATUS.FAILED && (
              <Button
                size="sm"
                variant="outline-primary"
                onClick={() => onRetryRequest?.(request.id)}
              >
                Retry
              </Button>
            )}
            {[
              REQUEST_STATUS.SUCCEEDED,
              REQUEST_STATUS.REJECTED,
              REQUEST_STATUS.FAILED,
            ].includes(request.status) && (
              <Button
                size="sm"
                variant="link"
                className="p-0"
                onClick={() => onDismissRequest?.(request.id)}
              >
                Clear
              </Button>
            )}
          </div>
        </div>
      ))}
    </section>
  )
}

function CustomChartLoaderForm({
  uploadCustomCharts,
  loadCustomChartsFromUrl,
  loadCustomChartsFromNpm,
  onClose,
  sourceStates,
  requests,
  retryCustomChartSource,
  repairCustomChartFile,
  removeCustomChartSource,
  retryCustomChartRequest,
  dismissCustomChartRequest,
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [type, setType] = useState('file')

  function handleError(error) {
    setLoading(false)
    if (error?.isAbortByUser) {
      setError(null)
      return
    }
    console.log(error)
    setError(error?.message || String(error))
  }

  function changeImportType(nextType) {
    setError(null)
    setType(nextType)
  }

  async function runImport(operation) {
    setError(null)
    setLoading(true)
    try {
      await operation()
      setLoading(false)
      onClose()
    } catch (error) {
      handleError(error)
    }
  }

  return (
    <div>
      <div className="row" style={{ minHeight: 260 }}>
        <div className="col-md-4">
          <div
            onClick={() => changeImportType('file')}
            className={classNames('d-flex align-items-center cursor-pointer', styles.loadingOption, {
              [styles.active]: type === 'file',
            })}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                changeImportType('file')
              }
            }}
          >
            <BsUpload className="w-25" />
            <h4 className="m-0 d-inline-block">Load from file</h4>
          </div>
          <div
            onClick={() => changeImportType('url')}
            className={classNames('d-flex align-items-center cursor-pointer', styles.loadingOption, {
              [styles.active]: type === 'url',
            })}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                changeImportType('url')
              }
            }}
          >
            <BsCloud className="w-25" />
            <h4 className="m-0 d-inline-block">Import from URL</h4>
          </div>
          <div
            onClick={() => changeImportType('npm')}
            className={classNames('d-flex align-items-center cursor-pointer', styles.loadingOption, {
              [styles.active]: type === 'npm',
            })}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                changeImportType('npm')
              }
            }}
          >
            <BsCloud className="w-25" />
            <h4 className="m-0 d-inline-block">Import from NPM</h4>
          </div>
        </div>
        <div className="col-md-8">
          {type === 'npm' && (
            <LoadFromString
              loading={loading}
              load={(pkg) => runImport(() => loadCustomChartsFromNpm(pkg))}
              key="npm"
              placeholder="Load UMD or AMD JS File from NPM (name@version supported)"
            />
          )}
          {type === 'url' && (
            <LoadFromString
              loading={loading}
              load={(url) => runImport(() => loadCustomChartsFromUrl(url))}
              key="url"
              placeholder="Load UMD or AMD JS File from URL"
            />
          )}
          {type === 'file' && (
            <LoadFromFile
              loading={loading}
              load={(file) => runImport(() => uploadCustomCharts(file))}
              key="file"
            />
          )}
          {error && (
            <div className="alert alert-danger mt-2 mb-0" role="alert" data-testid="loader-error">
              Error during custom chart import: {error}
            </div>
          )}
        </div>
      </div>

      <SourceRegistry
        sourceStates={sourceStates}
        onRetrySource={retryCustomChartSource}
        onRepairFile={repairCustomChartFile}
        onRemoveSource={removeCustomChartSource}
      />

      <RequestActivity
        requests={requests}
        onRetryRequest={retryCustomChartRequest}
        onDismissRequest={dismissCustomChartRequest}
      />
    </div>
  )
}

function CustomChartLoader({ isOpen, onClose, ...props }) {
  return (
    <Modal
      show={isOpen}
      onHide={onClose}
      backdrop="static"
      centered
      size="lg"
      aria-labelledby="contained-modal-title-vcenter"
      className="raw-modal"
      contentClassName="bg-white"
    >
      <Modal.Header closeButton>
        <Modal.Title>Custom chart manager</Modal.Title>
      </Modal.Header>

      <Modal.Body className={styles.modalBody}>
        <CustomChartLoaderForm onClose={onClose} {...props} />
      </Modal.Body>
      <Modal.Footer>
        <div className="text-center w-100">
          Do you want to know how to create a custom chart?{' '}
          <a href="https://rawgraphs.io" target="_blank" rel="noreferrer">
            Check our documentation
          </a>
        </div>
      </Modal.Footer>
    </Modal>
  )
}

export default memo(CustomChartLoader)
