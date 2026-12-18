/**
 * test/like.test.mjs —— lib/like.mjs（红心）+ player 的 like 分支
 * ============================================================================
 * 跑法：node --test test/like.test.mjs
 *
 * 全部离线：cookie 解密与网络都打桩，不碰真机 CEF profile、不打真接口。
 *
 * 盯住几条容易回归的行为：
 *   1. csrfOf / normalizeLiked 认得网易云那几种返回形状；
 *   2. isLiked 按 songId 缓存 60s，同 id 查询 in-flight 合并；
 *   3. setLiked 写对 form 字段（trackId/like/csrf_token；songid 实测 code=400），成功后写缓存；
 *   4. 未登录 / 网络异常各走各的错误码；
 *   5. PlayerService.action('like') 用 elog 的 songId、回填 liked。
 * ============================================================================
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { LikeService, csrfOf, normalizeLiked, DEFAULT_API_BASE } from '../lib/like.mjs'
import { PlayerService } from '../lib/player.mjs'

const OK_COOKIE = { ok: true, cookie: 'MUSIC_U=abc; __csrf=tok42', uid: '42', profileDir: 'X' }

/** 打桩 fetchJson：记录调用，按顺序回放 */
function stubFetch(script) {
  const calls = []
  let i = 0
  const fn = async (url, fields, opts) => {
    calls.push({ url, fields, opts })
    const step = script[Math.min(i, script.length - 1)]
    i += 1
    if (typeof step === 'function') return await step(url, fields, opts)
    if (step instanceof Error) throw step
    return step
  }
  fn.calls = calls
  return fn
}

/** 固定时钟，方便测 60s 缓存 */
function svc({ fetchJson, cookie = OK_COOKIE, getConfig = () => ({}), log } = {}) {
  let clock = 1_000_000
  const s = new LikeService({
    getConfig,
    log: log || (() => {}),
    cookieLoader: async () => (typeof cookie === 'function' ? cookie() : cookie),
    fetchJson: fetchJson || stubFetch([]),
    now: () => clock,
  })
  s.__advance = (ms) => (clock += ms)
  return s
}

// ---------------------------------------------------------------------------
// 纯函数
// ---------------------------------------------------------------------------

test('csrfOf 从 cookie 串里取 __csrf（含 URL 编码）', () => {
  assert.equal(csrfOf('MUSIC_U=abc; __csrf=tok42'), 'tok42')
  assert.equal(csrfOf('__csrf=a%2Bb; other=1'), 'a+b')
  assert.equal(csrfOf('MUSIC_U=abc'), '')
  assert.equal(csrfOf(''), '')
})

test('normalizeLiked 认得 ids 全量歌单（客户端 3.1.44 实测形状）', () => {
  // 接口忽略传入的 ids，返回账号全部红心歌曲；命中=true，未命中=false（不是 null）
  assert.equal(normalizeLiked({ code: 200, ids: [1859245776, 25648006, 2097485069] }, 25648006), true)
  assert.equal(normalizeLiked({ code: 200, ids: [1859245776, 25648006] }, 1442466883), false)
  assert.equal(normalizeLiked({ ids: ['123', '456'] }, '456'), true)
  assert.equal(normalizeLiked({ ids: [] }, 123), false)
  // 数字 id 与字符串 songId 互相匹配
  assert.equal(normalizeLiked({ ids: [123] }, '123'), true)
})

test('normalizeLiked 认得 map / 数组 / 布尔多种形状', () => {
  assert.equal(normalizeLiked({ songs: { '123': true, '456': false } }, 123), true)
  assert.equal(normalizeLiked({ songs: { '123': true } }, '123'), true)
  assert.equal(normalizeLiked({ data: { '456': false } }, 456), false)
  assert.equal(normalizeLiked({ songs: [{ id: 123, liked: true }] }, 123), true)
  assert.equal(normalizeLiked({ data: [{ songId: '456', starred: 1 }] }, 456), true)
  assert.equal(normalizeLiked({ liked: false }, 999), false)
  assert.equal(normalizeLiked({ songs: { '123': true } }, 999), null)
  assert.equal(normalizeLiked({}, 123), null)
  assert.equal(normalizeLiked({ songs: { '123': 1 } }, 123), true)
  assert.equal(normalizeLiked({ songs: { '123': 'false' } }, 123), false)
})

test('DEFAULT_API_BASE 是网易云接口前缀', () => {
  assert.equal(DEFAULT_API_BASE, 'https://music.163.com/api')
})

// ---------------------------------------------------------------------------
// LikeService.isLiked
// ---------------------------------------------------------------------------

test('isLiked 打 /song/like/get，带 ids 与 csrf_token，并写缓存', async () => {
  const fetchJson = stubFetch([{ code: 200, songs: { '123': true } }])
  const s = svc({ fetchJson })
  const res = await s.isLiked(123)
  assert.deepEqual(res, { ok: true, liked: true, cached: false })
  assert.equal(fetchJson.calls.length, 1)
  assert.equal(fetchJson.calls[0].url, `${DEFAULT_API_BASE}/song/like/get`)
  assert.equal(fetchJson.calls[0].fields.ids, '[123]')
  assert.equal(fetchJson.calls[0].fields.csrf_token, 'tok42')
  assert.equal(fetchJson.calls[0].opts.cookie, OK_COOKIE.cookie)
  // 第二次命中缓存，不发请求
  const again = await s.isLiked(123)
  assert.equal(again.cached, true)
  assert.equal(fetchJson.calls.length, 1)
})

