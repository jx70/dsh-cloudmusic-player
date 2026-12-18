/**
 * lib/cdp.mjs —— 网易云客户端 CDP 直连通道（源头不弹窗）
 * ============================================================================
 * 背景：seek / play_daily / set_mode 三条动作原本走 `orpheus://` webcmd，
 * 客户端前端对任何 webmsg 都无条件 showWindow，于是每次操作都会把窗口顶起来。
 * 本通道改用 CDP（Chrome DevTools Protocol）连到客户端内嵌的 CEF 页面，
 * 在渲染进程里直接 dispatch Redux action —— 和客户端 UI 点按钮走同一条路，
 * 完全不经过 webmsg，所以源头就不会 showWindow。
 *
 * 前置：客户端必须以 --remote-debugging-port=<port> 启动（见文档的启动入口）。
 * 端口没开 / 页面没就绪时本通道不可用，调用方据此自动回退原 webcmd。
 *
 * 已在本机 3.1.44.205670（CEF 91）实测通过的三个 action：
 *   - playing/setPlayingPosition  payload {duration: 秒}        → seek 真跳
 *   - playing/switchPlayingMode   payload {playingMode, ...}    → 四种模式切换
 *   - playing/play                payload {tracks, from, options} → 日推整队列起播
 *
 * 依赖：Node 内置全局 WebSocket（>=22，本机后端 node v24.22.0 有），无需第三方库。
 * ============================================================================
 */

/** 从任意带 id 的 DOM 节点上溯 React fiber，拿到 dva store（有 dispatch/getState） */
const FIND_STORE = `(function findStore(){
  function fiberOf(el){
    for (const k in el){
      if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) return el[k];
    }
    return null;
  }
  const els = document.querySelectorAll('[id]');
  for (let i=0;i<els.length;i++){
    let f = fiberOf(els[i]), hops = 0;
    while (f && hops++ < 80){
      if (f.memoizedProps && f.memoizedProps.store && typeof f.memoizedProps.store.dispatch === 'function') return f.memoizedProps.store;
      f = f.return;
    }
  }
  return null;
})()`

/** mode 值（插件对外）→ 客户端 playingMode 枚举（实测值） */
const MODE_ENUM = {
  cycle: 'playCycle',
  single: 'playOneCycle',
  random: 'playRandom',
  order: 'playOrder',
}

/** 默认连接/评估超时 */
const DEFAULT_CONNECT_TIMEOUT_MS = 3000
const DEFAULT_EVAL_TIMEOUT_MS = 5000

/**
 * @typedef {object} CdpResult
 * @property {boolean} ok
 * @property {string} [channel]  固定 'cdp'
 * @property {any} [value]       evaluate 返回值
 * @property {string} [error]
 * @property {string} [detail]
 */

export class CdpClient {
  /**
   * @param {object} options
   * @param {number} [options.port=9222]   客户端 CDP 端口
   * @param {number} [options.connectTimeoutMs]
   * @param {number} [options.evalTimeoutMs]
   * @param {(msg:string)=>void} [options.log]
   */
  constructor(options = {}) {
    this.port = Number(options.port) > 0 ? Number(options.port) : 9222
    this.connectTimeoutMs = Number(options.connectTimeoutMs) || DEFAULT_CONNECT_TIMEOUT_MS
    this.evalTimeoutMs = Number(options.evalTimeoutMs) || DEFAULT_EVAL_TIMEOUT_MS
    this.log = options.log || (() => {})
    /** @type {WebSocket|null} 复用的长连接；断线自动重建 */
    this.ws = null
    /** @type {Promise<WebSocket>|null} 建连中的 promise，避免并发重复建连 */
    this.connecting = null
    this.seq = 0
    /** @type {Map<number, {resolve:Function, reject:Function, timer:any}>} */
    this.pending = new Map()
    this.lastError = ''
  }

  get baseUrl() { return `http://127.0.0.1:${this.port}` }

