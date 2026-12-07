import React, { useCallback, useEffect, useRef } from 'react'
import { chart as rawChart } from '@rawgraphs/rawgraphs-core'
import useDebounce from '../../hooks/useDebounce'
import WarningMessage from '../WarningMessage'
import { onChartRendered } from '../../gaEvents'
import { nextJobId, tagRawVizJob } from '../../jobs/jobIds'

const ChartPreview = ({
  chart,
  dataset: data,
  dataTypes,
  mapping,
  visualOptions,
  error,
  setError,
  setRawViz,
  mappedData,
  mappingState,
  onPreviewStatus,
}) => {
  const domRef = useRef(null)
  const renderJobRef = useRef(0)
  const mountedRef = useRef(true)

  const vizOptionsDebounced = useDebounce(visualOptions, 200)

  const reportPreviewStatus = useCallback(
    (nextStatus) => {
      if (mountedRef.current && onPreviewStatus) {
        onPreviewStatus(nextStatus)
      }
    },
    [onPreviewStatus]
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      // A late render result must not be published after unmount.
      renderJobRef.current += 1
    }
  }, [])

  useEffect(() => {
    const jobId = nextJobId('render')
    const sequence = renderJobRef.current + 1
    renderJobRef.current = sequence
    let active = true
    let published = false
    const isCurrent = () =>
      active && mountedRef.current && renderJobRef.current === sequence

    const clearPreview = () => {
      const node = domRef.current
      if (node) {
        while (node.firstChild) {
          node.removeChild(node.firstChild)
        }
      }
      setRawViz(null)
    }

    const failRender = (renderError, stagingNode) => {
      if (stagingNode && stagingNode.parentNode) {
        stagingNode.parentNode.removeChild(stagingNode)
      }
      if (!isCurrent()) {
        return
      }
      const message =
        renderError && renderError.message
          ? renderError.message
          : String(renderError)
      setError({ variant: 'danger', message: 'Chart error. ' + message })
      // Keep the last successfully published preview and the editor state.
      // Downloads are disabled while the preview is in an error state, so
      // the old node can never be mistaken for the failed/new version.
      reportPreviewStatus({
        state: 'error',
        stage: 'render',
        jobId,
        error: message,
      })
    }

    // Validate required mappings even while data mapping is still running,
    // so the user gets immediate feedback and can keep editing.
    const currentlyMapped = []
    for (let variable in mapping) {
      if (
        mapping[variable] &&
        mapping[variable].ids &&
        mapping[variable].ids.length > 0
      ) {
        currentlyMapped.push(variable)
      }
    }

    let requiredVariables = chart.dimensions.filter(
      (d) => d.required && currentlyMapped.indexOf(d.id) === -1
    )

    if (requiredVariables.length > 0) {
      let errorMessage = (
        <span>
          Required chart variables: you need to map{' '}
          {requiredVariables
            .map((d, i) => (
              <span key={i} className="font-weight-bold">
                {d.name}
              </span>
            ))
            .reduce((prev, curr) => [prev, ' and ', curr])}
        </span>
      )
      setError({ variant: 'secondary', message: errorMessage })
      clearPreview()
      reportPreviewStatus({
        state: 'incomplete',
        stage: 'mapping',
        jobId,
      })
      return
    }

    // control multiple required variables
    const multivaluesVariables = chart.dimensions.filter((d) => {
      const mappedIds = mapping[d.id] && mapping[d.id].ids
      return (
        d.multiple &&
        d.required &&
        d.minValues &&
        (mappedIds ? mappedIds.length : 0) < d.minValues
      )
    })
    if (multivaluesVariables.length > 0) {
      let errorMessage = (
        <span>
          Please map{' '}
          {multivaluesVariables
            .map((d) => (
              <>
                at least <span className="font-weight-bold">{d.minValues}</span>{' '}
                dimensions on <span className="font-weight-bold">{d.name}</span>
              </>
            ))
            .reduce((prev, curr) => [prev, ' and ', curr])}
          .
        </span>
      )
      setError({ variant: 'secondary', message: errorMessage })
      clearPreview()
      reportPreviewStatus({
        state: 'incomplete',
        stage: 'mapping',
        jobId,
      })
      return
    }

    // control data-types mismatches
    for (let variable in mapping) {
      if (
        mapping[variable] &&
        mapping[variable].ids &&
        mapping[variable].ids.length > 0 &&
        !mapping[variable].isValid
      ) {
        const variableObj = chart.dimensions.find((d) => d.id === variable)
        const errorMessage = `Data-type mismatch: you can’t map ${mapping[variable].mappedType}s on ${variableObj.name}.`
        setError({ variant: 'danger', message: errorMessage })
        clearPreview()
        reportPreviewStatus({
          state: 'error',
          stage: 'mapping',
          jobId,
          error: errorMessage,
        })
        return
      }
    }

    if (mappingState === 'pending') {
      reportPreviewStatus({ state: 'pending', stage: 'mapping', jobId })
      return
    }

    if (mappingState === 'error') {
      // The mapping component already published the error details. Keep the
      // previous preview node for context, but never publish it as current.
      return
    }

    if (!mappedData) {
      clearPreview()
      reportPreviewStatus({
        state: mappingState === 'ready' ? 'error' : 'pending',
        stage: 'mapping',
        jobId,
      })
      return
    }

    // Visual options are debounced. Wait until the debounced value matches
    // the current one, otherwise a new chart/data combination could briefly
    // be rendered (and even exported) with the previous options.
    if (visualOptions !== vizOptionsDebounced) {
      reportPreviewStatus({ state: 'pending', stage: 'options', jobId })
      return
    }

    const node = domRef.current
    if (!node) {
      return
    }

    const staging = document.createElement('div')
    staging.setAttribute('data-render-job-id', jobId)
    // Render off to the side but still inside the preview container so charts
    // that measure their parent keep the same available width. Only the
    // winning job is made visible.
    staging.style.visibility = 'hidden'
    node.appendChild(staging)
    reportPreviewStatus({ state: 'pending', stage: 'render', jobId })

    const publishRender = (rawViz) => {
      if (!isCurrent()) {
        if (staging.parentNode) {
          staging.parentNode.removeChild(staging)
        }
        return
      }
      if (!rawViz) {
        failRender(
          new Error('The chart did not return a rendered SVG'),
          staging
        )
        return
      }
      Array.from(node.childNodes).forEach((child) => {
        if (child !== staging) {
          node.removeChild(child)
        }
      })
      staging.style.visibility = 'visible'
      published = true
      tagRawVizJob(rawViz, jobId)
      setRawViz(rawViz)
      setError(null)
      onChartRendered(chart.metadata)
      reportPreviewStatus({
        state: 'ready',
        stage: 'render',
        jobId,
      })
    }

    try {
      const viz = rawChart(chart, {
        data,
        mapping: mapping,
        dataTypes,
        visualOptions: vizOptionsDebounced,
      })
      const rendered = viz.renderToDOM(staging, mappedData)
      if (rendered && typeof rendered.then === 'function') {
        rendered.then(publishRender).catch((renderError) => {
          failRender(renderError, staging)
        })
      } else {
        publishRender(rendered)
      }
    } catch (renderError) {
      failRender(renderError, staging)
    }

    return () => {
      active = false
      if (!published && staging.parentNode) {
        staging.parentNode.removeChild(staging)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    visualOptions,
    vizOptionsDebounced,
    chart,
    mapping,
    data,
    dataTypes,
    mappedData,
    mappingState,
    setError,
    setRawViz,
    reportPreviewStatus,
  ])

  return (
    <div className={'col-8 col-xl-9'}>
      <div
        className={['overflow-auto', 'position-sticky'].join(' ')}
        style={{ top: 'calc(15px + var(--header-height))' }}
      >
        {error && (
          <WarningMessage variant={error.variant} message={error.message} />
        )}
        <div ref={domRef}>{/* Don't put content in this <div /> */}</div>
      </div>
    </div>
  )
}

export default React.memo(ChartPreview)