test('isLiked 60 秒后过期重查；force 强制重查', async () => {
  const fetchJson = stubFetch([{ code: 200, songs: { '1': true } }, { code: 200, songs: { '1': false } }])
  const s = svc({ fetchJson })
  await s.isLiked(1)
  await s.isLiked(1) // 缓存
  assert.equal(fetchJson.calls.length, 1)
  s.__advance(61_000)
  const res = await s.isLiked(1)
  assert.equal(res.liked, false)
  assert.equal(fetchJson.calls.length, 2)
  await s.isLiked(1, { force: true })
  assert.equal(fetchJson.calls.length, 3)
})

test('isLiked 同 id 并发只读一次（in-flight 合并）', async () => {
  let release
  const gate = new Promise((r) => (release = r))
  const fetchJson = stubFetch([async () => (await gate, { code: 200, songs: { '7': true } })])
  const s = svc({ fetchJson })
  const p1 = s.isLiked(7)
  const p2 = s.isLiked(7)
  release()
  const [a, b] = await Promise.all([p1, p2])
  assert.equal(a.liked, true)
  assert.equal(b.liked, true)
  assert.equal(fetchJson.calls.length, 1)
})

test('isLiked 用 ids 全量歌单判定，命中/未命中都写缓存', async () => {
  const fetchJson = stubFetch([{ code: 200, ids: [123, 456] }])
  const s = svc({ fetchJson })
  const hit = await s.isLiked(456)
  assert.deepEqual(hit, { ok: true, liked: true, cached: false })
  // 同一首歌第二次命中缓存，不打接口
  assert.equal((await s.isLiked(456)).liked, true)
  assert.equal(fetchJson.calls.length, 1)
  // 另一首不在列表里：明确 false（未喜欢），不是 like-failed
  const miss = await s.isLiked(999)
  assert.deepEqual(miss, { ok: true, liked: false, cached: false })
})

test('isLiked 无 songId 直接 like-no-song，不打接口', async () => {
  const fetchJson = stubFetch([])
  const s = svc({ fetchJson })
  for (const id of ['', '0', null]) {
    const res = await s.isLiked(id)
    assert.equal(res.ok, false)
    assert.equal(res.error, 'like-no-song')
  }
  assert.equal(fetchJson.calls.length, 0)
})

test('isLiked 未登录（code 301）翻成 like-needs-login', async () => {
  const s = svc({ fetchJson: stubFetch([{ code: 301 }]) })
  const res = await s.isLiked(1)
  assert.equal(res.ok, false)
  assert.equal(res.error, 'like-needs-login')
})

test('isLiked 其它非零 code 翻成 like-failed', async () => {
  const s = svc({ fetchJson: stubFetch([{ code: 500 }]) })
  const res = await s.isLiked(1)
  assert.equal(res.error, 'like-failed')
})

test('isLiked 网络异常 / 401 走不同错误码', async () => {
  const e = new Error('boom')
  e.status = 500
  const s1 = svc({ fetchJson: stubFetch([e]) })
  assert.equal((await s1.isLiked(1)).error, 'like-network')
  const e2 = new Error('unauthorized')
  e2.status = 401
  const s2 = svc({ fetchJson: stubFetch([e2]) })
  assert.equal((await s2.isLiked(1)).error, 'like-needs-login')
})

test('isLiked 读不到登录凭证时返回 like-needs-login / like-unavailable', async () => {
  const s1 = svc({ fetchJson: stubFetch([]), cookie: () => ({ ok: false }) })
  assert.equal((await s1.isLiked(1)).error, 'like-needs-login')
  const s2 = svc({ fetchJson: stubFetch([]), cookie: () => ({ ok: false, error: 'cookie-unsupported' }) })
  assert.equal((await s2.isLiked(1)).error, 'like-unavailable')
  const s3 = svc({ fetchJson: stubFetch([]), cookie: () => { throw new Error('fs') } })
  assert.equal((await s3.isLiked(1)).error, 'like-no-cookie')
})

test('isLiked 读不认识的返回形状报 like-failed', async () => {
  const s = svc({ fetchJson: stubFetch([{ code: 200, songs: {} }]) })
  assert.equal((await s.isLiked(1)).error, 'like-failed')
})

// ---------------------------------------------------------------------------
// LikeService.setLiked
// ---------------------------------------------------------------------------