  /** CDP 端口是否可达 + 页面 target 是否就绪（不建 WebSocket，开销极低） */
  async available() {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), this.connectTimeoutMs)
      let targets
      try {
        const res = await fetch(`${this.baseUrl}/json`, { signal: ctrl.signal })
        if (!res.ok) return false
        targets = await res.json()
      } finally {
        clearTimeout(timer)
      }
      return Array.isArray(targets) && targets.some((t) => this.#isAppTarget(t))
    } catch (err) {
      this.lastError = String(err?.message || err)
      return false
    }
  }

  #isAppTarget(t) {
    if (!t || t.type !== 'page') return false
    const url = String(t.url || '')
    return url.includes('orpheus://orpheus/pub/app.html') || url.includes('orpheus:')
  }

  /** 建立（或复用）到 app 页面的 WebSocket 连接 */
  async #connect() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return this.ws
    if (this.connecting) return this.connecting
    this.connecting = (async () => {
      // 先找页面 target
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), this.connectTimeoutMs)
      let target
      try {
        const res = await fetch(`${this.baseUrl}/json`, { signal: ctrl.signal })
        if (!res.ok) throw new Error(`CDP /json HTTP ${res.status}`)
        const targets = await res.json()
        target = Array.isArray(targets) ? targets.find((t) => this.#isAppTarget(t)) : null
      } finally {
        clearTimeout(timer)
      }
      if (!target || !target.webSocketDebuggerUrl) throw new Error('app target not found')

      const ws = new WebSocket(target.webSocketDebuggerUrl)
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('cdp websocket connect timeout')), this.connectTimeoutMs)
        ws.onopen = () => { clearTimeout(t); resolve() }
        ws.onerror = (e) => { clearTimeout(t); reject(new Error('cdp websocket error')) }
      })

      ws.onmessage = (ev) => {
        let msg
        try { msg = JSON.parse(ev.data) } catch { return }
        if (!msg || !msg.id) return
        const slot = this.pending.get(Number(msg.id))
        if (!slot) return
        clearTimeout(slot.timer)
        this.pending.delete(Number(msg.id))
        slot.resolve(msg)
      }
      ws.onclose = () => { this.ws = null }
      ws.onerror = () => { this.ws = null }

      this.ws = ws
      return ws
    })().finally(() => { this.connecting = null })
    return this.connecting
  }

  /** 关闭连接（插件卸载 / 客户端重启后调用） */
  close() {
    for (const [, slot] of this.pending) { clearTimeout(slot.timer); slot.reject(new Error('cdp closed')) }
    this.pending.clear()
    if (this.ws) { try { this.ws.close() } catch {} this.ws = null }
  }

  /**
   * 在页面里执行一段 JS 表达式（awaitPromise + returnByValue）。
   * @param {string} expression
   * @returns {Promise<any>} 表达式返回值
   */
  async evaluate(expression) {
    const ws = await this.#connect()
    const id = ++this.seq
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`cdp evaluate timeout after ${this.evalTimeoutMs}ms`))
      }, this.evalTimeoutMs)
      this.pending.set(id, { resolve: (msg) => {
        if (msg.result?.exceptionDetails) {
          const ex = msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text || 'evaluate exception'
          reject(new Error(ex))
          return
        }
        resolve(msg.result?.result?.value)
      }, reject, timer })
      try {
        ws.send(JSON.stringify({
          id,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true, awaitPromise: true, userGesture: true },
        }))
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(err)
      }
    })
  }

  /** 把一次 CDP 调用包成统一结果；失败时置 lastError 并断连以便下次重连 */
  async #call(fn) {
    try {
      const value = await fn()
      this.lastError = ''
      return { ok: true, channel: 'cdp', value }
    } catch (err) {
      this.lastError = String(err?.message || err)
      this.log(`cdp call failed: ${this.lastError}`)
      // 连接类错误：断掉长连接，下次重连拿新 target
      if (/websocket|target|timeout|closed/i.test(this.lastError)) this.close()
      return { ok: false, channel: 'cdp', error: 'cdp-failed', detail: this.lastError }
    }
  }

  /**
   * seek：把播放位置跳到 positionMs。
   * 实测 playing/setPlayingPosition 的 duration 单位是秒。
   * @param {number} positionMs
   */
  async seek(positionMs) {
    const sec = Math.max(0, Math.round(Number(positionMs) || 0) / 1000)
    return await this.#call(() => this.evaluate(`(()=>{
      const s = ${FIND_STORE};
      if (!s) return {ok:false, reason:'store-not-found'};
      s.dispatch({type:'playing/setPlayingPosition', payload:{duration:${sec}}});
      return {ok:true};
    })()`))
  }

  /**
   * setMode：切播放模式。value ∈ cycle/single/random/order。
   * @param {string} value
   */
  async setMode(value) {
    const playingMode = MODE_ENUM[String(value || '').trim()]
    if (!playingMode) return { ok: false, channel: 'cdp', error: 'bad-mode', detail: `unknown mode: ${value}` }
    return await this.#call(() => this.evaluate(`(()=>{
      const s = ${FIND_STORE};
      if (!s) return {ok:false, reason:'store-not-found'};
      s.dispatch({type:'playing/switchPlayingMode', payload:{playingMode:'${playingMode}', triggerScene:'sysTray', HeartBeatFlage:false}});
      return {ok:true, mode:'${playingMode}'};
    })()`))
  }

  /**
   * playDaily：用客户端页面自己的日推数据整队列起播，不弹窗。
   * 数据源是 `page:dailyRecommend.result.records`（带 privilege 的完整 track，
   * 与 UI 点「播放全部」用的是同一份），不依赖外部 Web API。
   * 返回首曲 id/name 与曲目数，供上层回填面板。
   */
  async playDaily() {
    return await this.#call(() => this.evaluate(`(async ()=>{
      const s = ${FIND_STORE};
      if (!s) return {ok:false, reason:'store-not-found'};
      const st = s.getState();
      const rec = st['page:dailyRecommend'] && st['page:dailyRecommend'].result && st['page:dailyRecommend'].result.records;
      if (!Array.isArray(rec) || rec.length === 0) return {ok:false, reason:'no-daily-records'};
      const tracks = rec.map(t => Object.assign({}, t, {resourceType:'track'}));
      const first = rec[0];
      try {
        await s.dispatch({type:'playing/play', payload:{
          tracks,
          from:{text:'每日歌曲推荐', href:'/dailyRecommend', resourceType:'track', scene:'dailyRecommend',
                fromInfo:{originalScene:'dailyRecommend', originalResourceType:'dailyRecommend'}, trialMode:35},
          options:{play:true, clear:true},
          triggerScene:'dailyRecommend'
        }});
        return {ok:true, songCount:rec.length, firstSong:{id:String(first.id), name:first.name||''}};
      } catch (e) {
        return {ok:false, reason:'dispatch-failed', detail:String(e)};
      }
    })()`))
  }
}

export default CdpClient
