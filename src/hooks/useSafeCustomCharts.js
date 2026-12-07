import { useCallback, useMemo, useRef, useState } from 'react'
import useCustomCharts from './useCustomCharts'
import './chart-types'
import {
  REQUEST_STATUS,
  UserAbortError,
  createRequestId,
  parseCustomChartSource,
  serializeErrorInfo,
  summarizeChartResult,
} from '../customCharts/sourceModel'

// NOTE: FUTURE PLACE 2 RAW APPROVED CHARTS FROM USERS <3
// At this point we can mark some npm accounts or special cdn hosts to have secure
// and quality raw charts ... so we can then skip the security advisor.

const HOSTS_WHITELIST = ['localhost']
const MAX_RETAINED_REQUESTS = 50

/**
 * @param {URL} url
 */
function isUrlAllowed(url) {
  return HOSTS_WHITELIST.includes(url.hostname)
}

/**
 * @param {string} name
 */
function isNpmPkgAllowed() {
  return false
}

function legacyConfirmView(request) {
  if (!request) {
    return null
  }
  const value =
    request.kind === 'project' && request.value?.projectChart
      ? request.value.projectChart
      : request.value
  return {
    requestId: request.id,
    type: request.type,
    kind: request.kind,
    value,
    source: request.source,
    status: request.status,
  }
}

/**
 * Serializes all custom-chart confirmation requests. Each source gets a stable
 * request id, a promise settled exactly once, and a durable in-memory status
 * trail (pending -> rejected / executing -> succeeded / failed).
 *
 * @returns {[CustomChartContract[], object]}
 */
