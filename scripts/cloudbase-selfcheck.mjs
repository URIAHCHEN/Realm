import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'

const fixtureSecret = 'local-test-secret'
const originalFetch = globalThis.fetch
const members = {
  main: [{ user_id: 'admin', is_admin: true }, { user_id: 'member', is_admin: false }],
  other: [{ user_id: 'other-admin', is_admin: true }],
}
const upstreamCalls = []
globalThis.fetch = async (input, init) => {
  const url = new URL(input)
  assert.equal(url.hostname, 'fixture.api.tcloudbasegateway.com')
  upstreamCalls.push({ url, method: init.method })
  const scope = url.searchParams.get('scope')?.slice(3)
  const userId = url.searchParams.get('user_id')?.slice(3)
  if (url.pathname.endsWith('/app_members')) {
    if (init.method === 'DELETE') return new Response(null, { status: 204 })
    const rows = members[scope] || []
    return Response.json(userId ? rows.filter(row => row.user_id === userId) : rows)
  }
  if (url.pathname.endsWith('/app_state')) return Response.json([{ id: 'main', data: { fixture: true } }])
  if (url.pathname.endsWith('/app_users')) return Response.json([{ id: 'member', email: 'student@example.invalid' }])
  assert.fail('unexpected upstream request')
}

const portFinder = createServer().listen(0, '127.0.0.1')
await once(portFinder, 'listening')
const port = portFinder.address().port
await new Promise(resolve => portFinder.close(resolve))
Object.assign(process.env, { PORT: String(port), TCB_ENV_ID: 'fixture', TCB_API_KEY: 'fixture', JWT_SECRET: fixtureSecret })
await import('../cloudfunctions/realm-api/server.mjs')

function session(subject) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ sub: subject, exp: Date.now() / 1000 + 60 })).toString('base64url')
  const signature = createHmac('sha256', fixtureSecret).update(`${header}.${payload}`).digest('base64url')
  return `${header}.${payload}.${signature}`
}

async function request(path, subject, method = 'GET', data) {
  const headers = subject ? { Authorization: `Bearer ${session(subject)}` } : {}
  if (data) headers['Content-Type'] = 'application/json'
  const response = await originalFetch(`http://127.0.0.1:${port}/api/${path}`, {
    method, headers, body: data && JSON.stringify(data),
  })
  return { status: response.status, data: await response.json().catch(() => null) }
}

try {
  const state = 'rest/v1/app_state?id=eq.main&select=data,snapshot_hash,updated_at'
  assert.equal((await request(state)).status, 401)
  assert.deepEqual(await request(state, 'outsider'), { status: 200, data: [] })
  assert.deepEqual(await request(state, 'other-admin'), { status: 200, data: [] })
  assert.equal(upstreamCalls.some(call => call.url.pathname.endsWith('/app_state')), false)
  assert.equal((await request(state, 'member')).data[0].data.fixture, true)
  assert.equal((await request('rest/v1/app_state?select=data', 'member')).status, 400)
  assert.equal((await request('rest/v1/app_state?id=eq.main&select=data', 'member', 'PATCH', { id: 'other' })).status, 400)

  const roster = 'rest/v1/app_members?scope=eq.main'
  assert.deepEqual((await request(roster, 'member')).data, [])
  assert.equal((await request(roster + '&user_id=eq.member&select=is_admin&limit=1', 'member')).data.length, 1)
  assert.equal((await request(roster + '&select=user_id,email,is_admin,created_at&order=created_at.asc', 'admin')).data.length, 2)
  assert.equal((await request(roster, 'admin', 'DELETE')).status, 403)
  assert.equal((await request(roster + '&user_id=eq.member', 'admin', 'DELETE')).status, 204)
  assert.equal((await request('rest/v1/app_members', 'outsider', 'POST', { scope: 'new', user_id: 'outsider', is_admin: true })).status, 403)

  const reset = 'auth/v1/reset-code'
  assert.equal((await request(reset, 'other-admin', 'POST', { email: 'student@example.invalid', scope: 'other' })).status, 403)
  assert.equal((await request(reset, 'admin', 'POST', { email: 'student@example.invalid' })).status, 200)
  assert.deepEqual(Object.keys((await request('health')).data).sort(), ['dist', 'ok'])
  console.log('CloudBase permission checks passed')
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
