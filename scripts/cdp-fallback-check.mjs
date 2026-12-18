// cdp-fallback-check.mjs —— 验证 CDP 连接失败时返回 ok:false 而非抛异常
// 这样 player.mjs 的 #cdpFallback() 才能决定回退 webcmd，不会 500
import { CdpClient } from '../lib/cdp.mjs'

const log = []
const cdp = new CdpClient({ port: 59999, log: (m) => log.push(m) }) // 一个几乎不可能有 CEF 的端口

let pass = 0, fail = 0
const check = (name, cond, detail = '') => {
  if (cond) { console.log(`PASS ${name}`); pass++ }
  else { console.log(`FAIL ${name} :: ${detail}`); fail++ }
}

const avail = await cdp.available()
check('available=false on dead port', avail === false, `got ${JSON.stringify(avail)}`)

for (const [name, fn] of [
  ['seek', () => cdp.seek(12345)],
  ['setMode', () => cdp.setMode('cycle')],
  ['playDaily', () => cdp.playDaily()],
]) {
  let res, threw = false
  try { res = await fn() } catch (e) { threw = true; res = { error: String(e) } }
  check(`${name} does not throw`, !threw, JSON.stringify(res))
  check(`${name} returns ok:false`, res && res.ok === false, JSON.stringify(res))
  check(`${name} channel=cdp`, res && res.channel === 'cdp', JSON.stringify(res))
}

cdp.close()
console.log(`\nTOTAL: ${pass} PASS / ${fail} FAIL`)
console.log('LOG (first 6):', log.slice(0, 6))
process.exit(fail ? 1 : 0)
