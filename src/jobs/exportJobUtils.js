import { nextJobId } from './jobIds'

const SVG_BLOB_TYPE = 'image/svg+xml;charset=utf-8'

export class ExportCancelledError extends Error {
  constructor(message = 'Export cancelled') {
    super(message)
    this.name = 'ExportCancelledError'
  }
}

function getUrlApi() {
  if (typeof window !== 'undefined') {
    return window.URL || window.webkitURL
  }
  return typeof URL !== 'undefined' ? URL : null
}

function positiveNumber(value) {
  const number = typeof value === 'string' ? parseFloat(value) : Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

/**
 * Create the immutable description of an export job.
 *
 * `snapshot` is taken synchronously when the user presses "Download". Every
 * later step (font waiting, canvas rasterization, the actual file download)
 * works on that snapshot, never on the live preview node. This is what keeps
 * a download pinned to the version the user selected even when they continue
 * editing the chart while the export is running.
 */
export function createExportJob({
  format,
  filename,
  snapshot,
  metadata,
  urlApi = getUrlApi(),
}) {
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null
  return {
    id: nextJobId('export'),
    format,
    filename,
    snapshot,
    metadata,
    urlApi,
    controller,
    cancelled: false,
    urls: new Set(),
    timers: new Set(),
    cleanups: new Set(),
  }
}

export function getExportSignal(job) {
  return job.controller ? job.controller.signal : null
}

export function isExportCancelled(job) {
  return Boolean(
    job.cancelled || (job.controller && job.controller.signal.aborted)
  )
}

export function throwIfExportCancelled(job) {
  if (isExportCancelled(job)) {
    throw new ExportCancelledError(`Export ${job.id} was cancelled`)
  }
}

export function trackExportUrl(job, url) {
  job.urls.add(url)
  return url
}

export function releaseExportUrl(job, url) {
  if (!url || !job.urls.has(url)) {
    return
  }
  job.urls.delete(url)
  try {
    const urlApi = job.urlApi || getUrlApi()
    if (urlApi && typeof urlApi.revokeObjectURL === 'function') {
      // IMPORTANT: revokeObjectURL takes the string returned by
      // createObjectURL. Passing the Blob (as the old code did) is a no-op
      // and leaks the temporary URL.
      urlApi.revokeObjectURL(url)
    }
  } catch (err) {
    // Revocation is best-effort; never let cleanup mask the real error.
  }
}

export function scheduleExportUrlRelease(job, url, delay = 0) {
  if (!job.urls.has(url)) {
    return
  }
  const timer = setTimeout(() => {
    job.timers.delete(timer)
    releaseExportUrl(job, url)
  }, delay)
  job.timers.add(timer)
}

function runJobCleanups(job) {
  job.cleanups.forEach((cleanup) => {
    try {
      cleanup()
    } catch (err) {
      // ignore cleanup errors
    }
  })
  job.cleanups.clear()
}

/**
 * Release every temporary resource owned by a job. Safe to call multiple
 * times and from an unmount handler.
 */
export function releaseExportJob(job) {
  job.timers.forEach((timer) => clearTimeout(timer))
  job.timers.clear()
  runJobCleanups(job)
  Array.from(job.urls).forEach((url) => releaseExportUrl(job, url))
}

export function cancelExportJob(job) {
  if (!job || job.finished) {
    return
  }
  job.cancelled = true
  if (job.controller) {
    job.controller.abort()
  }
  releaseExportJob(job)
}

/**
 * Complete a job. Successful downloads keep their URLs alive briefly so the
 * browser has time to start reading the Blob, then release them. Failed or
 * aborted jobs release everything immediately.
 */
export function finishExportJob(job, success) {
  if (job.finished) {
    return
  }
  job.finished = true
  runJobCleanups(job)
  if (success) {
    Array.from(job.urls).forEach((url) => scheduleExportUrlRelease(job, url))
  } else {
    releaseExportJob(job)
  }
}

/**
 * Take a synchronous, immutable snapshot of the currently displayed chart.
 * The width/height are measured from the rendered SVG and are used later for
 * the raster canvas, so the image has exactly the same size as the preview.
 */
export function createSvgSnapshot(rawViz) {
  const container = rawViz && rawViz._node
  if (!container) {
    throw new Error('No rendered chart is available to export')
  }

  let svgNode = container.firstChild
  if (svgNode && svgNode.tagName && svgNode.tagName.toLowerCase() !== 'svg') {
    svgNode =
      (container.querySelector && container.querySelector('svg')) || svgNode
  }
  if (!svgNode) {
    throw new Error('The rendered chart does not contain an SVG element')
  }

  let svgString
  if (typeof XMLSerializer !== 'undefined') {
    svgString = new XMLSerializer().serializeToString(svgNode)
  } else {
    svgString = svgNode.outerHTML
  }
  if (!svgString || !svgString.includes('<svg')) {
    throw new Error('Unable to serialize the chart as SVG')
  }

  const rect =
    typeof svgNode.getBoundingClientRect === 'function'
      ? svgNode.getBoundingClientRect()
      : null
  const viewBox =
    (svgNode.getAttribute && svgNode.getAttribute('viewBox')) || ''
  const viewBoxParts = viewBox.split(/[\s,]+/).map(Number)

  const width = Math.max(
    1,
    Math.round(
      positiveNumber(svgNode.clientWidth) ||
        positiveNumber(rect && rect.width) ||
        positiveNumber(svgNode.getAttribute && svgNode.getAttribute('width')) ||
        positiveNumber(viewBoxParts[2]) ||
        positiveNumber(container.clientWidth) ||
        1
    )
  )
  const height = Math.max(
    1,
    Math.round(
      positiveNumber(svgNode.clientHeight) ||
        positiveNumber(rect && rect.height) ||
        positiveNumber(
          svgNode.getAttribute && svgNode.getAttribute('height')
        ) ||
        positiveNumber(viewBoxParts[3]) ||
        positiveNumber(container.clientHeight) ||
        1
    )
  )

  const chartImplementation = rawViz._chartImplementation
  const metadata =
    (chartImplementation && chartImplementation.metadata) || rawViz.metadata

  return {
    svgString,
    width,
    height,
    metadata,
    nodeName: svgNode.tagName ? svgNode.tagName.toLowerCase() : 'svg',
  }
}

function waitForFonts(job, timeout = 500) {
  const fonts =
    typeof document !== 'undefined' && document.fonts ? document.fonts : null
  if (!fonts || !fonts.ready) {
    return Promise.resolve()
  }

  return new Promise((resolve) => {
    let settled = false
    const signal = getExportSignal(job)

    const done = () => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (signal) {
        signal.removeEventListener('abort', done)
      }
      job.cleanups.delete(done)
      resolve()
    }

    const timer = setTimeout(done, timeout)
    job.cleanups.add(done)
    if (signal) {
      signal.addEventListener('abort', done, { once: true })
    }
    Promise.resolve(fonts.ready).then(done, done)
  })
}

