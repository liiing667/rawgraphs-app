/*
 * Traceable identifiers for asynchronous render/export work.
 *
 * A single monotonically increasing sequence makes it possible to tell, from
 * logs and the UI, which job produced a particular preview or file. It also
 * gives the components a cheap token to compare against: a result is only
 * published when its token still belongs to the latest job.
 */
let sequence = 0

export function nextJobId(type = 'job') {
  sequence += 1
  return `${type}-${sequence}`
}

export function currentJobSequence() {
  return sequence
}

/*
 * Remember which render job produced a given rawViz object. The property on
 * the object is a convenient public marker, but chart implementations are
 * free to freeze their results, so a WeakMap keeps the association even when
 * the property cannot be written.
 */
const rawVizJobs = new WeakMap()

export function tagRawVizJob(rawViz, jobId) {
  if (!rawViz || typeof rawViz !== 'object' || !jobId) {
    return
  }
  rawVizJobs.set(rawViz, jobId)
  try {
    rawViz.__renderJobId = jobId
  } catch (err) {
    // Raw visualizations can be frozen by the chart implementation.
  }
}

export function getRawVizJobId(rawViz) {
  if (!rawViz) {
    return null
  }
  return rawVizJobs.get(rawViz) || rawViz.__renderJobId || null
}
