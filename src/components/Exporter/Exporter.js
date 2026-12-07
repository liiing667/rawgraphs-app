import React, { useCallback, useEffect, useRef, useState } from 'react'
import { InputGroup, DropdownButton, Dropdown } from 'react-bootstrap'
import { onChartExported } from '../../gaEvents'
import { getRawVizJobId } from '../../jobs/jobIds'
import {
  ExportCancelledError,
  cancelExportJob,
  canvasToBlob,
  createExportJob,
  createSvgBlob,
  createSvgSnapshot,
  downloadExportUrl,
  finishExportJob,
  isExportCancelled,
  loadChartImage,
  releaseExportUrl,
  throwIfExportCancelled,
  trackExportUrl,
  waitForExportResources,
} from '../../jobs/exportJobUtils'

const IMAGE_FORMATS = {
  png: 'image/png',
  jpg: 'image/jpeg',
}

function isProjectFormat(format) {
  return format === 'rawgraphs'
}

export default function Exporter({ rawViz, exportProject, previewStatus }) {
  const [currentFormat, setCurrentFormat] = useState('svg')
  const [currentFile, setCurrentFile] = useState('viz')
  const [status, setStatus] = useState({ type: 'idle', message: '' })
  const [activeJobCount, setActiveJobCount] = useState(0)

  const activeJobsRef = useRef(new Map())
  const mountedRef = useRef(true)

  const previewState = previewStatus && previewStatus.state
  const previewReady = previewState ? previewState === 'ready' : Boolean(rawViz)
  const previewJobId = previewStatus && previewStatus.jobId
  const rawVizJobId = getRawVizJobId(rawViz)
  // A status from one version must never be combined with a rawViz from
  // another one. When either side does not expose a job id (old custom
  // charts may freeze their result), fall back to the ready flag.
  const previewMatchesJob =
    !previewJobId || !rawVizJobId || previewJobId === rawVizJobId
  const canExport = Boolean(rawViz) && previewReady && previewMatchesJob

  const updateStatus = useCallback((nextStatus) => {
    if (mountedRef.current) {
      setStatus(nextStatus)
    }
  }, [])

  const syncActiveJobCount = useCallback(() => {
    if (mountedRef.current) {
      setActiveJobCount(activeJobsRef.current.size)
    }
  }, [])

  const registerJob = useCallback(
    (job) => {
      activeJobsRef.current.set(job.id, job)
      syncActiveJobCount()
    },
    [syncActiveJobCount]
  )

  const unregisterJob = useCallback(
    (job) => {
      activeJobsRef.current.delete(job.id)
      syncActiveJobCount()
    },
    [syncActiveJobCount]
  )

  const cancelActiveJobs = useCallback(() => {
    const jobs = Array.from(activeJobsRef.current.values())
    jobs.forEach((job) => cancelExportJob(job))
    activeJobsRef.current.clear()
    syncActiveJobCount()
    updateStatus({
      type: 'cancelled',
      message: 'Export cancelled. Resources released — you can retry.',
    })
  }, [syncActiveJobCount, updateStatus])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      activeJobsRef.current.forEach((job) => cancelExportJob(job))
      activeJobsRef.current.clear()
    }
  }, [])

  const reportJobFinished = useCallback(
    (job, nextStatus) => {
      unregisterJob(job)
      const remaining = activeJobsRef.current.size
      if (remaining > 0) {
        updateStatus({
          type: 'exporting',
          message: `${remaining} export${remaining === 1 ? '' : 's'} running…`,
        })
      } else {
        updateStatus(nextStatus)
      }
    },
    [unregisterJob, updateStatus]
  )

  const reportJobFailure = useCallback(
    (job, err) => {
      const cancelled =
        isExportCancelled(job) || err instanceof ExportCancelledError
      if (cancelled) {
        reportJobFinished(job, {
          type: 'cancelled',
          message: 'Export cancelled. Resources released — you can retry.',
        })
      } else {
        reportJobFinished(job, {
          type: 'error',
          message: `Export failed (${job.id}): ${err.message}. The preview and mapping are still editable.`,
        })
      }
    },
    [reportJobFinished]
  )

  const runSvgExport = useCallback(
    async (job) => {
      try {
        updateStatus({
          type: 'exporting',
          message: `Preparing SVG export (${job.id})…`,
        })
        await waitForExportResources(job)
        throwIfExportCancelled(job)

        const blob = createSvgBlob(job.snapshot)
        const urlApi = job.urlApi
        if (!urlApi || typeof urlApi.createObjectURL !== 'function') {
          throw new Error('Object URLs are not supported in this browser')
        }
        const url = trackExportUrl(job, urlApi.createObjectURL(blob))
        throwIfExportCancelled(job)

        downloadExportUrl(url, job.filename)
        finishExportJob(job, true)
        if (job.metadata) {
          onChartExported(job.metadata, job.format)
        }
        reportJobFinished(job, {
          type: 'success',
          message: `Downloaded ${job.filename} (${job.id}).`,
        })
      } catch (err) {
        finishExportJob(job, false)
        reportJobFailure(job, err)
      }
    },
    [reportJobFailure, reportJobFinished, updateStatus]
  )

  const runImageExport = useCallback(
    async (job, imageFormat) => {
      const svgUrlApi = job.urlApi
      let svgUrl
      try {
        updateStatus({
          type: 'exporting',
          message: `Rendering ${job.format.toUpperCase()} (${job.id})…`,
        })
        await waitForExportResources(job)
        throwIfExportCancelled(job)

        if (!svgUrlApi || typeof svgUrlApi.createObjectURL !== 'function') {
          throw new Error('Object URLs are not supported in this browser')
        }
        const svgBlob = createSvgBlob(job.snapshot)
        svgUrl = trackExportUrl(job, svgUrlApi.createObjectURL(svgBlob))
        throwIfExportCancelled(job)

        const img = await loadChartImage(job, svgUrl)
        throwIfExportCancelled(job)
        if (typeof img.decode === 'function') {
          try {
            await img.decode()
          } catch (err) {
            // Some browsers reject decode() for valid SVG images; the load
            // event above already guarantees the image can be drawn.
          }
        }
        throwIfExportCancelled(job)

        const canvas = document.createElement('canvas')
        // Use the dimensions measured from the selected preview, not from
        // whatever is currently on screen.
        canvas.width = job.snapshot.width
        canvas.height = job.snapshot.height
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          throw new Error('Unable to create an image canvas')
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

        const outputBlob = await canvasToBlob(canvas, imageFormat)
        throwIfExportCancelled(job)
        const outputUrl = trackExportUrl(
          job,
          svgUrlApi.createObjectURL(outputBlob)
        )

        downloadExportUrl(outputUrl, job.filename)
        finishExportJob(job, true)
        if (job.metadata) {
          onChartExported(job.metadata, job.format)
        }
        reportJobFinished(job, {
          type: 'success',
          message: `Downloaded ${job.filename} (${job.id}), ${canvas.width}×${canvas.height}px.`,
        })
      } catch (err) {
        finishExportJob(job, false)
        reportJobFailure(job, err)
      } finally {
        if (svgUrl) {
          releaseExportUrl(job, svgUrl)
        }
      }
    },
    [reportJobFailure, reportJobFinished, updateStatus]
  )

  const runProjectExport = useCallback(
    async (job, projectPromise) => {
      try {
        updateStatus({
          type: 'exporting',
          message: `Serializing project (${job.id})…`,
        })
        const project = await projectPromise
        throwIfExportCancelled(job)

        const blob = new Blob([JSON.stringify(project)], {
          type: 'application/json',
        })
        const urlApi = job.urlApi
        if (!urlApi || typeof urlApi.createObjectURL !== 'function') {
          throw new Error('Object URLs are not supported in this browser')
        }
        const url = trackExportUrl(job, urlApi.createObjectURL(blob))
        throwIfExportCancelled(job)

        downloadExportUrl(url, job.filename)
        finishExportJob(job, true)
        if (job.metadata) {
          onChartExported(job.metadata, 'rawgraphs')
        }
        reportJobFinished(job, {
          type: 'success',
          message: `Downloaded ${job.filename} (${job.id}).`,
        })
      } catch (err) {
        finishExportJob(job, false)
        reportJobFailure(job, err)
      }
    },
    [reportJobFailure, reportJobFinished, updateStatus]
  )

  const downloadViz = useCallback(() => {
    const format = currentFormat
    const filename = `${currentFile || 'viz'}.${format}`

    if (!canExport) {
      updateStatus({
        type: 'blocked',
        message: previewMatchesJob
          ? previewReady
            ? 'The chart is still being rendered. Download will be available when it is ready.'
            : 'Waiting for the current preview before downloading (the previous preview is not reused).'
          : 'The preview and its confirmed render job do not match. Wait for the newest render before downloading.',
      })
      return
    }

    let snapshot
    if (!isProjectFormat(format)) {
      try {
        // Lock the selected version synchronously. Any later edit will not
        // affect this export job.
        snapshot = createSvgSnapshot(rawViz)
      } catch (err) {
        updateStatus({
          type: 'error',
          message: `Cannot export this preview: ${err.message}`,
        })
        return
      }
    } else {
      snapshot = {
        width: undefined,
        height: undefined,
        metadata:
          rawViz && rawViz._chartImplementation
            ? rawViz._chartImplementation.metadata
            : undefined,
      }
    }

    if (isProjectFormat(format)) {
      const job = createExportJob({
        format,
        filename,
        snapshot,
        metadata: snapshot.metadata,
      })
      registerJob(job)
      // Invoke the serializer while the current project state is still the
      // one selected by the user; the promise is part of the locked job.
      let projectPromise
      try {
        projectPromise = Promise.resolve(exportProject())
      } catch (err) {
        projectPromise = Promise.reject(err)
      }
      runProjectExport(job, projectPromise)
      return
    }

    const job = createExportJob({
      format,
      filename,
      snapshot,
      metadata: snapshot.metadata,
    })
    registerJob(job)

    if (format === 'svg') {
      runSvgExport(job)
    } else if (IMAGE_FORMATS[format]) {
      runImageExport(job, IMAGE_FORMATS[format])
    }
  }, [
    canExport,
    currentFile,
    currentFormat,
    exportProject,
    previewMatchesJob,
    previewReady,
    rawViz,
    registerJob,
    runImageExport,
    runProjectExport,
    runSvgExport,
    updateStatus,
  ])

  const exportFormats = ['svg', 'png', 'jpg', 'rawgraphs']
  const downloadTitle = canExport
    ? 'Download the currently confirmed preview'
    : 'Wait until the current preview has finished rendering'

  return (
    <div className="row">
      <div className="col col-sm-3">
        <InputGroup className="mb-3 raw-input-group">
          <input
            type="text"
            className="form-control text-field"
            value={currentFile}
            onChange={(e) => setCurrentFile(e.target.value)}
          ></input>
          <DropdownButton
            as={InputGroup.Append}
            title={`.${currentFormat}`}
            id="input-group-dropdown-1"
            className="raw-dropdown"
          >
            {exportFormats.map((d) => {
              return (
                <Dropdown.Item key={d} onClick={() => setCurrentFormat(d)}>
                  .{d}
                </Dropdown.Item>
              )
            })}
          </DropdownButton>
        </InputGroup>
      </div>

      <div className="col col-sm-2">
        <button
          className="btn btn-primary btn-block raw-btn"
          onClick={downloadViz}
          disabled={!canExport}
          title={downloadTitle}
          aria-busy={activeJobCount > 0}
        >
          Download
        </button>
      </div>
      {activeJobCount > 0 && (
        <div className="col col-sm-2">
          <button
            className="btn btn-outline-secondary btn-block raw-btn"
            onClick={cancelActiveJobs}
          >
            Cancel
          </button>
        </div>
      )}
      {status.message && (
        <div className="col-12">
          <p
            className="mb-0 small"
            role="status"
            data-export-status={status.type}
            data-export-active={activeJobCount}
          >
            {status.message}
          </p>
        </div>
      )}
    </div>
  )
}
