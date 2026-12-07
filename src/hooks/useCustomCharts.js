import { useCallback, useEffect, useRef, useState } from 'react'
import find from 'lodash/find'
import './chart-types'
import {
  CustomChartSourceError,
  groupStoredChartEntries,
  mergeChartEntriesForLoadedCharts,
  parseCustomChartSource,
  pinSourceVersion,
  serializeErrorInfo,
} from '../customCharts/sourceModel'
import {
  decorateChartsWithSource,
  getFileSourcePackage,
  hashFile,
  loadChartsForSource,
  putFileSourcePackage,
  readStoredChartEntries,
  revokeChartObjectUrl,
  writeStoredChartEntries,
} from '../customCharts/storage'
import { requireRawChartsFromUrl, NPM_CDN } from './rawRequire'

/**
 * @param {CustomChartContract[]} prevCharts
 * @param {CustomChartContract[]} newChartsToInject
 * @returns {[CustomChartContract[], CustomChartContract[]]}
 */
function getNextCustomChartsAndReleased(prevCharts, newChartsToInject) {
  const newIds = newChartsToInject.map((c) => c.metadata.id)
  const releasedCustomCharts = []
  const nextCustomCharts = prevCharts.filter((prevChart) => {
    const shouldBeReleased = newIds.includes(prevChart.metadata.id)
    if (shouldBeReleased) {
      releasedCustomCharts.push(prevChart)
    }
    return !shouldBeReleased
  })
  return [nextCustomCharts.concat(newChartsToInject), releasedCustomCharts]
}

function makeSourceState(source, patch = {}) {
  const identity = parseCustomChartSource(source)
  return {
    source,
    identity,
    status: 'loading',
    chartIds: [],
    recoveredIds: [],
    chartSummaries: [],
    version: identity?.version || null,
    error: null,
    updatedAt: Date.now(),
    ...patch,
  }
}

function chartSummary(chart) {
  return {
    id: chart?.metadata?.id,
    name: chart?.metadata?.name,
    version: chart?.rawCustomChart?.version || chart?.metadata?.version || null,
  }
}

/**
 * This hook handles custom user charts and their persistent source registry.
 *
 * Every source has a stable descriptor:
 *  - `file:<sha3-512>`: exact file bytes in Cache Storage; the hash is the version
 *  - `url:<https-url>`: a UMD/AMD package URL, optionally with a version query
 *  - `npm:<name>[@version]`: a package spec resolved through the npm CDN
 *
 * Recovery loads each source independently. One unavailable package is kept as
 * an error source and never prevents other saved charts from being restored.
 *
 * @param {{ storage?: boolean }} [options]
 */
