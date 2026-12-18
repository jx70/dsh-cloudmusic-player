/**
 * cdp-acceptance.mjs —— 验收封装后的 CdpClient（三动作生效 + 源头不弹窗）
 * 判据：seek 看 elog.positionMs；mode/日推看 CDP store；不弹窗看 IsIconic 前后不变。
 * 用法：node scripts/cdp-acceptance.mjs [port]
 */
import { spawnSync } from 'node:child_process'
import { CdpClient } from '../lib/cdp.mjs'
import { ElogWatcher } from '../lib/elog.mjs'

const port = Number(process.argv[2]) || 9222
const cdp = new CdpClient({ port, log: (m) => console.log('  [cdp]', m) })

function iconic() {
  const ps = `@(Get-Process cloudmusic|Where-Object {$_.MainWindowHandle -ne 0})[0].MainWindowHandle | ForEach-Object { Add-Type -Namespace W -Name I -MemberDefinition '[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);'; [W.I]::IsIconic($_) }`
  return spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout.trim()
}

const storeRead = () => cdp.evaluate(`(()=>{function find(){function f(e){for(const k in e){if(k.startsWith('__reactFiber$')||k.startsWith('__reactInternalInstance$'))return e[k]}return null}const es=document.querySelectorAll('[id]');for(let i=0;i<es.length;i++){let x=f(es[i]),h=0;while(x&&h++<80){if(x.memoizedProps&&x.memoizedProps.store&&typeof x.memoizedProps.store.dispatch==='function')return x.memoizedProps.store;x=x.return}}return null}const s=find();if(!s)return{ok:false};const st=s.getState(),p=st.playing||{};return{ok:true,mode:String(p.playingMode||''),songId:String((p.curPlaying&&p.curPlaying.trackId)||p.resourceTrackId||''),daily:Array.isArray(st['page:dailyRecommend']&&st['page:dailyRecommend'].result&&st['page:dailyRecommend'].result.records)?st['page:dailyRecommend'].result.records.length:0}})()`)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let pass = 0, fail = 0
const check = (name, cond, detail) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); cond ? pass++ : fail++ }

const watcher = new ElogWatcher({ log: () => {} })
watcher.start()

async function main() {
  console.log('== CDP 通道集成验收 ==\n')
  const ok = await cdp.available()
  check('CDP 通道可用', ok === true)
  if (!ok) { console.log('通道不可用，先以 --remote-debugging-port 启动客户端'); process.exit(1) }
  await sleep(900)

  const w0 = iconic()
  console.log('窗口初始 iconic=' + w0 + '\n')

  const posBefore = watcher.getState().positionMs
  const seek = await cdp.seek(200000)
  await sleep(1400)
  const posAfter = watcher.getState().positionMs
  check('seek 返回 ok', seek.ok === true, JSON.stringify(seek))
  check('seek 真跳到目标附近（elog）', Math.abs(posAfter - 200000) < 8000, `pos ${posBefore} -> ${posAfter}`)
  check('seek 不弹窗', iconic() === w0, `iconic ${w0} -> ${iconic()}`)

  for (const [val, en] of [['order', 'playOrder'], ['random', 'playRandom'], ['single', 'playOneCycle'], ['cycle', 'playCycle']]) {
    const r = await cdp.setMode(val)
    await sleep(300)
    const st = await storeRead()
    check(`set_mode(${val}) 返回 ok`, r.ok === true, JSON.stringify(r))
    check(`set_mode(${val}) 枚举生效`, st.mode.includes(en), `mode=${st.mode}`)
    check(`set_mode(${val}) 不弹窗`, iconic() === w0, `iconic=${iconic()}`)
  }

  const st0 = await storeRead()
  check('页面内有日推数据', st0.daily > 0, `daily=${st0.daily}`)
  const pd = await cdp.playDaily()
  await sleep(1600)
  const st = await storeRead()
  check('playDaily 返回 ok', pd.ok === true, JSON.stringify(pd))
  check('playDaily 曲目数 > 0', Number(pd.value?.songCount) > 0, `songCount=${pd.value?.songCount}`)
  check('playDaily 换歌生效', st.songId === String(pd.value?.firstSong?.id), `songId=${st.songId} first=${pd.value?.firstSong?.id}`)
  check('playDaily 不弹窗', iconic() === w0, `iconic=${iconic()}`)

  console.log(`\n结果：${pass} PASS / ${fail} FAIL`)
  watcher.stop(); cdp.close()
  process.exit(fail ? 1 : 0)
}

main().catch((e) => { console.error('FATAL', e); try { watcher.stop(); cdp.close() } catch {} process.exit(2) })
