import { sha3_512 } from 'js-sha3'
import { requireRawChartsFromUrl } from '../hooks/rawRequire'
import {
  CUSTOM_CHART_CACHE_NAME,
  CUSTOM_CHART_STORAGE_KEY,
  CustomChartSourceError,
  normalizeStoredChartEntries,
  parseCustomChartSource,
} from './sourceModel'

export function readStoredChartEntries() {
  try {
    const raw = window.localStorage.getItem(CUSTOM_CHART_STORAGE_KEY)
    if (!raw) {
      return []
    }
    return normalizeStoredChartEntries(JSON.parse(raw))
  } catch (error) {
    console.warn('Unable to read saved custom charts', error)
    return []
  }
}

export async function openCustomChartCache() {
  if (!('caches' in window)) {
    throw new CustomChartSourceError('Browser Cache Storage is unavailable', {
      code: 'CACHE_UNAVAILABLE',
    })
  }
  return window.caches.open(CUSTOM_CHART_CACHE_NAME)
}

export function hashFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (event) => {
      try {
        resolve(sha3_512(event.target.result))
      } catch (error) {
        reject(error)
      }
    }
    reader.onerror = () => reject(reader.error || new Error('Unable to read file'))
    reader.readAsArrayBuffer(file)
  })
}

export async function putFileSourcePackage(hash, file) {
  const cache = await openCustomChartCache()
  await cache.put(
    `/${hash}`,
    new Response(file, {
      headers: {
        'Content-Type': file.type || 'application/javascript; charset=utf-8',
      },
    })
  )
}

export async function getFileSourcePackage(hash) {
  const cache = await openCustomChartCache()
  return cache.match(`/${hash}`)
}

export async function deleteFileSourcePackage(hash) {
  const cache = await openCustomChartCache()
  return cache.delete(`/${hash}`)
}

function cacheKeyPath(requestOrUrl) {
  try {
    const url =
      typeof requestOrUrl === 'string'
        ? new URL(requestOrUrl, window.location.origin)
        : new URL(requestOrUrl.url, window.location.origin)
    return url.pathname
  } catch (_error) {
    return null
  }
}

/**
 * Remove file packages whose exact content hash is no longer referenced by
 * the persisted registry. URL/NPM sources are remote and are not owned here.
 */
export async function reconcileFileCache(entries) {
  if (!('caches' in window)) {
    return
  }
  const cache = await openCustomChartCache()
  const desiredKeys = new Set(
    normalizeStoredChartEntries(entries)
      .map((entry) => parseCustomChartSource(entry.source))
      .filter((identity) => identity?.kind === 'file' && identity.valid)
      .map((identity) => identity.cacheKey)
  )
  const keys = await cache.keys()
  await Promise.all(
    keys.map(async (key) => {
      const path = cacheKeyPath(key)
      if (path && !desiredKeys.has(path)) {
        await cache.delete(key)
      }
    })
  )
}

export async function writeStoredChartEntries(entries) {
  const normalized = normalizeStoredChartEntries(entries)
  window.localStorage.setItem(
    CUSTOM_CHART_STORAGE_KEY,
    JSON.stringify(normalized)
  )
  await reconcileFileCache(normalized)
  return normalized
}

function toSourceError(error, identity, code, message) {
  if (error instanceof CustomChartSourceError) {
    return error
  }
  return new CustomChartSourceError(
    message || `Could not load chart package from ${identity?.source || 'source'}`,
    { code, cause: error }
  )
}

/**
 * Load and execute one source. File sources are read from Cache Storage using
 * the exact content hash embedded in `file:<sha3-512>`. Remote sources use
 * their version-aware URL/NPM spec.
 */
export async function loadChartsForSource(source) {
  const identity = parseCustomChartSource(source)
  if (!identity || !identity.valid) {
    throw new CustomChartSourceError(
      `Invalid custom chart source: ${source || '(empty)'}`,
      { code: 'INVALID_SOURCE' }
    )
  }

  let url
  let objectUrl = null

  if (identity.kind === 'file') {
    let response
    try {
      response = await getFileSourcePackage(identity.hash)
    } catch (error) {
      throw toSourceError(error, identity, 'CACHE_READ_FAILED')
    }
    if (!response) {
      throw new CustomChartSourceError(
        `Saved file package is unavailable in the local cache (${identity.versionLabel})`,
        { code: 'FILE_PACKAGE_MISSING' }
      )
    }
    const blob = await response.blob()
    objectUrl = URL.createObjectURL(blob)
    url = objectUrl
  } else if (identity.kind === 'url') {
    url = identity.url
  } else if (identity.kind === 'npm') {
    url = identity.loadUrl
  } else {
    throw new CustomChartSourceError(`Unsupported source kind: ${identity.kind}`, {
      code: 'UNSUPPORTED_SOURCE_KIND',
    })
  }

  let charts
  try {
    charts = await requireRawChartsFromUrl(url)
  } catch (error) {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl)
    }
    throw toSourceError(
      error,
      identity,
      'PACKAGE_EXECUTION_FAILED',
      `The chart package from ${identity.key} could not be loaded or executed`
    )
  }

  if (!Array.isArray(charts) || charts.length === 0) {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl)
    }
    throw new CustomChartSourceError(
      `The package at ${identity.key} did not export any RAWGraphs chart`,
      { code: 'NO_CHARTS_EXPORTED' }
    )
  }

  const packageVersion =
    charts
      .map((chart) => chart?.metadata?.version || chart?.metadata?.packageVersion)
      .find(Boolean) || null

  // The source descriptor is the version authority for immutable content hashes
  // and explicitly pinned npm/URL versions. Package metadata is still retained
  // as packageVersion for display/traceability.
  const authoritativeVersion =
    identity.kind === 'file' ||
    (identity.kind === 'npm' && identity.hasExplicitVersion) ||
    (identity.kind === 'url' && identity.version)
      ? identity.version
      : packageVersion || identity.version

  return {
    identity,
    url,
    objectUrl,
    charts,
    version: authoritativeVersion || null,
    packageVersion,
  }
}

export function decorateChartsWithSource(loadResult, source) {
  const { identity, url, version, charts } = loadResult
  return charts.map((chart) => ({
    ...chart,
    rawCustomChart: {
      source,
      url,
      version: version || identity?.version || null,
      packageVersion: loadResult.packageVersion || chart?.metadata?.version || null,
      sourceKind: identity?.kind || parseCustomChartSource(source)?.kind || null,
      sourceVersion: version || identity?.version || null,
    },
  }))
}

export function revokeChartObjectUrl(chart) {
  const url = chart?.rawCustomChart?.url
  if (typeof url === 'string' && url.startsWith('blob:')) {
    URL.revokeObjectURL(url)
  }
}
