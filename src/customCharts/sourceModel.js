export const CUSTOM_CHART_STORAGE_KEY = 'rawCustomCharts'
export const CUSTOM_CHART_CACHE_NAME = 'rawCustomCharts'
export const CUSTOM_CHART_SCHEMA_VERSION = 2
export const DEFAULT_NPM_CDN = 'https://cdn.jsdelivr.net/npm/'

export const SOURCE_STATUS = {
  LOADING: 'loading',
  READY: 'ready',
  PARTIAL: 'partial',
  ERROR: 'error',
  REMOVED: 'removed',
}

export const REQUEST_STATUS = {
  PENDING: 'pending',
  EXECUTING: 'executing',
  SUCCEEDED: 'succeeded',
  REJECTED: 'rejected',
  FAILED: 'failed',
}

export class CustomChartSourceError extends Error {
  constructor(message, { code = 'CUSTOM_CHART_SOURCE_ERROR', cause = null } = {}) {
    super(message)
    this.name = 'CustomChartSourceError'
    this.code = code
    if (cause) {
      this.cause = cause
    }
  }
}

export class UserAbortError extends Error {
  constructor(message = 'Custom chart load was rejected by the user') {
    super(message)
    this.name = 'UserAbortError'
    this.isAbortByUser = true
    this.code = 'USER_ABORTED'
  }
}

