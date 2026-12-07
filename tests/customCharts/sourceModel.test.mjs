import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mergeChartEntriesForLoadedCharts,
  normalizeStoredChartEntries,
  parseCustomChartSource,
  pinSourceVersion,
} from '../../src/customCharts/sourceModel.js'

test('parses file sources with content-hash versions', () => {
  const hash = 'a'.repeat(128)
  const identity = parseCustomChartSource(`file:${hash}`)
  assert.equal(identity.kind, 'file')
  assert.equal(identity.hash, hash)
  assert.equal(identity.version, `sha3-512:${hash}`)
  assert.equal(identity.cacheKey, `/${hash}`)
  assert.equal(identity.valid, true)
})

test('parses npm specs and preserves explicit versions', () => {
  const plain = parseCustomChartSource('npm:custom-chart')
  assert.equal(plain.kind, 'npm')
  assert.equal(plain.name, 'custom-chart')
  assert.equal(plain.version, 'latest')
  assert.match(plain.loadUrl, /\/custom-chart$/)

  const scoped = parseCustomChartSource('npm:@example/custom-chart@1.2.3')
  assert.equal(scoped.name, '@example/custom-chart')
  assert.equal(scoped.version, '1.2.3')
  assert.equal(scoped.source, 'npm:@example/custom-chart@1.2.3')
  assert.match(scoped.loadUrl, /@example\/custom-chart@1\.2\.3$/)
})

test('normalizes legacy stored records and explicit versions', () => {
  const entries = normalizeStoredChartEntries([
    { id: 'chart-a', source: 'file:' + 'b'.repeat(128) },
    { chartId: 'chart-b', rawCustomChart: { source: 'npm:demo@2.0.0' }, version: '2.0.0' },
    { id: 'bad' },
    null,
  ])
  assert.equal(entries.length, 2)
  assert.equal(entries[0].id, 'chart-a')
  assert.match(entries[0].version, /^sha3-512:/)
  assert.equal(entries[1].id, 'chart-b')
  assert.equal(entries[1].version, '2.0.0')
})

test('package merge replaces one source but preserves unrelated failed sources', () => {
  const previous = [
    { id: 'ok-chart', source: 'url:https://example.com/ok.js', version: null },
    { id: 'broken-chart', source: 'file:' + 'c'.repeat(128), version: null },
    { id: 'old-pkg-chart', source: 'npm:old@1.0.0', version: '1.0.0' },
  ]
  const next = mergeChartEntriesForLoadedCharts(
    previous,
    [{ id: 'old-pkg-chart', source: 'npm:old@2.0.0', version: '2.0.0' }],
    'npm:old@2.0.0'
  )
  const sources = next.map((entry) => entry.source).sort()
  assert.ok(sources.includes('url:https://example.com/ok.js'))
  assert.ok(sources.includes('file:' + 'c'.repeat(128)))
  assert.ok(sources.includes('npm:old@2.0.0'))
  assert.ok(!sources.includes('npm:old@1.0.0'))
  assert.equal(next.find((e) => e.id === 'old-pkg-chart').version, '2.0.0')
})

test('project import upserts one chart without replacing sibling source references', () => {
  const previous = [
    { id: 'project-chart', source: 'npm:same-pkg@1.0.0', version: '1.0.0' },
    { id: 'sibling-chart', source: 'npm:same-pkg@1.0.0', version: '1.0.0' },
  ]
  const next = mergeChartEntriesForLoadedCharts(
    previous,
    [{ id: 'project-chart', source: 'npm:same-pkg@1.1.0', version: '1.1.0' }],
    'npm:same-pkg@1.1.0',
    { replaceWholeSource: false }
  )
  assert.equal(next.length, 2)
  assert.equal(next.find((e) => e.id === 'project-chart').source, 'npm:same-pkg@1.1.0')
  assert.equal(next.find((e) => e.id === 'sibling-chart').source, 'npm:same-pkg@1.0.0')
})

test('pins floating remote sources to a resolved version but preserves explicit identities', () => {
  assert.equal(pinSourceVersion('npm:custom-chart', '1.2.3'), 'npm:custom-chart@1.2.3')
  assert.equal(
    pinSourceVersion('npm:@scope/custom-chart', '2.0.0-beta.1'),
    'npm:@scope/custom-chart@2.0.0-beta.1'
  )
  assert.equal(pinSourceVersion('npm:custom-chart@1.0.0', '1.2.3'), 'npm:custom-chart@1.0.0')
  assert.equal(pinSourceVersion('file:' + 'a'.repeat(128), 'sha3-512:' + 'a'.repeat(128)), `file:${'a'.repeat(128)}`)
  const pinnedUrl = pinSourceVersion('url:https://example.com/chart.js', '1.4.0')
  assert.match(pinnedUrl, /^url:https:\/\/example\.com\/chart\.js\?chartVersion=1\.4\.0$/)
  assert.equal(
    pinSourceVersion('url:https://example.com/chart.js?chartVersion=1.0.0', '2.0.0'),
    'url:https://example.com/chart.js?chartVersion=1.0.0'
  )
})
