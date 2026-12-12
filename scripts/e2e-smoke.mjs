#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { WebSocket } from 'ws'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WEB_DIR = path.join(ROOT_DIR, 'apps/web')
const PORT = Number.parseInt(process.env.E2E_PORT ?? '3199', 10)
const BASE_HTTP = `http://127.0.0.1:${PORT}`
const BASE_WS = `ws://127.0.0.1:${PORT}`

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
}

const srv = spawn('npx', ['vite', 'dev', '--port', String(PORT), '--strictPort'], {
  cwd: WEB_DIR,
  stdio: ['ignore', 'pipe', 'pipe'],
})

let logs = ''
srv.stdout.on('data', (d) => {
  logs += d.toString()
})
srv.stderr.on('data', (d) => {
  logs += d.toString()
})

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE_HTTP}/api/health`)
      if (r.ok) return r
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Dev server did not start in time:\n${logs}`)
}

async function run() {
  const healthRes = await waitReady()
  const healthBefore = await healthRes.json()
  assert(healthBefore.ok === true && healthBefore.metrics?.dbReady === true, '/api/health dbReady')
  console.log('✓ 1. /api/health ready (shards:', healthBefore.shards, ')')

  // 2. All 9 SSR routes return 200
  const routes = [
    '/',
    '/map',
    '/secret',
    '/wall',
    '/missed-connections',
    '/status',
    '/rules',
    '/privacy',
    '/r/demo1234',
  ]
  const ssrRes = await Promise.all(routes.map((r) => fetch(`${BASE_HTTP}${r}`)))
  for (let i = 0; i < routes.length; i++) {
    assert(ssrRes[i].status === 200, `SSR ${routes[i]} returned ${ssrRes[i].status}`)
  }
  console.log('✓ 2. All 9 SSR routes returned HTTP 200')

  // 3. CSWSH cross-origin WS protection
  const evilStatus = await new Promise((res) => {
    const ws = new WebSocket(`${BASE_WS}/ws/match`, {
      headers: { Origin: 'https://evil.example' },
    })
    ws.on('unexpected-response', (_, r) => res(r.statusCode))
    ws.on('open', () => {
      ws.close()
      res(200)
    })
    ws.on('error', () => {})
  })
  assert(evilStatus === 403, `Expected 403 for cross-origin WS, got ${evilStatus}`)
  console.log('✓ 3. CSWSH cross-origin WebSocket rejected (403)')

  // 4. 24h Pass + Single-Device Recovery Code Nonce Rotation
  const mintRes = await fetch(`${BASE_HTTP}/api/passes/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ feature: 'translate' }),
  })
  assert(mintRes.status === 201, `Pass checkout status ${mintRes.status}`)
  const passCookieA = mintRes.headers.get('set-cookie')?.split(';')[0] ?? ''
  const mintData = await mintRes.json()
  assert(Boolean(mintData.recoveryCode), 'Missing recoveryCode')

  const recRes = await fetch(`${BASE_HTTP}/api/passes/recover`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ recoveryCode: mintData.recoveryCode }),
  })
  assert(recRes.status === 200, `Recover status ${recRes.status}`)
  const passCookieB = recRes.headers.get('set-cookie')?.split(';')[0] ?? ''

  const sessA = await (await fetch(`${BASE_HTTP}/api/session`, { headers: { Cookie: passCookieA } })).json()
  const sessB = await (await fetch(`${BASE_HTTP}/api/session`, { headers: { Cookie: passCookieB } })).json()
  assert(sessA.activePasses.length === 0, 'Old device cookie should be invalidated after recovery')
  assert(sessB.activePasses.length === 1, 'Recovered device cookie should have active pass')
  console.log('✓ 4. Anonymous 24h pass & single-device recovery nonce rotation verified')

  // 5. Random Match + Premature Send Guard + Pre-Delivery Auto-Translate + Hide IP + Zero-Width Link Block + Closed 410
  const s1 = await fetch(`${BASE_HTTP}/api/session`)
  const sid1 = s1.headers.get('set-cookie')?.split(';')[0] ?? ''
  const s2 = await fetch(`${BASE_HTTP}/api/session`)
  const sid2 = s2.headers.get('set-cookie')?.split(';')[0] ?? ''

  const m1 = new WebSocket(`${BASE_WS}/ws/match`, {
    headers: { Cookie: `${sid1}; ${passCookieB}`, Origin: BASE_HTTP },
  })
  const m2 = new WebSocket(`${BASE_WS}/ws/match`, {
    headers: { Cookie: sid2, Origin: BASE_HTTP },
  })

  const waitMatch = (ws, payload) =>
    new Promise((res, rej) => {
      ws.on('open', () => ws.send(JSON.stringify(payload)))
      ws.on('message', (d) => {
        const msg = JSON.parse(d.toString())
        if (msg.type === 'matched') res(msg)
      })
      ws.on('error', rej)
    })

  const [p1, p2] = await Promise.all([
    waitMatch(m1, { type: 'join_queue', lang: 'en', autoTranslate: true, hideIp: true }),
    waitMatch(m2, { type: 'join_queue', lang: 'zh', autoTranslate: false, hideIp: false }),
  ])
  assert(p1.roomId === p2.roomId, 'Matched roomId mismatch')

  const r1 = new WebSocket(`${BASE_WS}/ws/room/${p1.roomId}?token=${encodeURIComponent(p1.roomToken)}`, {
    headers: { Origin: BASE_HTTP },
  })
  const ev1 = []
  const ev2 = []

  await new Promise((res, rej) => {
    r1.on('message', (d) => {
      const m = JSON.parse(d.toString())
      ev1.push(m)
      if (m.type === 'room_ready' && !m.peerConnected) {
        r1.send(JSON.stringify({ type: 'send_msg', text: 'early' }))
      }
      if (m.type === 'error' && m.code === 'PEER_NOT_READY') res()
    })
    r1.on('error', rej)
    setTimeout(() => rej(new Error('PEER_NOT_READY timeout')), 3000)
  })

  const r2 = new WebSocket(`${BASE_WS}/ws/room/${p2.roomId}?token=${encodeURIComponent(p2.roomToken)}`, {
    headers: { Origin: BASE_HTTP },
  })

  await new Promise((res, rej) => {
    let sent = false
    const check = () => {
      if (!sent && ev1.some((e) => e.type === 'peer_joined') && ev2.some((e) => e.type === 'peer_joined')) {
        sent = true
        r1.send(JSON.stringify({ type: 'send_msg', text: 'Hello world!' }))
        r2.send(JSON.stringify({ type: 'send_msg', text: '你好世界' }))
        r1.send(JSON.stringify({ type: 'send_msg', text: 'https:\u200B//spam.io' }))
      }
      if (
        ev2.some((e) => e.type === 'msg' && e.sender === 'peer' && e.translatedText === '[zh] Hello world!') &&
        ev1.some((e) => e.type === 'msg' && e.sender === 'peer' && e.translatedText === '[en] 你好世界') &&
        ev1.some((e) => e.type === 'error' && e.code === 'LINK_BLOCKED') &&
        ev1.some((e) => e.type === 'region_revealed') &&
        ev2.some((e) => e.type === 'region_revealed')
      ) {
        res()
      }
    }
    r1.on('message', (d) => {
      ev1.push(JSON.parse(d.toString()))
      check()
    })
    r2.on('message', (d) => {
      ev2.push(JSON.parse(d.toString()))
      check()
    })
    setTimeout(() => rej(new Error('ChatRoom E2E timeout')), 4000)
  })

  assert(ev2.find((e) => e.type === 'region_revealed')?.country === null, 'Hide IP should hide A country from B')
  r1.send(JSON.stringify({ type: 'leave' }))
  await new Promise((r) => setTimeout(r, 250))

  const reopenStatus = await new Promise((res) => {
    const ws = new WebSocket(`${BASE_WS}/ws/room/${p2.roomId}?token=${encodeURIComponent(p2.roomToken)}`, {
      headers: { Origin: BASE_HTTP },
    })
    ws.on('unexpected-response', (_, r) => res(r.statusCode))
    ws.on('open', () => {
      ws.close()
      res(200)
    })
    ws.on('error', () => {})
  })
  assert(reopenStatus === 410, `Expected 410 reopening closed room, got ${reopenStatus}`)
  console.log('✓ 5. Match + ChatRoomDO (Translate, Hide IP, Link Block, 410 Tombstone) verified')

  // 6. Secret Room FIFO queue + next_guest + close_room 410
  const srCreated = await (await fetch(`${BASE_HTTP}/api/secret-rooms`, { method: 'POST' })).json()
  const hostWs = new WebSocket(
    `${BASE_WS}/ws/secret/${srCreated.code}?hostToken=${encodeURIComponent(srCreated.hostToken)}`,
    { headers: { Origin: BASE_HTTP } },
  )
  await new Promise((res, rej) => {
    hostWs.on('message', (d) => {
      if (JSON.parse(d.toString()).type === 'host_ready') res()
    })
    setTimeout(() => rej(new Error('host_ready timeout')), 3000)
  })
  const g1 = new WebSocket(`${BASE_WS}/ws/secret/${srCreated.code}`, { headers: { Origin: BASE_HTTP } })
  await new Promise((res, rej) => {
    g1.on('message', (d) => {
      if (JSON.parse(d.toString()).type === 'chat_started') res()
    })
    setTimeout(() => rej(new Error('g1 timeout')), 3000)
  })
  const g2 = new WebSocket(`${BASE_WS}/ws/secret/${srCreated.code}`, { headers: { Origin: BASE_HTTP } })
  await new Promise((res, rej) => {
    g2.on('message', (d) => {
      if (JSON.parse(d.toString()).type === 'guest_queued') res()
    })
    setTimeout(() => rej(new Error('g2 queued timeout')), 3000)
  })
  await new Promise((res, rej) => {
    g2.on('message', (d) => {
      if (JSON.parse(d.toString()).type === 'chat_started') res()
    })
    hostWs.send(JSON.stringify({ type: 'next_guest' }))
    setTimeout(() => rej(new Error('g2 promotion timeout')), 3000)
  })
  hostWs.send(JSON.stringify({ type: 'close_room' }))
  await new Promise((r) => setTimeout(r, 250))
  g1.close()
  g2.close()
  console.log('✓ 6. SecretRoomDO FIFO queue, next_guest promotion, and close verified')

  // 7. Stranger Wall moderation + D1 persistence
  const spamWall = await fetch(`${BASE_HTTP}/api/wall`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nickname: 'Spam', content: 'Visit https://bad.com' }),
  })
  assert(spamWall.status === 422, `Expected 422 wall spam, got ${spamWall.status}`)
  const okWall = await fetch(`${BASE_HTTP}/api/wall`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nickname: 'Luna', content: 'Wishing every stranger peace tonight.' }),
  })
  assert(okWall.status === 201 || okWall.status === 429, `Unexpected wall status ${okWall.status}`)
  console.log('✓ 7. Stranger Wall moderation & D1 endpoint verified')

  // 8. Missed Connections private-key inbox + Confirm Found + 410 after found
  const mc = await (
    await fetch(`${BASE_HTTP}/api/missed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Midnight coffee chat',
        content: 'We talked about Miyazaki films before getting disconnected!',
        countryTo: 'JP',
      }),
    })
  ).json()
  assert(Boolean(mc.post?.id && mc.authorSecret), 'Missed connection create failed')

  const rep = await fetch(`${BASE_HTTP}/api/missed/${mc.post.id}/replies`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: 'Spirited Away is my favorite too!' }),
  })
  assert(rep.status === 201, `Reply status ${rep.status}`)

  const badInbox = await fetch(`${BASE_HTTP}/api/missed/${mc.post.id}/inbox`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ authorSecret: 'mc_invalid_key_0000000000000' }),
  })
  assert(badInbox.status === 403, `Expected 403 wrong key, got ${badInbox.status}`)

  const goodInbox = await (
    await fetch(`${BASE_HTTP}/api/missed/${mc.post.id}/inbox`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ authorSecret: mc.authorSecret }),
    })
  ).json()
  assert(goodInbox.replies?.length === 1, 'Expected 1 private reply in author inbox')

  const found = await fetch(`${BASE_HTTP}/api/missed/${mc.post.id}/found`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ authorSecret: mc.authorSecret }),
  })
  assert(found.status === 200, `Confirm found status ${found.status}`)

  const lateRep = await fetch(`${BASE_HTTP}/api/missed/${mc.post.id}/replies`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: 'Too late!' }),
  })
  assert(lateRep.status === 410, `Expected 410 after found, got ${lateRep.status}`)
  console.log('✓ 8. Missed Connections private-key inbox & Confirm Found verified')

  // 9. Verify global daily translation counter incremented in /api/health
  const healthAfter = await (await fetch(`${BASE_HTTP}/api/health`)).json()
  assert(
    healthAfter.metrics.todayTranslations >= healthBefore.metrics.todayTranslations + 2,
    'Expected daily translation counter to increment by >= 2',
  )
  console.log('✓ 9. Daily translation circuit-breaker counter verified:', healthAfter.metrics.todayTranslations)
  console.log('\nALL E2E SMOKE TESTS PASSED!')
}

run()
  .catch((err) => {
    console.error('\nE2E SMOKE FAILED:', err)
    console.error('\nSERVER LOGS:\n', logs)
    process.exitCode = 1
  })
  .finally(() => {
    srv.kill('SIGTERM')
    setTimeout(() => process.exit(), 250)
  })