export function createRequestId(prefix = 'ccreq') {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 10)}`
}

function safeUrl(value) {
  try {
    return new URL(value)
  } catch (_error) {
    return null
  }
}

function parseNpmSpec(locator) {
  const spec = locator.trim()
  let name = spec
  let version = null

  // Scoped packages look like @scope/name[@version]. The last '@' is the
  // version separator only when it follows the package name's slash.
  const lastAtIndex = spec.lastIndexOf('@')
  const slashIndex = spec.lastIndexOf('/')
  if (lastAtIndex > 0 && lastAtIndex > slashIndex) {
    name = spec.slice(0, lastAtIndex)
    version = spec.slice(lastAtIndex + 1)
  }

  if (!name || name === '@' || !/^(@[\w.-]+\/)?[\w.-]+$/.test(name)) {
    return { valid: false, spec, name: null, version: null }
  }

  return {
    valid: true,
    spec,
    name,
    version: version || 'latest',
    hasExplicitVersion: Boolean(version),
    loadUrl: `${DEFAULT_NPM_CDN}${spec}`,
  }
}

/**
 * Parse the stable source descriptor used by storage and project files.
 *
 * Source strings intentionally retain the user-provided locator where possible.
 * The returned `key` is the identity used by the registry and cache, while
 * `version` is the concrete package/content version that should be restored.
 *
 * @param {string} source
 * @returns {object | null}
 */
export function parseCustomChartSource(source) {
  if (typeof source !== 'string') {
    return null
  }

  const normalizedSource = source.trim()
  const separatorIndex = normalizedSource.indexOf(':')
  if (separatorIndex <= 0) {
    return null
  }

  const kind = normalizedSource.slice(0, separatorIndex)
  const locator = normalizedSource.slice(separatorIndex + 1).trim()
  if (!locator) {
    return {
      kind,
      source: normalizedSource,
      key: normalizedSource,
      valid: false,
      errorCode: 'EMPTY_SOURCE_LOCATOR',
    }
  }

  if (kind === 'file') {
    const hash = locator.startsWith('/') ? locator.slice(1) : locator
    return {
      kind,
      source: `file:${hash}`,
      key: `file:${hash}`,
      locator: hash,
      hash,
      version: `sha3-512:${hash}`,
      versionLabel: hash.slice(0, 12),
      cacheKey: `/${hash}`,
      valid: /^[a-f0-9]+$/i.test(hash),
      errorCode: /^[a-f0-9]+$/i.test(hash) ? null : 'INVALID_FILE_HASH',
    }
  }

  if (kind === 'url') {
    const url = safeUrl(locator)
    if (!url || !/^https?:$/.test(url.protocol)) {
      return {
        kind,
        source: normalizedSource,
        key: normalizedSource,
        locator,
        valid: false,
        errorCode: 'INVALID_URL_SOURCE',
      }
    }

    const version =
      url.searchParams.get('chartVersion') ||
      url.searchParams.get('version') ||
      url.searchParams.get('v') ||
      null
    const pathName = url.pathname.replace(/\/+$/, '')
    const versionLabel =
      version || decodeURIComponent(pathName.split('/').filter(Boolean).pop() || url.hostname)

    return {
      kind,
      source: `url:${url.toString()}`,
      key: `url:${url.toString()}`,
      locator: url.toString(),
      url: url.toString(),
      version,
      versionLabel,
      valid: true,
    }
  }

  if (kind === 'npm') {
    const npm = parseNpmSpec(locator)
    return {
      kind,
      source: `npm:${npm.spec}`,
      key: `npm:${npm.spec}`,
      ...npm,
      version: npm.version,
      versionLabel: `${npm.name}@${npm.version}`,
    }
  }

  return {
    kind,
    source: normalizedSource,
    key: normalizedSource,
    locator,
    valid: false,
    errorCode: 'UNSUPPORTED_SOURCE_KIND',
  }
}

export function getSourceLabel(sourceOrIdentity) {
  const identity =
    typeof sourceOrIdentity === 'string'
      ? parseCustomChartSource(sourceOrIdentity)
      : sourceOrIdentity
  if (!identity) {
    return 'Unknown custom chart source'
  }
  if (identity.kind === 'file') {
    return `Local package ${identity.versionLabel || identity.hash?.slice(0, 12) || ''}`.trim()
  }
  if (identity.kind === 'npm') {
    return identity.versionLabel || identity.source
  }
  if (identity.kind === 'url') {
    return identity.version || identity.url || identity.source
  }
  return identity.source || 'Custom chart source'
}

export function getSourceVersion(source, chart = null) {
  const identity = parseCustomChartSource(source)
  const chartVersion =
    chart?.metadata?.version ||
    chart?.metadata?.packageVersion ||
    chart?.rawCustomChart?.version ||
    null
  return chartVersion || identity?.version || null
}

/**
 * Pin a floating source to a concrete resolved version. Explicit source
 * versions (file hashes and `npm:name@version`) are never rewritten.
 */
export function pinSourceVersion(source, version) {
  const identity = parseCustomChartSource(source)
  if (!identity || !version || version === 'latest' || version === 'unknown') {
    return source
  }
  if (identity.kind === 'npm' && !identity.hasExplicitVersion && identity.name) {
    return `npm:${identity.name}@${version}`
  }
  if (identity.kind === 'url' && !identity.version && identity.url) {
    try {
      const url = new URL(identity.url)
      url.searchParams.set('chartVersion', String(version))
      return `url:${url.toString()}`
    } catch (_error) {
      return source
    }
  }
  return source
}

/**
 * Normalize both the legacy `[{ id, source }]` storage and newer records that
 * carry an explicit version.
 *
 * @param {unknown} raw
 * @returns {Array<{id:string, source:string, version:string|null, addedAt?:number}>}
 */
export function normalizeStoredChartEntries(raw) {
  const list = Array.isArray(raw)
    ? raw
    : raw && Array.isArray(raw.charts)
    ? raw.charts
    : []
  const seen = new Set()
  const entries = []

  list.forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      return
    }
    const record = /** @type {Record<string, any>} */ (item)
    const source =
      typeof record.source === 'string'
        ? record.source
        : record.rawCustomChart?.source
    const id = record.id || record.chartId || record.metadata?.id
    if (!source || id === undefined || id === null || id === '') {
      return
    }

    const normalizedSource = parseCustomChartSource(source)?.source || source
    const entry = {
      id: String(id),
      source: normalizedSource,
      version:
        record.version ||
        record.sourceVersion ||
        parseCustomChartSource(normalizedSource)?.version ||
        null,
    }
    if (typeof record.addedAt === 'number') {
      entry.addedAt = record.addedAt
    }
    const dedupeKey = `${entry.id}::${entry.source}`
    if (seen.has(dedupeKey)) {
      return
    }
    seen.add(dedupeKey)
    entries.push(entry)
  })

  return entries
}

export function groupStoredChartEntries(entries) {
  const groups = new Map()
  normalizeStoredChartEntries(entries).forEach((entry) => {
    if (!groups.has(entry.source)) {
      groups.set(entry.source, {
        source: entry.source,
        identity: parseCustomChartSource(entry.source),
        entries: [],
        chartIds: [],
      })
    }
    const group = groups.get(entry.source)
    group.entries.push(entry)
    if (!group.chartIds.includes(entry.id)) {
      group.chartIds.push(entry.id)
    }
  })
  return Array.from(groups.values())
}

export function dedupeChartEntries(entries) {
  const seen = new Set()
  return normalizeStoredChartEntries(entries).filter((entry) => {
    const key = `${entry.id}::${entry.source}`
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

/**
 * Merge newly loaded chart references into the persistent registry.
 *
 * When a whole package is loaded, all references for that exact source are
 * replaced by the charts exported by the successful package. Chart IDs are
 * globally unique in the selector, so a chart ID supplied by a newer source
 * also replaces the old reference to that same chart. Project restoration
 * uses `replaceWholeSource: false` because it only imports one chart.
 */
export function mergeChartEntriesForLoadedCharts(
  previousEntries,
  incomingEntries,
  source,
  { mode = 'add', replaceWholeSource = true } = {}
) {
  const incoming = dedupeChartEntries(incomingEntries.map((entry) => ({
    ...entry,
    source: entry.source || source,
  })))

  if (mode === 'replace') {
    return incoming
  }

  const incomingIds = new Set(incoming.map((entry) => entry.id))
  let next = normalizeStoredChartEntries(previousEntries).filter(
    (entry) => !incomingIds.has(entry.id)
  )

  if (replaceWholeSource) {
    next = next.filter((entry) => entry.source !== source)
  }

  return dedupeChartEntries([...next, ...incoming])
}

export function summarizeChartResult(result) {
  if (!result) {
    return null
  }
  const charts = Array.isArray(result) ? result : [result]
  return charts.map((chart) => ({
    id: chart?.metadata?.id,
    name: chart?.metadata?.name,
    source: chart?.rawCustomChart?.source || null,
    version: chart?.rawCustomChart?.version || null,
  }))
}

export function serializeErrorInfo(error) {
  if (!error) {
    return null
  }
  if (typeof error === 'string') {
    return { message: error, code: 'UNKNOWN_ERROR' }
  }
  return {
    name: error.name || 'Error',
    message: error.message || String(error),
    code: error.code || null,
    isAbortByUser: Boolean(error.isAbortByUser),
  }
}

export function isUserAbortError(error) {
  return Boolean(error?.isAbortByUser || error?.code === 'USER_ABORTED')
}