export default function useSafeCustomCharts() {
  const [customCharts, unsafeActions] = useCustomCharts()
  const {
    uploadCustomCharts: unsafeUploadCustomCharts,
    loadCustomChartsFromNpm: unsafeLoadCustomChartsFromNpm,
    loadCustomChartsFromUrl: unsafeLoadCustomChartsFromUrl,
    importCustomChartFromProject: unsafeImportCustomChartFromProject,
    ...managerActions
  } = unsafeActions

  const [requests, setRequests] = useState([])
  const requestsRef = useRef(requests)
  requestsRef.current = requests
  const controllersRef = useRef(new Map())
  const sequenceRef = useRef(0)
  const actionsRef = useRef({
    unsafeUploadCustomCharts,
    unsafeLoadCustomChartsFromNpm,
    unsafeLoadCustomChartsFromUrl,
    unsafeImportCustomChartFromProject,
  })
  actionsRef.current = {
    unsafeUploadCustomCharts,
    unsafeLoadCustomChartsFromNpm,
    unsafeLoadCustomChartsFromUrl,
    unsafeImportCustomChartFromProject,
  }

  const updateRequest = useCallback((id, patch) => {
    setRequests((previous) =>
      previous.map((request) =>
        request.id === id
          ? { ...request, ...patch, updatedAt: Date.now() }
          : request
      )
    )
  }, [])

  const enqueueRequest = useCallback((draft) => {
    const id = createRequestId('ccconfirm')
    sequenceRef.current += 1
    const now = Date.now()
    const request = {
      id,
      sequence: sequenceRef.current,
      status: REQUEST_STATUS.PENDING,
      attempts: 0,
      error: null,
      resultSummary: null,
      createdAt: now,
      updatedAt: now,
      ...draft,
    }

    setRequests((previous) => [
      ...previous.slice(-(MAX_RETAINED_REQUESTS - 1)),
      request,
    ])

    return new Promise((resolve, reject) => {
      controllersRef.current.set(id, { resolve, reject })
    })
  }, [])

  const executeRequest = useCallback(
    async (id) => {
      const request = requestsRef.current.find((item) => item.id === id)
      if (!request) {
        return null
      }
      if (
        request.status === REQUEST_STATUS.EXECUTING &&
        request.attempts > 0
      ) {
        return null
      }

      updateRequest(id, {
        status: REQUEST_STATUS.EXECUTING,
        attempts: request.attempts + 1,
        error: null,
      })

      const actions = actionsRef.current
      try {
        let result
        if (request.kind === 'file') {
          result = await actions.unsafeUploadCustomCharts(request.value)
        } else if (request.kind === 'url') {
          result = await actions.unsafeLoadCustomChartsFromUrl(request.value)
        } else if (request.kind === 'npm') {
          result = await actions.unsafeLoadCustomChartsFromNpm(request.value)
        } else if (request.kind === 'project') {
          result = await actions.unsafeImportCustomChartFromProject(
            request.value.projectChart,
            request.value.projectCustomChart
          )
        } else {
          throw new Error(`Unknown custom chart request kind: ${request.kind}`)
        }

        const summary = summarizeChartResult(result)
        const firstChart = Array.isArray(result) ? result[0] : result
        updateRequest(id, {
          status: REQUEST_STATUS.SUCCEEDED,
          resultSummary: summary,
          source: firstChart?.rawCustomChart?.source || request.source,
          version: firstChart?.rawCustomChart?.version || request.version || null,
          error: null,
        })
        controllersRef.current.get(id)?.resolve(result)
        controllersRef.current.delete(id)
        return result
      } catch (error) {
        const errorInfo = serializeErrorInfo(error)
        updateRequest(id, {
          status: REQUEST_STATUS.FAILED,
          error: errorInfo,
        })
        controllersRef.current.get(id)?.reject(error)
        controllersRef.current.delete(id)
        return null
      }
    },
    [updateRequest]
  )

  const rejectRequest = useCallback((id, reason = new UserAbortError()) => {
    const request = requestsRef.current.find((item) => item.id === id)
    if (!request || request.status !== REQUEST_STATUS.PENDING) {
      return
    }
    updateRequest(id, {
      status: REQUEST_STATUS.REJECTED,
      error: null,
    })
    controllersRef.current.get(id)?.reject(reason)
    controllersRef.current.delete(id)
  }, [updateRequest])

  const dismissCustomChartRequest = useCallback(
    (id) => {
      const request = requestsRef.current.find((item) => item.id === id)
      if (request?.status === REQUEST_STATUS.PENDING) {
        rejectRequest(id)
      }
      controllersRef.current.delete(id)
      setRequests((previous) => previous.filter((item) => item.id !== id))
    },
    [rejectRequest]
  )

  const clearFinishedRequests = useCallback(() => {
    setRequests((previous) =>
      previous.filter((request) =>
        [REQUEST_STATUS.PENDING, REQUEST_STATUS.EXECUTING].includes(request.status)
      )
    )
  }, [])

  const pendingRequests = useMemo(
    () => requests.filter((request) => request.status === REQUEST_STATUS.PENDING),
    [requests]
  )
  const executingRequest = useMemo(
    () => requests.find((request) => request.status === REQUEST_STATUS.EXECUTING) || null,
    [requests]
  )
  const latestFailedRequest = useMemo(() => {
    for (let index = requests.length - 1; index >= 0; index -= 1) {
      if (requests[index].status === REQUEST_STATUS.FAILED) {
        return requests[index]
      }
    }
    return null
  }, [requests])

  // The modal works through the queue in submission order. A failed execution
  // stays visible until retried/dismissed, but newly submitted pending items
  // always take the confirmation stage.
  const activeRequest = pendingRequests[0] || executingRequest || latestFailedRequest

  const confirmCustomChartRequest = useCallback(
    (id = activeRequest?.id) => {
      if (!id) {
        return Promise.resolve(null)
      }
      const request = requestsRef.current.find((item) => item.id === id)
      if (!request || request.status !== REQUEST_STATUS.PENDING) {
        return Promise.resolve(null)
      }
      return executeRequest(id)
    },
    [activeRequest?.id, executeRequest]
  )

  const abortCustomChartRequest = useCallback(
    (id = activeRequest?.id) => {
      if (id) {
        rejectRequest(id)
      }
    },
    [activeRequest?.id, rejectRequest]
  )

  const retryCustomChartRequest = useCallback(
    (id) => executeRequest(id),
    [executeRequest]
  )

  const loadCustomChartsFromUrl = useCallback(
    (url) => {
      let parsedUrl
      try {
        parsedUrl = new URL(url)
      } catch (_error) {
        return Promise.resolve([])
      }
      const value = String(parsedUrl)
      if (isUrlAllowed(parsedUrl)) {
        return unsafeLoadCustomChartsFromUrl(value)
      }
      return enqueueRequest({
        type: 'url',
        kind: 'url',
        value,
        source: `url:${value}`,
        title: 'Import chart from URL',
        summary: value,
        description: value,
      })
    },
    [enqueueRequest, unsafeLoadCustomChartsFromUrl]
  )

  const loadCustomChartsFromNpm = useCallback(
    (inputName) => {
      const name = String(inputName || '').trim().replace(/^npm:/, '')
      if (name === '') {
        return Promise.resolve(undefined)
      }
      if (isNpmPkgAllowed(name)) {
        return unsafeLoadCustomChartsFromNpm(name)
      }
      return enqueueRequest({
        type: 'npm',
        kind: 'npm',
        value: name,
        source: `npm:${name}`,
        title: 'Import chart from NPM',
        summary: name,
        description: parseCustomChartSource(`npm:${name}`)?.versionLabel || name,
      })
    },
    [enqueueRequest, unsafeLoadCustomChartsFromNpm]
  )

  const uploadCustomCharts = useCallback(
    (file) => {
      if (!file) {
        return Promise.resolve([])
      }
      return enqueueRequest({
        type: 'file',
        kind: 'file',
        value: file,
        source: `file:${file.name || 'selected-package'}`,
        title: 'Load chart from file',
        summary: file.name,
        description:
          typeof file.size === 'number'
            ? `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB`
            : file.name,
        fileName: file.name,
      })
    },
    [enqueueRequest]
  )

  const importCustomChartFromProject = useCallback(
    (projectChart, projectCustomChart = null) => {
      const source =
        projectChart?.rawCustomChart?.source || projectCustomChart?.source || null
      const identity = source ? parseCustomChartSource(source) : null

      let askConfirm = false
      if (identity?.kind === 'url') {
        try {
          askConfirm = !isUrlAllowed(new URL(identity.url))
        } catch (_error) {
          askConfirm = true
        }
      } else if (identity?.kind === 'npm') {
        askConfirm = !isNpmPkgAllowed(identity.name)
      } else if (identity?.kind === 'file' || !source) {
        askConfirm = true
      }

      if (!askConfirm) {
        return unsafeImportCustomChartFromProject(projectChart, projectCustomChart)
      }

      return enqueueRequest({
        type: 'project',
        kind: 'project',
        value: { projectChart, projectCustomChart },
        source,
        title: 'Restore custom chart from project',
        summary:
          projectChart?.metadata?.name ||
          projectChart?.metadata?.id ||
          source ||
          'Saved project chart',
        description: source || 'Project includes a custom chart package',
        chartId: projectChart?.metadata?.id || null,
      })
    },
    [enqueueRequest, unsafeImportCustomChartFromProject]
  )

  const confirmCustomChartLoad = useCallback(() => {
    return confirmCustomChartRequest()
  }, [confirmCustomChartRequest])

  const abortCustomChartLoad = useCallback(() => {
    abortCustomChartRequest()
  }, [abortCustomChartRequest])

  return [
    customCharts,
    {
      requests,
      confirmationRequests: requests,
      pendingCustomChartRequests: pendingRequests,
      activeCustomChartRequest: activeRequest,
      toConfirmCustomChart: legacyConfirmView(activeRequest),
      confirmCustomChartRequest,
      abortCustomChartRequest,
      retryCustomChartRequest,
      dismissCustomChartRequest: dismissCustomChartRequest,
      clearFinishedRequests,
      abortCustomChartLoad,
      confirmCustomChartLoad,
      uploadCustomCharts,
      loadCustomChartsFromUrl,
      loadCustomChartsFromNpm,
      importCustomChartFromProject,
      ...managerActions,
    },
  ]
}
