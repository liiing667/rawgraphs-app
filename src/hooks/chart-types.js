/**
 * @typedef {{
 *  metadata: { id: string, name?: string, version?: string }
 *  rawCustomChart: {
 *    source: string
 *    url: string
 *    version?: string | null
 *    sourceVersion?: string | null
 *    sourceKind?: 'file' | 'url' | 'npm' | string
 *    content?: string | null
 *  }
 * }} CustomChartContract
 */

/**
 * @typedef {{
 *  source: string
 *  id: string
 *  version?: string | null
 * }} StoredCustomChart
 */