test('setLiked 写对 form 字段并写缓存（收藏）', async () => {
  const fetchJson = stubFetch([{ code: 200 }])
  const s = svc({ fetchJson })
  const res = await s.setLiked(123, true)
  assert.deepEqual(res, { ok: true, liked: true })
  assert.equal(fetchJson.calls[0].url, `${DEFAULT_API_BASE}/song/like`)
  assert.equal(fetchJson.calls[0].fields.trackId, '123')
  assert.equal(fetchJson.calls[0].fields.songid, undefined) // songid 参数返回 code=400
  assert.equal(fetchJson.calls[0].fields.like, 'true')
  assert.equal(fetchJson.calls[0].fields.csrf_token, 'tok42')
  assert.equal(s.cache.get('123').liked, true)
})

test('setLiked(false) 取消收藏，like 字段是 false 字符串', async () => {
  const fetchJson = stubFetch([{ code: 200 }])
  const s = svc({ fetchJson })
  await s.setLiked(123, false)
  assert.equal(fetchJson.calls[0].fields.like, 'false')
  assert.equal(s.cache.get('123').liked, false)
})

test('setLiked 失败时不动缓存', async () => {
  const s = svc({ fetchJson: stubFetch([{ code: 500 }]) })
  const res = await s.setLiked(9, true)
  assert.equal(res.ok, false)
  assert.equal(res.error, 'like-failed')
  assert.equal(s.cache.has('9'), false)
})

test('setLiked 同 id+目标并发合并成一次写入', async () => {
  let release
  const gate = new Promise((r) => (release = r))
  const fetchJson = stubFetch([async () => (await gate, { code: 200 })])
  const s = svc({ fetchJson })
  const p1 = s.setLiked(5, true)
  const p2 = s.setLiked(5, true)
  release()
  const [a, b] = await Promise.all([p1, p2])
  assert.equal(a.ok, true)
  assert.equal(b.ok, true)
  assert.equal(fetchJson.calls.length, 1)
})

test('apiBase 走 likeApiBase > dailyApiBase > 默认', async () => {
  const f1 = stubFetch([{ code: 200, songs: { '1': true } }])
  await svc({ fetchJson: f1, getConfig: () => ({ likeApiBase: 'http://x/api/', dailyApiBase: 'http://y/api' }) }).isLiked(1)
  assert.equal(f1.calls[0].url, 'http://x/api/song/like/get')
  const f2 = stubFetch([{ code: 200, songs: { '1': true } }])
  await svc({ fetchJson: f2, getConfig: () => ({ dailyApiBase: 'http://y/api' }) }).isLiked(1)
  assert.equal(f2.calls[0].url, 'http://y/api/song/like/get')
})

// ---------------------------------------------------------------------------
// PlayerService.action('like')
// ---------------------------------------------------------------------------

function fakeLikePlayer({ like, songId = '123', cachedLiked = null } = {}) {
  const backend = {
    id: 'test',
    platform: 'win32',
    capabilities: { playback: true, sessionVolume: true, systemVolume: true, lyrics: true },
    command: () => ({ shell: 'x', args: [] }),
  }
  const player = new PlayerService({ backend, getConfig: () => ({}), log: () => {}, like })
  player.elog = { pollCount: 1, getState: () => ({ track: { songId } }) }
  if (cachedLiked != null) like?.cache.set(String(songId), { liked: cachedLiked, at: Date.now() })
  player.invalidate = () => {}
  player.state = async () => ({ ok: true, now: { songId, liked: cachedLiked ?? false }, volume: null })
  return player
}

test('player.action(like) 用 elog 的 songId，显式 like 目标态，回填 liked', async () => {
  const setLiked = async (id, want) => {
    assert.equal(id, '123')
    assert.equal(want, true)
    return { ok: true, liked: true }
  }
  const player = fakeLikePlayer({ like: { setLiked, cache: new Map() } })
  const res = await player.action('like', { like: true })
  assert.equal(res.ok, true)
  assert.equal(res.liked, true)
  assert.match(res.message, /我喜欢的音乐/)
})

test('player.action(like) 省略 like 时按缓存取反', async () => {
  let got
  const player = fakeLikePlayer({
    like: { setLiked: async (id, want) => { got = want; return { ok: true, liked: want } }, cache: new Map([['123', { liked: true, at: Date.now() }]]) },
    cachedLiked: true,
  })
  await player.action('like')
  assert.equal(got, false)
})

test('player.action(like) 没注入 like 服务回 like-unavailable', async () => {
  const player = fakeLikePlayer({ like: null })
  const res = await player.action('like', { like: true })
  assert.equal(res.ok, false)
  assert.equal(res.error, 'like-unavailable')
})

test('player.action(like) 没有 songId 回 like-no-song', async () => {
  const player = fakeLikePlayer({ like: { setLiked: async () => ({ ok: true, liked: true }), cache: new Map() }, songId: '' })
  const res = await player.action('like', { like: true })
  assert.equal(res.error, 'like-no-song')
})

test('player.action(like) 服务失败透传错误码', async () => {
  const player = fakeLikePlayer({
    like: { setLiked: async () => ({ ok: false, error: 'like-needs-login', message: '先登录' }), cache: new Map() },
  })
  const res = await player.action('like', { like: true })
  assert.equal(res.ok, false)
  assert.equal(res.error, 'like-needs-login')
  assert.equal(res.message, '先登录')
})
