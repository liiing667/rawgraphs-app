import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Row } from 'react-bootstrap'
import ChartOptions from '../ChartOptions'
import ChartPreview from '../ChartPreview'
import { chart as rawChart } from '@rawgraphs/rawgraphs-core'
import { mapDataInWorker } from '../../worker'
import { WEBWORKER_ACTIVE } from '../../constants'
import { nextJobId } from '../../jobs/jobIds'

const ChartPreviewWithOptions = ({
  chart,
  dataset,
  dataTypes,
  mapping,
  visualOptions,
  setVisualOptions,
  setRawViz,
  setMappingLoading,
  onPreviewStatus,
}) => {
  const [error, setError] = useState({
    variant: 'secondary',
    message: 'Required chart variables',
  })
  const [mappedData, setMappedData] = useState(null)
  const [mappingState, setMappingState] = useState('idle')
  const mappingJobRef = useRef(0)
  const mountedRef = useRef(true)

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
      // Invalidate any in-flight mapping job so a late worker result cannot
      // be published after the component goes away.
      mappingJobRef.current += 1
    }
  }, [])

  useEffect(() => {
    const jobId = nextJobId('mapping')
    const sequence = mappingJobRef.current + 1
    mappingJobRef.current = sequence
    let active = true
    const isCurrent = () => active && mappingJobRef.current === sequence

    setError(null)
    setMappingState('pending')
    setMappingLoading(true)
    reportPreviewStatus({
      state: 'pending',
      stage: 'mapping',
      jobId,
    })

    const publishMappedData = (result) => {
      if (!isCurrent()) {
        return
      }
      if (result === undefined || result === null) {
        throw new Error('The chart did not produce any mapped data')
      }
      setMappedData(result)
      setMappingState('ready')
      setMappingLoading(false)
    }

    const reportMappingError = (err) => {
      if (!isCurrent()) {
        return
      }
      const message = err && err.message ? err.message : String(err)
      setMappingState('error')
      setMappingLoading(false)
      setError((currentError) => {
        // Required-variable / data-type warnings are more actionable than a
        // generic mapper error and are produced by ChartPreview itself.
        if (currentError) {
          return currentError
        }
        return {
          variant: 'danger',
          message: `Data mapping error: ${message}`,
        }
      })
      reportPreviewStatus({
        state: 'error',
        stage: 'mapping',
        jobId,
        error: message,
      })
    }

    try {
      if (WEBWORKER_ACTIVE) {
        mapDataInWorker(
          chart.metadata.name,
          {
            data: dataset,
            mapping: mapping,
            dataTypes,
          },
          chart.rawCustomChart
        )
          .then((result) => {
            if (!isCurrent()) {
              return
            }
            try {
              publishMappedData(result)
            } catch (err) {
              reportMappingError(err)
            }
          })
          .catch(reportMappingError)
      } else {
        const viz = rawChart(chart, {
          data: dataset,
          mapping: mapping,
          dataTypes,
        })
        const vizData = viz._getVizData()
        if (!isCurrent()) {
          return
        }
        publishMappedData(vizData)
      }
    } catch (e) {
      reportMappingError(e)
    }

    return () => {
      active = false
    }
  }, [
    chart,
    mapping,
    dataTypes,
    dataset,
    reportPreviewStatus,
    setMappingLoading,
    setRawViz,
  ])

  return (
    <Row className="flex-nowrap">
      <ChartOptions
        chart={chart}
        dataset={dataset}
        mapping={mapping}
        dataTypes={dataTypes}
        visualOptions={visualOptions}
        setVisualOptions={setVisualOptions}
        error={error}
        mappedData={mappingState === 'pending' ? null : mappedData}
      />
      <ChartPreview
        chart={chart}
        dataset={dataset}
        dataTypes={dataTypes}
        mapping={mapping}
        visualOptions={visualOptions}
        error={error}
        setError={setError}
        setRawViz={setRawViz}
        mappedData={mappedData}
        mappingState={mappingState}
        onPreviewStatus={reportPreviewStatus}
      />
    </Row>
  )
}

export default ChartPreviewWithOptions