export default function useCustomCharts({ storage = true } = {}) {
  const [storedEntries, setStoredEntries] = useState(() =>
    storage ? readStoredChartEntries() : []
  )
  const [customCharts, setCustomCharts] = useState([])
  const [sourceStates, setSourceStates] = useState({})
  const entriesRef = useRef(storedEntries)
  entriesRef.current = storedEntries

  const patchSourceState = useCallback((source, patch) => {
    setSourceStates((previous) => ({
      ...previous,
      [source]: makeSourceState(source, { ...previous[source], ...patch }),
    }))
  }, [])

  const persistEntries = useCallback(
    async (nextEntries) => {
      const normalized = mergeChartEntriesForLoadedCharts([], nextEntries, null, {
        mode: 'replace',
      })
      entriesRef.current = normalized
      setStoredEntries(normalized)
      if (storage) {
        await writeStoredChartEntries(normalized)
      }
      return normalized
    },
    [storage]
  )

  const commitLoadedCharts = useCallback(
    async ({
      source,
      charts,
      incomingEntries = charts.map((chart) => ({
        id: chart.metadata.id,
        source,
        version: chart.rawCustomChart?.version || null,
      })),
      mode = 'add',
      replaceWholeSource = true,
    }) => {
      setCustomCharts((previousCharts) => {
        if (mode === 'replace') {
          previousCharts.forEach(revokeChartObjectUrl)
          return charts
        }
        const [nextCharts, released] = getNextCustomChartsAndReleased(
          previousCharts,
          charts
        )
        released.forEach(revokeChartObjectUrl)
        return nextCharts
      })

      const nextEntries = mergeChartEntriesForLoadedCharts(
        entriesRef.current,
        incomingEntries,
        source,
        { mode, replaceWholeSource }
      )
      await persistEntries(nextEntries)

      patchSourceState(source, {
        status: 'ready',
        error: null,
        chartIds: incomingEntries.map((entry) => entry.id),
        recoveredIds: incomingEntries.map((entry) => entry.id),
        chartSummaries: charts.map(chartSummary),
        version:
          charts[0]?.rawCustomChart?.version ||
          parseCustomChartSource(source)?.version ||
          null,
      })
    },
    [patchSourceState, persistEntries]
  )

  // Restore saved sources one by one. A failure in one source is captured in
  // sourceStates and does not reject the whole recovery pass.
  useEffect(() => {
    if (!storage) {
      return undefined
    }

    let cancelled = false
    const recoveryStartedAt = Date.now()
    const entries = readStoredChartEntries()
    entriesRef.current = entries
    setStoredEntries(entries)

    const groups = groupStoredChartEntries(entries)
    setSourceStates(
      Object.fromEntries(
        groups.map((group) => [
          group.source,
          makeSourceState(group.source, { chartIds: group.chartIds }),
        ])
      )
    )

    async function recover() {
      const results = await Promise.all(
        groups.map(async (group) => {
          try {
            const loaded = await loadChartsForSource(group.source)
            const decorated = decorateChartsWithSource(loaded, group.source)
            const recovered = group.entries
              .map((entry) => decorated.find((chart) => chart.metadata.id === entry.id))
              .filter(Boolean)

            const missingIds = group.chartIds.filter(
              (id) => !recovered.some((chart) => chart.metadata.id === id)
            )
            const state = makeSourceState(group.source, {
              status: missingIds.length > 0 ? 'partial' : 'ready',
              chartIds: group.chartIds,
              recoveredIds: recovered.map((chart) => chart.metadata.id),
              missingIds,
              chartSummaries: decorated.map(chartSummary),
              version: loaded.version,
              error:
                missingIds.length > 0
                  ? serializeErrorInfo(
                      new CustomChartSourceError(
                        `Chart(s) ${missingIds.join(', ')} were not exported by this package`,
                        { code: 'SAVED_CHART_MISSING' }
                      )
                    )
                  : null,
            })
            return { source: group.source, charts: recovered, state }
          } catch (error) {
            return {
              source: group.source,
              charts: [],
              state: makeSourceState(group.source, {
                status: 'error',
                chartIds: group.chartIds,
                recoveredIds: [],
                error: serializeErrorInfo(error),
              }),
            }
          }
        })
      )

      if (cancelled) {
        return
      }

      // Never let the initial recovery pass overwrite charts/sources that a
      // user added, retried, repaired, or removed while recovery was in flight.
      const currentEntries = entriesRef.current
      const isStillReferenced = (chart) =>
        currentEntries.some(
          (entry) =>
            entry.id === chart.metadata.id && entry.source === chart.rawCustomChart.source
        )
      const restoredCharts = []
      const seenChartKeys = new Set()
      results.forEach((result) => {
        result.charts.forEach((chart) => {
          const key = `${chart.metadata.id}::${chart.rawCustomChart.source}`
          if (!seenChartKeys.has(key) && isStillReferenced(chart)) {
            seenChartKeys.add(key)
            restoredCharts.push(chart)
          }
        })
      })
      setCustomCharts((previousCharts) => {
        const mergedById = new Map()
        restoredCharts.forEach((chart) => mergedById.set(chart.metadata.id, chart))
        previousCharts.forEach((chart) => mergedById.set(chart.metadata.id, chart))
        return Array.from(mergedById.values())
      })
      setSourceStates((previousStates) => {
        const nextStates = { ...previousStates }
        const currentSources = new Set(currentEntries.map((entry) => entry.source))
        results.forEach((result) => {
          if (!currentSources.has(result.source)) {
            return
          }
          const currentState = previousStates[result.source]
          const changedDuringRecovery =
            currentState && currentState.updatedAt >= recoveryStartedAt &&
            currentState.status !== 'loading'
          if (!changedDuringRecovery) {
            nextStates[result.source] = result.state
          }
        })
        return nextStates
      })
    }

    recover()
    return () => {
      cancelled = true
    }
  }, [storage])

  const loadCustomChartsFromUrlAsSource = useCallback(
    async (source, explicitUrl = null) => {
      let loaded
      if (explicitUrl) {
        const charts = await requireRawChartsFromUrl(explicitUrl)
        if (charts.length === 0) {
          throw new CustomChartSourceError('The package did not export any RAWGraphs chart', {
            code: 'NO_CHARTS_EXPORTED',
          })
        }
        const identity = parseCustomChartSource(source)
        loaded = {
          identity,
          url: explicitUrl,
          charts,
          version: charts.map((c) => c.metadata?.version).find(Boolean) || identity?.version || null,
        }
      } else {
        loaded = await loadChartsForSource(source)
      }

      const charts = decorateChartsWithSource(loaded, source)
      await commitLoadedCharts({ source, charts })
      return charts
    },
    [commitLoadedCharts]
  )

  const loadCustomChartsFromUrl = useCallback(
    async (url) => {
      const source = `url:${url}`
      return loadCustomChartsFromUrlAsSource(source, url)
    },
    [loadCustomChartsFromUrlAsSource]
  )

  const loadCustomChartsFromNpm = useCallback(
    async (name) => {
      const normalizedName = String(name || '').trim().replace(/^npm:/, '')
      const source = `npm:${normalizedName}`
      const url = NPM_CDN + normalizedName
      return loadCustomChartsFromUrlAsSource(source, url)
    },
    [loadCustomChartsFromUrlAsSource]
  )

  const uploadCustomCharts = useCallback(
    async (file, mode = 'add') => {
      if (!file) {
        return []
      }

      const fileHash = await hashFile(file)
      const source = `file:${fileHash}`
      const objectUrl = URL.createObjectURL(file)
      let loadedCharts
      try {
        loadedCharts = await requireRawChartsFromUrl(objectUrl)
      } catch (error) {
        URL.revokeObjectURL(objectUrl)
        throw new CustomChartSourceError(
          `The local package ${file.name} could not be loaded or executed`,
          { code: 'PACKAGE_EXECUTION_FAILED', cause: error }
        )
      }
      if (loadedCharts.length === 0) {
        URL.revokeObjectURL(objectUrl)
        throw new CustomChartSourceError(
          `The local package ${file.name} did not export any RAWGraphs chart`,
          { code: 'NO_CHARTS_EXPORTED' }
        )
      }

      const charts = loadedCharts.map((chart) => ({
        ...chart,
        rawCustomChart: {
          source,
          url: objectUrl,
          version: `sha3-512:${fileHash}`,
          sourceKind: 'file',
          sourceVersion: `sha3-512:${fileHash}`,
          fileName: file.name,
        },
      }))

      if (storage) {
        await putFileSourcePackage(fileHash, file)
      }

      const incomingEntries = charts.map((chart) => ({
        id: chart.metadata.id,
        source,
        version: chart.rawCustomChart.version,
        addedAt: Date.now(),
      }))

      setCustomCharts((previousCharts) => {
        if (mode === 'replace') {
          previousCharts.forEach(revokeChartObjectUrl)
          return charts
        }
        const [nextCharts, released] = getNextCustomChartsAndReleased(previousCharts, charts)
        released.forEach(revokeChartObjectUrl)
        return nextCharts
      })

      const nextEntries = mergeChartEntriesForLoadedCharts(
        entriesRef.current,
        incomingEntries,
        source,
        { mode, replaceWholeSource: true }
      )
      await persistEntries(nextEntries)

      patchSourceState(source, {
        status: 'ready',
        error: null,
        chartIds: incomingEntries.map((entry) => entry.id),
        recoveredIds: incomingEntries.map((entry) => entry.id),
        chartSummaries: charts.map(chartSummary),
        version: `sha3-512:${fileHash}`,
      })

      return charts
    },
    [patchSourceState, persistEntries, storage]
  )

  const importCustomChartFromProject = useCallback(
    async (projectChart, projectCustomChart = null) => {
      const projectRaw = projectChart?.rawCustomChart || {}
      const source = projectRaw.source || projectCustomChart?.source
      const content = projectRaw.content ?? projectCustomChart?.content ?? null
      const explicitVersion =
        projectRaw.version ||
        projectCustomChart?.version ||
        projectCustomChart?.sourceVersion ||
        null

      if (!source) {
        throw new CustomChartSourceError('Project does not contain a custom chart source', {
          code: 'PROJECT_CUSTOM_SOURCE_MISSING',
        })
      }

      // A project may record a concrete resolved version for a previously
      // floating npm/URL source. Restore that exact version instead of moving
      // to whatever "latest" resolves to now.
      const sourceWithPinnedVersion = pinSourceVersion(source, explicitVersion)
      const restoredSource = sourceWithPinnedVersion
      const identity = parseCustomChartSource(restoredSource)
      let loadResult

      if (identity?.kind === 'file') {
        const fileHash = identity.hash
        if (content) {
          const fileObject = new File([content], `${fileHash || 'custom-chart'}.js`, {
            type: 'application/javascript',
          })
          const objectUrl = URL.createObjectURL(fileObject)
          try {
            const charts = await requireRawChartsFromUrl(objectUrl)
            if (charts.length === 0) {
              throw new CustomChartSourceError('Project file package exports no charts', {
                code: 'NO_CHARTS_EXPORTED',
              })
            }
            loadResult = {
              identity,
              url: objectUrl,
              charts,
              version: explicitVersion || `sha3-512:${fileHash}`,
            }
          } catch (error) {
            URL.revokeObjectURL(objectUrl)
            throw error
          }
          if (storage) {
            await putFileSourcePackage(fileHash, fileObject)
          }
        } else {
          loadResult = await loadChartsForSource(source)
        }
      } else {
        loadResult = await loadChartsForSource(restoredSource)
      }

      const decorated = decorateChartsWithSource(loadResult, restoredSource)
      let newChart = find(
        decorated,
        (chart) => chart.metadata.id === projectChart.metadata.id
      )
      if (!newChart) {
        throw new CustomChartSourceError(
          `Can't find chart ${projectChart.metadata.id} from ${restoredSource}`,
          { code: 'PROJECT_CHART_NOT_FOUND' }
        )
      }

      newChart = {
        ...newChart,
        rawCustomChart: {
          ...newChart.rawCustomChart,
          version:
            explicitVersion ||
            newChart.rawCustomChart.version ||
            identity?.version ||
            null,
        },
      }

      await commitLoadedCharts({
        source: restoredSource,
        charts: [newChart],
        incomingEntries: [
          {
            id: newChart.metadata.id,
            source: restoredSource,
            version: newChart.rawCustomChart.version,
            addedAt: Date.now(),
          },
        ],
        replaceWholeSource: false,
      })

      return newChart
    },
    [commitLoadedCharts, storage]
  )

  const removeCustomChart = useCallback(
    async (chart) => {
      const source = chart?.rawCustomChart?.source
      const matchesChart = (c) =>
        c.metadata.id === chart.metadata.id && (!source || c.rawCustomChart?.source === source)
      customCharts.filter(matchesChart).forEach(revokeChartObjectUrl)

      const nextCustomCharts = customCharts.filter((c) => !matchesChart(c))
      setCustomCharts(nextCustomCharts)

      const nextEntries = entriesRef.current.filter(
        (entry) =>
          !(entry.id === chart.metadata.id && (!source || entry.source === source))
      )
      await persistEntries(nextEntries)

      if (source && !nextEntries.some((entry) => entry.source === source)) {
        setSourceStates((previous) => {
          const next = { ...previous }
          delete next[source]
          return next
        })
      }
      return nextCustomCharts
    },
    [customCharts, persistEntries]
  )

  const removeCustomChartSource = useCallback(
    async (source) => {
      const sourceCharts = customCharts.filter((c) => c.rawCustomChart?.source === source)
      sourceCharts.forEach(revokeChartObjectUrl)
      const nextCustomCharts = customCharts.filter(
        (c) => c.rawCustomChart?.source !== source
      )
      setCustomCharts(nextCustomCharts)

      const nextEntries = entriesRef.current.filter((entry) => entry.source !== source)
      await persistEntries(nextEntries)
      setSourceStates((previous) => {
        const next = { ...previous }
        delete next[source]
        return next
      })
      return nextCustomCharts
    },
    [customCharts, persistEntries]
  )

  const retryCustomChartSource = useCallback(
    async (source) => {
      patchSourceState(source, { status: 'loading', error: null })
      try {
        const loaded = await loadChartsForSource(source)
        const charts = decorateChartsWithSource(loaded, source)
        const group = groupStoredChartEntries(entriesRef.current).find(
          (group) => group.source === source
        )
        const expectedIds = group?.chartIds || charts.map((chart) => chart.metadata.id)
        const recovered = expectedIds
          .map((id) => charts.find((chart) => chart.metadata.id === id))
          .filter(Boolean)
        const effectiveCharts = recovered.length > 0 ? recovered : charts
        const incomingEntries = effectiveCharts.map((chart) => ({
          id: chart.metadata.id,
          source,
          version: chart.rawCustomChart.version,
        }))

        setCustomCharts((previous) => {
          const [next, released] = getNextCustomChartsAndReleased(previous, effectiveCharts)
          released.forEach(revokeChartObjectUrl)
          return next
        })

        const nextEntries = mergeChartEntriesForLoadedCharts(
          entriesRef.current,
          incomingEntries,
          source,
          { replaceWholeSource: true }
        )
        await persistEntries(nextEntries)

        const missingIds = expectedIds.filter(
          (id) => !effectiveCharts.some((chart) => chart.metadata.id === id)
        )
        patchSourceState(source, {
          status: missingIds.length > 0 ? 'partial' : 'ready',
          error:
            missingIds.length > 0
              ? serializeErrorInfo(
                  new CustomChartSourceError(
                    `Chart(s) ${missingIds.join(', ')} were not exported by this package`,
                    { code: 'SAVED_CHART_MISSING' }
                  )
                )
              : null,
          chartIds: expectedIds,
          recoveredIds: effectiveCharts.map((chart) => chart.metadata.id),
          missingIds,
          chartSummaries: effectiveCharts.map(chartSummary),
          version: loaded.version,
        })
        return effectiveCharts
      } catch (error) {
        patchSourceState(source, {
          status: 'error',
          error: serializeErrorInfo(error),
        })
        throw error
      }
    },
    [patchSourceState, persistEntries]
  )

  const repairCustomChartFile = useCallback(
    async (source, file) => {
      const identity = parseCustomChartSource(source)
      if (identity?.kind !== 'file') {
        return retryCustomChartSource(source)
      }

      const fileHash = await hashFile(file)
      if (fileHash === identity.hash) {
        if (storage) {
          await putFileSourcePackage(fileHash, file)
        }
        return retryCustomChartSource(source)
      }

      // A repaired package may be a new content version. Load it through the
      // normal source path; chart IDs migrate references and the old failed
      // source/cache entry is reclaimed when no reference remains.
      return uploadCustomCharts(file, 'add')
    },
    [retryCustomChartSource, uploadCustomCharts, storage]
  )

  const exportCustomChart = useCallback(async (chart) => {
    if (!chart.rawCustomChart) {
      return null
    }
    const { source } = chart.rawCustomChart
    const identity = parseCustomChartSource(source)
    const version = chart.rawCustomChart.version || identity?.version || null
    const exportedSource = pinSourceVersion(source, version)
    const exported = {
      source: exportedSource,
      version,
      sourceVersion: version,
      sourceKind: identity?.kind || null,
      chartId: chart.metadata?.id || null,
    }

    if (identity?.kind === 'file') {
      const result = await getFileSourcePackage(identity.hash)
      if (!result) {
        throw new CustomChartSourceError(
          `File not found in local package cache: ${identity.hash}`,
          { code: 'FILE_PACKAGE_MISSING' }
        )
      }
      exported.content = await result.text()
    }

    return exported
  }, [])

  return [
    customCharts,
    {
      storedEntries,
      sourceStates,
      uploadCustomCharts,
      removeCustomChart,
      removeCustomChartSource,
      retryCustomChartSource,
      repairCustomChartFile,
      loadCustomChartsFromUrl,
      loadCustomChartsFromNpm,
      exportCustomChart,
      importCustomChartFromProject,
    },
  ]
}