/**
 * Wait until resources that can affect the rasterized output are ready.
 * Checking fonts is important because the SVG text is already serialized and
 * the browser must have the web fonts available before the Image is decoded.
 */
export async function waitForExportResources(job) {
  throwIfExportCancelled(job)
  await waitForFonts(job)
  throwIfExportCancelled(job)
}

export function downloadExportUrl(url, filename) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename || 'download'
  a.style.display = 'none'
  const parent = document.body || document.documentElement
  if (parent && parent.appendChild) {
    parent.appendChild(a)
  }
  try {
    a.click()
  } finally {
    if (a.parentNode && a.parentNode.removeChild) {
      a.parentNode.removeChild(a)
    }
  }
}

export function createSvgBlob(snapshot) {
  return new Blob([snapshot.svgString], { type: SVG_BLOB_TYPE })
}

export function loadChartImage(job, url) {
  const ImageCtor =
    typeof Image !== 'undefined'
      ? Image
      : typeof window !== 'undefined'
      ? window.Image
      : null

  return new Promise((resolve, reject) => {
    if (!ImageCtor) {
      reject(new Error('Image loading is not supported in this environment'))
      return
    }

    const img = new ImageCtor()
    const signal = getExportSignal(job)
    let settled = false

    const finish = (fn, value) => {
      if (settled) {
        return
      }
      settled = true
      img.onload = null
      img.onerror = null
      if (signal) {
        signal.removeEventListener('abort', onAbort)
      }
      job.cleanups.delete(onAbort)
      fn(value)
    }

    const onAbort = () => {
      finish(reject, new ExportCancelledError(`Export ${job.id} was cancelled`))
      try {
        img.src = ''
      } catch (err) {
        // ignore
      }
    }

    img.onload = () => finish(resolve, img)
    img.onerror = () =>
      finish(reject, new Error('Unable to rasterize the chart preview'))

    job.cleanups.add(onAbort)
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }
    img.src = url
  })
}

function dataUrlToBlob(dataUrl) {
  const parts = dataUrl.split(',')
  const mimeMatch = parts[0].match(/:(.*?);/)
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream'
  const binary = atob(parts[1] || '')
  const array = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    array[i] = binary.charCodeAt(i)
  }
  return new Blob([array], { type: mime })
}

export function canvasToBlob(canvas, format, quality) {
  return new Promise((resolve, reject) => {
    if (canvas.toBlob) {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob)
          } else {
            reject(new Error('The browser could not encode the chart image'))
          }
        },
        format,
        quality
      )
      return
    }
    try {
      resolve(dataUrlToBlob(canvas.toDataURL(format, quality)))
    } catch (err) {
      reject(err)
    }
  })
}
