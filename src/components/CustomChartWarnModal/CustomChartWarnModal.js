import { Button, Modal, Spinner } from 'react-bootstrap'
import {
  REQUEST_STATUS,
  getSourceLabel,
  parseCustomChartSource,
} from '../../customCharts/sourceModel'

const STATUS_TEXT = {
  [REQUEST_STATUS.PENDING]: 'Awaiting confirmation',
  [REQUEST_STATUS.EXECUTING]: 'Executing package',
  [REQUEST_STATUS.SUCCEEDED]: 'Loaded',
  [REQUEST_STATUS.REJECTED]: 'Rejected',
  [REQUEST_STATUS.FAILED]: 'Failed',
}

function StatusBadge({ status }) {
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
    <span className={`badge bg-${variant} text-wrap`} data-testid="custom-request-status">
      {STATUS_TEXT[status] || status}
    </span>
  )
}

function RequestTrail({ requests }) {
  if (!requests || requests.length === 0) {
    return null
  }
  const recent = requests.slice(-8).reverse()
  return (
    <div className="mt-3">
      <h6 className="text-muted text-uppercase small mb-2">Request trace</h6>
      <div className="d-flex flex-column gap-1">
        {recent.map((request) => {
          const identity = request.source ? parseCustomChartSource(request.source) : null
          const label =
            request.kind === 'project'
              ? request.summary || 'Project chart'
              : getSourceLabel(identity || request.source || request.summary)
          return (
            <div
              key={request.id}
              className="d-flex align-items-center justify-content-between gap-2 border rounded px-2 py-1"
              data-request-id={request.id}
            >
              <div className="min-w-0">
                <div className="small fw-semibold text-truncate">
                  #{request.sequence} · {request.title}
                </div>
                <div className="small text-muted text-truncate" title={request.source || label}>
                  {request.source || label}
                </div>
              </div>
              <StatusBadge status={request.status} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function SourceDetails({ request }) {
  const identity = request.source ? parseCustomChartSource(request.source) : null
  const sourceLabel = getSourceLabel(identity || request.source || request.summary)
  const version = request.version || identity?.version || null
  return (
    <div className="border rounded p-3 bg-light">
      <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
        <strong className="text-break">{request.title}</strong>
        <StatusBadge status={request.status} />
      </div>
      <dl className="row mb-0 small">
        <dt className="col-3 text-muted">Source</dt>
        <dd className="col-9 mb-1 text-break" data-testid="custom-request-source">
          {request.source || request.summary}
        </dd>
        <dt className="col-3 text-muted">Version</dt>
        <dd className="col-9 mb-1 text-break" data-testid="custom-request-version">
          {version || 'Version resolved from package'}
        </dd>
        {request.chartId && (
          <>
            <dt className="col-3 text-muted">Chart</dt>
            <dd className="col-9 mb-1 text-break">{request.chartId}</dd>
          </>
        )}
        {request.description && request.description !== request.source && (
          <>
            <dt className="col-3 text-muted">Package</dt>
            <dd className="col-9 mb-0 text-break">{request.description}</dd>
          </>
        )}
      </dl>
      {sourceLabel && sourceLabel !== request.source && (
        <div className="small text-muted mt-1">{sourceLabel}</div>
      )}
    </div>
  )
}

export default function CustomChartWarnModal({
  request,
  requests = [],
  onConfirm,
  onAbort,
  onRetry,
  onDismiss,
}) {
  const visible = Boolean(request)
  const isPending = request?.status === REQUEST_STATUS.PENDING
  const isExecuting = request?.status === REQUEST_STATUS.EXECUTING
  const isFailed = request?.status === REQUEST_STATUS.FAILED

  const handleHide = () => {
    if (!request) {
      return
    }
    if (isPending) {
      onAbort?.(request.id)
    } else if (isFailed) {
      onDismiss?.(request.id)
    }
  }

  return (
    <Modal
      show={visible}
      onHide={handleHide}
      backdrop="static"
      centered
      aria-labelledby="custom-chart-confirm-title"
      className="raw-modal"
      contentClassName="border"
      data-testid="custom-chart-confirm-modal"
    >
      <Modal.Header closeButton={!isExecuting} closeLabel="Close confirmation">
        <Modal.Title id="custom-chart-confirm-title">
          {isFailed ? 'Custom chart load failed' : 'Load custom chart?'}
        </Modal.Title>
      </Modal.Header>

      <Modal.Body>
        {request && <SourceDetails request={request} />}

        {isPending && (
          <p className="mt-3 mb-0">
            You are about to execute third-party JavaScript. Continue only if you trust this
            source and version. Each source request is tracked separately; rejecting this
            request leaves the next queued source available.
          </p>
        )}

        {isExecuting && (
          <div className="d-flex align-items-center gap-2 mt-3" role="status">
            <Spinner animation="border" size="sm" />
            <span>Loading and executing the requested chart package…</span>
          </div>
        )}

        {isFailed && request.error && (
          <div className="alert alert-danger mt-3 mb-0" role="alert" data-testid="custom-request-error">
            <strong>Could not complete this source.</strong>{' '}
            {request.error.message || 'Unknown loading error'}
            {request.error.code ? <div className="small mt-1">Code: {request.error.code}</div> : null}
            <div className="small mt-1">
              You can retry this source or remove its saved package from Custom chart management
              without affecting other restored charts.
            </div>
          </div>
        )}

        <RequestTrail requests={requests} />
      </Modal.Body>

      <Modal.Footer className="d-flex justify-content-between gap-2">
        <div>
          {isPending && (
            <Button variant="light" onClick={() => onAbort?.(request.id)} data-testid="custom-request-reject">
              Don&apos;t execute
            </Button>
          )}
          {isFailed && (
            <Button variant="light" onClick={() => onDismiss?.(request.id)} data-testid="custom-request-close">
              Close
            </Button>
          )}
        </div>
        <div className="d-flex gap-2">
          {isExecuting && (
            <Button variant="primary" disabled>
              <Spinner animation="border" size="sm" className="me-2" />
              Executing
            </Button>
          )}
          {isPending && (
            <Button variant="primary" onClick={() => onConfirm?.(request.id)} data-testid="custom-request-confirm">
              Continue
            </Button>
          )}
          {isFailed && (
            <Button variant="primary" onClick={() => onRetry?.(request.id)} data-testid="custom-request-retry">
              Retry source
            </Button>
          )}
        </div>
      </Modal.Footer>
    </Modal>
  )
}
