import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { API_PREFIX, makeApiHandler } from '../lib/api.js'
import { emptyDoc, writeTree } from '../lib/store.js'

function fakeResponse() {
  const out = { status: 0, headers: null, body: '' }
  return {
    out,
    writeHead(status, headers) { out.status = status; out.headers = headers },
    end(body) { out.body = body ?? '' },
  }
}

async function withHome(run) {
  const home = await mkdtemp(join(tmpdir(), 'tt-api-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    return await run(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

const handler = makeApiHandler()

test('GET 会话返回树 JSON', async () => {
  await withHome(async () => {
    await writeTree({ ...emptyDoc('s1'), nodes: [{ id: 't1', parentId: null, title: '问' }], trunkCursor: 't1' })
    const res = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s1` }, res)
    assert.equal(res.out.status, 200)
    const body = JSON.parse(res.out.body)
    assert.equal(body.nodes.length, 1)
    assert.equal(body.trunkCursor, 't1')
  })
})

test('不是 GET 就 405', async () => {
  const res = fakeResponse()
  await handler({ method: 'POST', url: `${API_PREFIX}/session/s1` }, res)
  assert.equal(res.out.status, 405)
})

test('别的路径 404', async () => {
  const res = fakeResponse()
  await handler({ method: 'GET', url: `${API_PREFIX}/nope` }, res)
  assert.equal(res.out.status, 404)
})

test('没写过的会话返回空树而不是 404', async () => {
  await withHome(async () => {
    const res = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/never-seen` }, res)
    assert.equal(res.out.status, 200)
    assert.deepEqual(JSON.parse(res.out.body).nodes, [])
  })
})

test('坏掉的编码 400', async () => {
  const res = fakeResponse()
  await handler({ method: 'GET', url: `${API_PREFIX}/session/%E0%A4%A` }, res)
  assert.equal(res.out.status, 400)
})
