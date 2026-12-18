# Changelog

All notable changes to this project are documented here.
格式按 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号按 [SemVer](https://semver.org/lang/zh-CN/)。

## [0.6.2] - 2026-12-19

同 0.6.1 的功能内容，仅重新发包：0.6.1 首次发布时误把未跟踪的调研脚本（`scripts/cdp-probe*.mjs` 等，共 60 个文件）打进了 tarball；删除这些脚本后 npm 已不允许复用被撤销的 0.6.1 版本号，故升到 0.6.2 重发（现 35 个文件）。

## [0.6.1] - 2026-12-19

**无窗口直达 + "喜欢"修复**。`seek` / `set_mode` / `play_daily` 三个动作不再投 `orpheus://` webcmd，改为通过 CDP 连进客户端 CEF 页面、在 Redux store 上直接 `dispatch`，从根上消除操作弹窗。同时修好 0.6.0 引入的红心：读接口兼容 `{"ids":[...]}` 形状，写接口字段由 `songid` 改为 `trackId`。

### Added

- **`lib/cdp.mjs`：CdpClient**。借客户端 `--remote-debugging-port=9222`（默认端口，可配）暴露的 CDP，连到 `orpheus://orpheus/pub/app.html` 页面 target，用 `Runtime.evaluate` 从 React fiber 找到 Redux store 的 `dispatch`。三个直达动作：`seek` → `playing/setPlayingPosition`（秒），`setMode` → `playing/switchPlayingMode`（`playOrder` / `playCycle` / `playOneCycle` / `playRandom`），`playDaily` → `playing/play`（日推 `records`）。去重走 `page:dailyRecommend.result.records`，不依赖内存缓存。失败统一返回 `{ok:false, channel:'cdp', error:'cdp-failed', detail}`。
- **配置**（`index.js`）：`cdpEnabled`（默认 `true`）、`cdpPort`（默认 `9222`）、`fallbackToWebcmd`（默认 `true`）。`/health` 增加 `cdp` 段（enabled / port / connected / lastError）。
- **启动方式**：桌面快捷方式 `网易云音乐-CDP.lnk`，目标 `D:\CloudMusic\cloudmusic.exe`，参数 `--remote-debugging-port=9222`。配套 `scripts/enable-cdp-shortcuts.ps1`（白名单）。

### Fixed

- **`seek` / `set_mode` / `play_daily` 弹客户端窗口**。根因：webcmd 经 `orpheus://` 进前端 `activeWindow` 的 `"webmsg"===t && showWindow` 分支。CDP 优先直达后不再走这条路径；CDP 不可用时按 `fallbackToWebcmd` 回退到旧 webcmd。验收 `scripts/cdp-acceptance.mjs` 21/21、`scripts/cdp-fallback-check.mjs` 10/10。
- **"喜欢"红心不可用**（`lib/like.mjs`）。`normalizeLiked()` 原先不认 `POST /song/like/get` 实际返回的 `{"code":200,"ids":[...]}`，导致已喜欢状态恒判失败；`POST /song/like` 用 `songid` 字段实测返回 `code=400`，改为 `trackId` 后返回 `code=200`（`radio/like` 同样认 `trackId`）。`test/like.test.mjs` 补 ids 形状命中/未命中与写字段断言，`npm test` like 部分 24/24。

### Known limitations

- CDP 直达要求客户端带 `--remote-debugging-port` 启动；未带该参数或端口不通时动作仍可用，但走回退路径（会弹窗）。
- 通过 CDP 拿 Redux store 依赖客户端 CEF 的 React fiber 结构（`__reactFiber$` / `__reactInternalInstance$`），客户端大版本升级后需重新确认。

## [0.6.0] - 2026-11-21

**"喜欢"红心**。展开态控制行"下一首"按钮右边多了一个红心：点一下把当前歌收藏进「我喜欢的音乐」（或取消），已喜欢时填实心红。全程走 Web API + 客户端 cookie，**不投 orpheus、不唤起客户端窗口**。

### Added

- **`lib/like.mjs`：LikeService**。注入式服务（`getConfig` / `log` / `cookieLoader` / `fetchJson` / `now`），复用 `lib/cookies.mjs` 的登录态与 `lib/daily.mjs` 的 `postForm` 范式。`isLiked(songId)` 打 `POST /song/like/get`，`setLiked(songId, liked)` 打 `POST /song/like`（`like:'true'|'false'` + `csrf_token` 取 `__csrf`）。按 songId 缓存 60 秒、查询/写入各自 inflight 去重；错误码 `like-no-song` / `like-no-cookie` / `like-unavailable` / `like-needs-login` / `like-network` / `like-failed`。`apiBase` 优先 `likeApiBase`，留空跟随 `dailyApiBase`，再兜 `https://music.163.com/api`。
- **`like` 动作**（`lib/player.mjs` / `index.js`）。`action('like',{like?:boolean})`：显式布尔即目标态，省略则按当前 liked 取反；songId 取自 elog 的 `track.songId`；成功后回填 `now.liked`。`state()` 给 `now` 附加 `liked` 字段（按 songId 变化才重查，同一首读 LikeService 缓存，失败 15 秒内不重试）。模型工具 `action` enum 加 `like` + 布尔参数 `like`。配置加 `likeApiBase`（默认空，跟随 `dailyApiBase`）。
- **面板红心**（`client.js`）。`nc-ctrl` 行 next 之后插 `nc-like-btn`：空心/实心 `HeartIcon` 两态，已喜欢填 `#e6495b`；`title` / `aria-pressed` 跟着 liked 变，正在收藏显示"收藏中…"；`!songId` 时禁用。它正好顶替原来右侧的对称占位块，主播放键仍然居中；收起态 return 在更上面，天然不出现。`like-*` 错误映射成人话。
- **文案**（`client.js` 内嵌 LOCALES + `locale/zh.json` / `en.json`）。新增 like/unlike/liking/likeNoSong/likeNeedsLogin/likeUnavailable/likeFailed。
- **测试**。`test/like.test.mjs` 22 条（csrfOf / normalizeLiked 多形状、60s 缓存与 force、in-flight 合并、form 字段、错误码映射、PlayerService 分支）。`npm test` 共 **134 条**。

### Known limitations

- **喜欢状态靠 Web API 查询**：只有当首歌的 id 能从 elog 拿到时才显示准确的红心态；拿不到 id 时按钮禁用。接口偶发失败时红心保持上次的本地态，15 秒后才重试。

## [0.5.0] - 2026-11-15

**播放顺序切换**。展开态控制行最左多了个模式按钮（上一首左边）：点一下在 顺序 → 列表循环 → 单曲循环 → 随机 里循环，图标和 tooltip 跟着当前态变，和客户端自己的循环顺序一致。

### Added

- **`set_mode` 动作**（`lib/player.mjs` / `index.js` / `client.js`）。`value` 取 `cycle`（列表循环）/ `single`（单曲循环）/ `random`（随机）/ `order`（顺序），非法值回 `bad-mode`；成功返回 `{ok, value, mode, now, volume}`，`now.mode` 是 elog 读回的客户端枚举（`playOrder` / `playCycle` / `playOneCycle` / `playRandom`）。
- **`setMode` 助手命令**（`lib/helper.ps1` 的 `Invoke-NativeMode`）。投 `{"cmd":"mode","value":...}` webcmd（客户端 73.chunk 的 `case"mode"` → `playing/switchPlayingMode`），窗口压制与 seek 同一套。
- **`elog` 的 mode 解析**（`lib/elog.mjs`）。客户端切模式会写一条 `【playing】,"播放模式切换","旧播放模式::","x","新播放模式::","y"` 日志，`classifyLine` 归为 `mode` 事件，`#apply` 用 `/新播放模式::","(\w+)"/` 取新值，`getState()` 返回 `mode`。注意客户端枚举与 webcmd 短值是两套词：`playOneCycle` ↔ `single`。
- **面板按钮**（`client.js`）。`nc-ctrl` 行 prev 键之前插了 `nc-mode-btn`：四个 SVG 图标（顺序横线箭头 / 双循环 / 单曲循环带 1 / 交叉随机）按 `now.mode` 查表显示，`title` 拼当前文案，点击发 `set_mode` + 下一个值。`mode-no-client` / `mode-failed` 错误在底部 `nc-err` 显示人话。收起态 return 在更上面，天然不出现。
- **测试**。elog 2 条（classifyLine 识别 + Watcher 提取 mode）、daily.test 5 条（bad-mode / 成功回填 / no-client / 透传 / 抛错）。`npm test` 现为 **112 条**。

### Known limitations

- **模式读数来自客户端日志**：客户端从启动到第一次切模式之间不写任何模式日志，`now.mode` 是空串，面板按「顺序」兜底显示——此时图标可能和客户端实际状态不一致，点一下就同步了。
- **SMTC 读不到模式**：网易云 3.1.43 不注册 SMTC 会话，`configCenter` 等本地缓存也不持久化播放模式，所以 elog 是唯一可靠的读数来源。

## [0.4.0] - 2026-11-15

**一键播放日推**。展开态多了一个「今日推荐」小按钮：点一下就把客户端队列换成今天的每日推荐、从第一首开始播。数据不是猜的，是插件用客户端自己的登录态去拉的。

### Added

- **`play_daily` 动作**（`lib/player.mjs` / `index.js` / `client.js`）。展开态 `.nc-ctrl` 与 `.nc-vol` 之间多一行 `.nc-daily`，里面是一个 17 px 高的小胶囊按钮（`♪ 今日推荐`）；收起态走的是另一个 return 分支，所以天然不出现。返回值沿用其它动作的形状（`ok` / `message` / `now` / `volume`），另外带 `songCount` / `firstSong` / `day` / `cached`。
- **`lib/cookies.mjs`：读客户端的 CEF cookie**。日推接口要登录态，而插件自己没有登录流程——所以直接借客户端已有的：`%LOCALAPPDATA%\NetEase\CloudMusic\webapp*\Cookies`（SQLite）里 `MUSIC_U` 等 21 个 cookie 全是 `v10` 前缀的 OSCrypt 密文，密钥在 `LocalPrefs.json` 的 `os_crypt.encrypted_key`（base64 → 去 5 字节 `DPAPI` 头 → `CryptUnprotectData` 得 32 字节 AES key），再用 AES-256-GCM 解（`v10` + 12 B nonce + 密文 + 16 B tag）。两个坑：① 客户端运行时 `Cookies` 被独占锁，必须先 `fs.copyFileSync` 到临时目录再打开；② PowerShell 5.1 没有 `[Convert]::FromHexString`，二进制只能走 base64 传递（`-EncodedCommand` + `[Convert]::FromBase64String`）。
- **`lib/daily.mjs`：拉日推列表**。`GET /api/v1/discovery/recommend/songs?limit=50`，带上面拼好的 cookie 串与客户端 UA。`normalizeSongs()` 同时兼容 `recommend[]` / `data.dailySongs[]` / `data.recommend[]` / `songs[]` 四种形状，丢掉 id 为空 / `'0'` / `'NaN'` 的项。按天缓存（同一天重复点不重复请求），并发请求合并成一个 inflight。
- **`playDaily` 助手命令**（`lib/helper.ps1` 的 `Invoke-PlayDaily`）。先投 `{"cmd":"play","type":"song","id":<第一首>}`，等 420 ms 让客户端把队列换完，再投 `{"cmd":"playingList","type":"addToNext","value":[其余 id]}` 把剩下的塞进队列。窗口压制直接复用 `SendOrpheusCommand` 那一套（Blind / Ghost / MuteShadows / Guard）。
- **`test/daily.test.mjs`：28 条**。`normalizeSongs` 四种形状、按天缓存 / 跨天失效 / `force`、并发合并、`limit` 夹取、`apiBase` 尾斜杠、空列表判为未登录、cookie 解不开、401 / 403 / 500 / 网络异常、失败不落缓存，以及 `play_daily` 的 unavailable / 成功 / 空列表 / 透传 / 抛错 / `no-client` / 连点去重。`npm test` 现为 **105 条**（elog 31 + lyrics 25 + transport 21 + daily 28）。

### Fixed

- **`started` 事件会把歌名张冠李戴**（`lib/elog.mjs`）。webcmd 起播这条路客户端只发 `started`（`native播放资源load完成，开始播放`）和 `native播放state`，**不发** `playOneTrackInPlayingList` / `nativePlay` 那两条带完整曲目 JSON 的事件；而旧代码在 `started` 里写的是 `this.track = this.track || {...}` 再改 `songId`，于是「`songId` 是新的、歌名还是上一首」。现在整体替换成只带 `songId` 的空壳，让前端老实地退回窗口标题兜底。
- **连点两次不重复起播**。`#playDaily()` 用一个 `dailyInflight` 挂住进行中的 promise，第二次点击直接 `await` 第一份结果并标 `deduped: true`，不会投第二遍 webcmd。
- **客户端窗口顶部那条白边**（`lib/helper.ps1` 的 `SendOrpheusCommand`）。白边的真身是客户端那 4 个 `OrpheusShadow` 边框窗（永远画纯白的自绘弹窗），正常时被压在主窗下面只露出一圈柔化阴影。原来的压制条件是「窗口从最小化 / 托盘恢复时才弄哑」，前提是「窗口正常摆在屏幕上时客户端不会走 restore」。**实测否掉了这条前提**：客户端开着、首页完整摊在屏幕上，发一条 webcmd 它照样会自己走一遍 restore，4 个边框窗被重排到主窗内侧上方，屏幕顶部留下一条 80 px 的纯白带（截图采样 x=1500：y=69..148 全是 `255,255,255`），而且不会自己消失。现在改成**只要发 orpheus 消息就先 `MuteShadows`**，与窗口当前是什么状态无关。代价仍是窗口外沿那圈 32 px 柔化阴影没了（`MuteShadows` 不恢复），比顶部一条 80 px 白带划算。

### Known limitations

- **未登录时接口不报 401，而是回 200 + `{"code":200,"recommend":[]}`**（已实测）。所以「需要登录」只能靠空数组判定，`daily-needs-login` 的 `detail` 会区分 `no cookie` 与 `empty recommend list`。
- **cookie 会随客户端刷新而失效**。失效时表现是空列表（同上），点按钮会提示「请先在网易云客户端登录」，重新登录客户端即可。
- **日推起播瞬间歌名可能短暂显示窗口标题**。`started` 事件里没有歌名，要等客户端的后续事件或窗口标题更新（见上）。
- 一次 `play_daily` 要发两条 webcmd，窗口压制跟 `seek` 同一套：托盘 / 最小化态一帧不露，窗口**正摆在屏幕上且部分可见**时仍会跳前约 1.3 秒（与 seek 同一个残留）。

## [0.3.0] - 2026-11-14

**拖进度条跳转**。`native` 车道原来 `canSeek` 恒为 false，进度条只能看；现在能拖、能按方向键、真的跳。

### Added

- **进度条可拖动**（`client.js`）。展开态把 `.nc-bar` 从 3 px 的展示条改成可交互滑块：命中区撑到 14 px（原来 `overflow: hidden` 会把滑块裁掉），`onPointerDown` 里 `stopPropagation` 免得拖着拖着把整张卡片拖走，拖动期间用本地值渲染、松手才 `commitSeek()` 发一次命令——不是每动一像素发一条。键盘：`←` / `→` ±5 s（`Shift` ±10 s）、`Home` / `End` 到头尾。`role="slider"` + `aria-valuemin/valuemax/valuenow` 补齐。
- **orpheus 协议通道**（`lib/helper.ps1` 的 `SendOrpheusCommand` / `Invoke-NativeSeek`）。客户端把 `HKLM\SOFTWARE\Classes\orpheus` 注册成 `cloudmusic.exe --webcmd="%1"`，投递 `orpheus://<base64(JSON {cmd,value})>` 后第二条进程转交主进程、前端 `onWebMessage` 的 `case "seek"` → `playing/setPlayingPosition` → 原生 `DoSeek pos:N`。踩过的坑：`ShellExecuteW` 的返回值只代表「投递成功」，转交是异步的，实测 show 最晚落在 7.3 秒。
- **`elog.noteSeek()` + `pendingSeek`**（`lib/elog.mjs`）。日志落盘比命令本身慢 60–150 ms，这段时间前端会看到「位置还在原处」并把滑块拽回去。现在 seek 成功后立刻按目标位置推算（`PENDING_SEEK_MS = 2500`、`PENDING_SEEK_TOLERANCE_MS = 1500`），`setPlayingPosition` 一到就撤销，日志接管后正常前进。
- **`test/elog.test.mjs` 新增 5 条**：`noteSeek` 生效 / 到点撤销 / 日志接管后不再外推 / 容差外的事件不撤销 / 负数与超长钳制。`npm test` 现为 **77 条**（elog 31 + lyrics 25 + transport 21）。

### Fixed

- **`native` 车道不能 seek**：`canSeek` 恒为 false，进度条只展示。现在走 orpheus 协议，`#mergeElog` 的 `canSeek` 改 true，`/action {action:'seek'}` 真跳。
- **跳进度时客户端窗口蹦到眼前**。客户端收到任何 orpheus 消息都会 `showWindow`（`app.chunk` 的 `activeWindow` effect 末尾是无条件的 `"webmsg" === t && (yield o({ type: "showWindow" }))`，`actionId` 白名单管不到这一行），所以这条路必须配宿主机侧的压制：投递前最小化/托盘态用空 region + layered `alpha=0`（**不改窗口尺寸**），可见态把 z 序插回原位；投递后起后台守卫，3 ms 高频盯到 4.2 秒、然后 40 ms 盯到 8 秒，把客户端迟到的 show 按回去、把焦点还给原窗口。三态实测：托盘态一帧不露、最小化态只在屏外动、可见态位置不动且不抢焦点。
- **跳完进度后顶部一条 61～62 行的白带永远不消**。真身是客户端那 4 个 `WS_POPUP + WS_EX_TRANSPARENT` 的 `OrpheusShadow` 边框窗（顶边那个 1239×64，覆盖窗口顶部 32 逻辑像素）：正常状态它们压在主窗口下面只露出一圈柔化阴影，客户端从最小化 restore 时会把它们排到主窗口**上面**，于是一片纯白。z 序压底当场有效但下次 restore 会复位；`RGN_DIFF` 只能降到 13 行；nudge / invalidate / 缩放 / 显隐 / 最大化再还原全部无效或极不稳定。唯一持久的是把它们的 visible region 清空——代价是窗口外沿那圈阴影没了，用户拖进度时察觉不到。`MuteShadows()` 在投递前调用，且不恢复。
- **1×1 park 是白带的另一半来源，已整体删除**。早期为了不让客户端 restore 到屏幕中央，把 `rcNormalPosition` 改成 `(0,0,1,1)`；CEF 会照着这份 geometry 重新 layout，等拉回 1175×940 时自绘标题栏层和那 8 个阴影窗不跟着重排。另外 `SetWindowPlacement` 在隐藏态会把窗口「写活」（`vis` 从 false 变 true，屏幕上多出一个 1×1 的小点）。现在只用 region + alpha。
- **「用户自己点任务栏打开窗口」被按回最小化**。原来的判据一个都不成立：`GetLastInputInfo` 的 idle 会被客户端自己 show 打回 0–30 ms；「前台是 shell」在窗口被按回最小化后恒为真（静置 2 秒就误判）；「从最小化变普通窗口」客户端自己 show 也造成它。现在只认一条证据：**光标在外壳上 + 左键按着**（`CursorOnShell()` + `GetAsyncKeyState(0x01)`）。外壳判定还得回退到「光标落在 `Shell_TrayWnd` 矩形内」——本机任务栏上盖着微信的 `Qt51514QWindowIcon`，`WindowFromPoint` 命中它会让类名判定失手。
- **守卫退出后窗口停在「可见、非最小化、挂在屏外」的透明空壳**。旧的「整个守卫只按回一次」让 `PressBacks = 1` 之后再也不管，客户端把窗口放在 `-25600, 159×27` 的占位几何上却报 `ico=False`。改成每拍都按（上限 40 次），按够次数就交给收尾去摆正；收尾改成「查到 `IsIconic` 为真为止」重试（8 次 × 40 ms）。
- **`rcNormalPosition` 被写成最小化的假几何**。客户端某一拨 show 会顺手把 `rcNormalPosition` 写成 `-25600, 159×27`，不补的话用户下次还原出来是个 159×27 的小条、所有按钮都点不到。收尾在确认真的按回去之后，检查 `rcNormalPosition` 是否退化成 `< 200 px` 或 `<= -20000`，是就用 `SetNormalRect` 写回原矩形（最小化态下 `SetWindowPlacement` 只改 `rcNorm`、不动 `showCmd`，实测持久）。
- **守卫收敛太早**：`QUIET_MS = 1500` 在几拨 show 之间长达 4 秒的空档里就收工，漏掉 7.3 秒那拨。改成 `elapsed >= LATE_MS(8200) && quiet >= 1500`。
- **z 序纠正反而把窗口顶到最前**：`SetWindowPos` 的 `hWndInsertAfter = NULL` 等于 `HWND_TOP`，而 `GetWindow(hwnd, GW_HWNDNEXT)` 在窗口已经是最上层时返回 NULL。新增 `ZInsert`（NULL 时改用 `HWND_BOTTOM`）。
- **豁免期把遮罩一起关掉**：`userGrace` 原本同时关掉 blind / ghost / MuteShadows / `needGuard`，于是「刚被用户点开过」的 8 秒里再 seek 就完全裸奔。改成只关「按回」，遮罩与 z 纠正照做（`Guard.NoPressBack`）。
- **`needGuard` 含 `!wasFront` 导致前台时不守**：窗口正好在前台时反而不起守卫，那几拨 show 无人处理。去掉这个条件。
- **helper 起不来时整个插件像坏了**：`lib/backend.mjs` 原来裸名 `spawn('powershell.exe')`，而某些宿主进程的 `PATH` 里没有 `C:\Windows\System32`（实测 DSH 后端 PATH 只有 Python / npm / Ollama / PortableGit），于是 `ENOENT`。现在按 `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` 解析绝对路径；用户显式配了带路径的 `powershellPath` 就照用。
- **`seek-unsupported` 的措辞**改为「车道既没有时间轴也没有 orpheus 协议通道」——它不再等价于「native 车道」。

### Known limitations

- 跳进度会起一个短命的 `cloudmusic.exe`：协议命令要走客户端自己的 `--webcmd` 入口，第二条进程把消息转交主进程后约 1 秒内自行退出（日志 `orpheus_runner.cpp(535)] Another client is exist.`）。松手才发一次，不是连续发。
- 跳进度时会短暂压制客户端窗口（客户端收到消息必弹窗，见上）。托盘态一帧不露，最小化态只在屏外动。
- 清空 `OrpheusShadow` 的 region 之后，窗口外沿那圈柔化阴影**不再恢复**——恢复即刻白边就回来。用户拖进度时察觉不到。

## [0.2.0] - 2026-11-08

首个公开版本（0.1.0 是内部开发版，未曾发布到 npm，也没有对外仓库）。

### Added

- **dsh 桌面版（dsh-desktop）适配**。桌面版不是另一份代码，是另一个 profile（`--profile desktop`）+ Electron 壳 + `WebContentsView` 加载同一个 Web UI，所以悬浮框、歌词、音量、模型工具全都原样可用 —— `client.js` 一行都没改。真正需要适配的是**传输层**：桌面版捆绑的 dsh 是 `0.1.0-rc.6`，那代 `connection` 只有 `get rpc()`，没有 `get fetch()` / `registerFetchRoute`（实测 `0.1.0-rc.6 / rc.7 / rc.8 / 0.1.1-rc.1` 全为 0，`0.1.5-rc.1` 才出现），所以原实现会直接「6 条路由全挂不上」。
- **`lib/transport.mjs`：三条传输车道，自动挑**。
  - `fetch`：`connection.fetch.register` 存在时用它，行为与 0.1.0 完全一致（宿主的 owner-peer 鉴权）。
  - `webserver`：否则用 `ctx.webServer.register({ kind:'exact' })`。`webServer` 在两代里签名一致，`match()` 都是「先 exact 表、再最长前缀」，所以自己注册的精确路径会先于 connection 的 `/api` 前缀命中，也不会把整个 `/api` 抢走。内部做 Fetch↔Node 适配（`Request`/`Response` ↔ `IncomingMessage`/`ServerResponse`），带 64 KiB body 上限（超限 413）、方法闸（405 + `allow`）、异常兜底（500 不泄栈）、注册前自愈残留同名路由。
  - `none`：两者都没有时只记日志，插件其余部分照常工作。
- **旧世代车道的信任栅栏**（绕开 connection 就没有 cookie 鉴权了，必须自己补）：① 自校验永远先跑 —— Host 必须回环（`localhost` / `*.localhost` / `127.0.0.0/8` 逐段校验，防 `127.0.0.1.evil.com` / `[::1]`），或 `DSH_TRUSTED_HOSTS` 白名单；`Sec-Fetch-Site: cross-site` 一律 403；带 `Origin` 必须与 Host 同源。② 宿主 `connection.requestRejection` 可用就委托、返回码照用，**抛异常按拒绝**（不 fail-open）。③ 都没有就只靠 ①，并在挂载时 warn。
- **`scripts/enable-desktop.mjs`**：桌面版每次启动都无条件重写 `profiles/desktop/package.json` 与它的 patch 层（`prepareDesktopProfile()`），手改活不过一次启动。脚本改为 ① 建 `profiles/desktop/node_modules/dsh-cloudmusic-player` junction（`installPlugin()` 不清邻居），② 往 `~/.dsh/cordis.patch.yml`（home 层，桌面版不覆盖）追加带标记的 insert，`disabled: !!js "!ctx.loader.entries().some((e) => e.options.name === '@dsh-desktop/client')"` —— 只在桌面 profile 激活，否则 web profile 会插第二个实例、两条车道抢同一批 exact 路由。幂等，支持 `--check` / `--remove`。
- `/health` 与模型工具 `health` 新增 `transport` / `transportNote`，一眼看出走的是哪条车道。
- `test/transport.test.mjs`：21 条，覆盖车道选择、Fetch↔Node 适配、body 上限、方法闸、异常兜底、`selfFence` 的六类边界（相似域名、非回环、cross-site、跨源 Origin、白名单）、宿主栅栏的委托/拒绝/抛异常三条路径。`npm test` 现为 **72 条**（elog 26 + lyrics 25 + transport 21）。
- `scripts/sync-github.ps1`（`npm run sync`）：一次性上传之后的日常同步。按「先确认仓库、再补 remote、再看有没有改动、最后 push」的顺序做，**origin 丢了会自动从 `package.json` 的 `repository.url` 补回** —— 目录被搬走、`.git` 没跟过来时，`git clone` 之后一条命令就能重新接上。暂存区里出现 `node_modules` 或 `.env` 直接拒绝提交。
- `docs/DESIGN.md`：实现层的完整说明（架构、三个传输车道怎么来的、Core Audio 的 vtable 与 COM 封送坑、elog 编解码与状态机边界、性能数字、完整排错表）。README 只留上手要用的部分。
- `.gitattributes`：仓库内统一 LF。本机 `core.autocrlf=true`，而 `lib/helper.ps1` 必须保持 LF + UTF-8 BOM 才能在 PowerShell 5.1 下正确读到中文注释。

### Changed

- `engines.dsh`：`>=0.1.7-rc.1` → **`>=0.1.0-rc.6`**。`0.1.0-rc.6` 语义上小于原下限，而它正是桌面版捆绑的版本；rc.6 本身不校验 `engines`，但放宽后将来桌面版打包更新版宿主也不会被拒。
- 大窗口里歌手名后面不再跟「客户端热键通道」/「系统媒体会话」——那行字在挤歌名的宽度，而通道信息本来只有模型工具 `status` 与 `health?deep=1` 需要。副标题现在只放歌手（没歌手就退到专辑名），拿不到时整行不渲染，不再留一条 16 px 的空行。

## [0.1.0] - 2026-11-07

首个可用版本。

### Added

- **悬浮播放器**（`shell.overlay` 槽，`position: fixed`）：拖动定位、收起成小胶囊、位置记进 localStorage。
- **两条控制车道，自动选**：
  - `smtc`：客户端向 Windows 注册了系统媒体会话时，直接调 `GlobalSystemMediaTransportControlsSession`（能读时间轴、能 seek）。
  - `native`：客户端没注册（网易云桌面版在 Win10 上就是这个情况）时，歌名/歌手/进度来自 `cloudmusic.elog`，控制通过 `keybd_event` 发 `Ctrl+Alt+P` / `Ctrl+Alt+←` / `Ctrl+Alt+→`，**只作用于网易云自己**。窗口标题 + 音频峰值退为日志不可用时的兜底。
- **真实时间轴（`lib/elog.mjs`）**：网易云 3.x 不注册 SMTC，但会把自己的播放事件写进 `%LOCALAPPDATA%\NetEase\CloudMusic\cloudmusic.elog`（逐字节替换的弱加密）。新模块解码这个日志并回放状态机，拿到**曲目 / `songId` / 时长 / 精确到毫秒的播放位置 / 暂停继续 / seek**。冷启动解码 8.9 MB、3 万行实测 **14–15 ms**；之后每 400 ms 只读新增尾巴（按字节保留半行，不会把 UTF-8 汉字劈坏；文件轮转变小时自动重预载）。从尾部按 1 MB 块向前扫，最多 16 MB，找到最近一条曲目事件就停 —— 日志再大也不会全量读。只读事件行，**不读也不落盘** `musicurl`（带签名的播放地址），不登录、不碰 cookie。解码表是按实测字节反推出来的位运算公式。
- **播放控制**：上一首 / 播放暂停 / 下一首 / 跳进度（跳进度仅 `smtc` 车道可用）。
- **音量**：`APP` 只调网易云自己的音量（枚举音频会话 → `IAudioSessionControl2.GetProcessId` 命中 pid → `ISimpleAudioVolume`），`SYS` 调系统端点音量（`IAudioEndpointVolume`）；支持静音切换；拖动会合并请求。两路是**各自独立的读数**，`/state` 同时返回 `volume` 与 `systemVolume`，界面按当前作用域显示对应那一路。
- **滚动歌词**：有 `songId` 时直接 `?songId=` 取词（无匹配歧义），否则按歌名 + 歌手 + 时长搜索；LRC 解析（一行多时间戳、`[mm:ss:xx]` 老格式都支持），当前行居中高亮、上下淡出；两车道都用 `serverTime` 做本地插值，不是两秒跳一格。
- **外语歌叠中文译文**：歌词接口的 `tlyric` 与 `lrc` 同格式（各带时间戳），按时间戳逐行配对后每行多一个 `tr`，悬浮框里外语原文下面显示一行小字中文。配对规则：时间戳精确相等的直接配；其余走 ≤60 ms 最近邻；译文与原文相同、译文为空、原文是间奏空行都不附加 —— 宁缺不错，窗口再开大就会把相邻两句错配。中文歌的 `tlyric` 本来就是空的，所以**不需要判语种**。实测 God knows 39/39、たぶん 62/62 全精确，Ref:rain 56 精确 + 1 条落在 60 ms 内。行高按行算（单行 22 px / 双行 34 px），滚动位移按实际累计高度累加，双行不会把高亮顶偏。开关 `lyricsTranslation`，默认开。歌词缓存 schema 升到 2 —— 旧缓存会在下次取词时作废重取，否则 30 天内还在看没有译文的旧数据。
- **常驻助手**：`lib/helper.ps1` 一个 `powershell.exe` 进程，JSONL over stdin/stdout。冷启动 399–556 ms，之后 `state` 7–130 ms（native 车道要采样峰值）、调音量 6–12 ms。
- **6 条同源 HTTP 路由**：`/api/cloudmusic-player/{state,action,volume,lyrics,health,restart}`，走 `connection.fetch.register` 过宿主信任栅栏。
- **模型工具** `cloudmusic_player`：`status / play / pause / toggle / next / prev / seek / volume / mute / lyrics / health`。
- **自检路由** `health?deep=1`：列出全部 SMTC 会话、全部音频会话（pid / 进程名 / 音量 / 静音）、每个网易云进程的窗口标题与峰值、当前热键、PowerShell 版本、助手 stderr 尾巴 —— 换机器时靠它定位 `processName` / `aumidPattern` / 热键是否对得上。
- **歌词磁盘缓存**：`<DSH_HOME>/cloudmusic-player/lyrics/<songId>.json`，TTL 30 天，超过 400 个文件按 mtime 清理。
- **可移植后端层**：`lib/backend.mjs` 里一个对象就是一个平台。非 Windows 自动降级为「只有 UI + 歌词」。

### Fixed

- **播放控制会打到别的程序**：早先的会话挑选逻辑有「系统里只有一个媒体会话就用它」这条兜底，而网易云根本不注册 SMTC，于是它接管了浏览器里正在播的视频 —— 按暂停暂停的是 B 站。现在只认 AUMID 正则或进程名命中，无命中就如实报「没有可控制的会话」，**绝不碰别人的会话**。
- **音量串台**：`IAudioSessionManager2::GetSimpleAudioVolume` 的第二个参数是音频会话 ID 而不是进程 ID，传 pid 拿到的是调用进程自己的默认会话，导致改一次音量全系统跟着变。改成枚举会话 → `GetProcessId` 匹配 → 对同一个 COM 对象 `QueryInterface` 到 `ISimpleAudioVolume`。
- **界面语言永远回落中文**：宿主 `locale.getSnapshot()` 返回的是 `{ active, locales, revision }`，代码却读 `snap.id`。
- **歌名偶尔显示成 `GDI+ Window (cloudmusic.exe)`**：窗口标题挑选只取最长文本，切歌瞬间会冒出更长的调试窗口名。改为按特征打分（含 ` - `、可见、`Orpheus*` 类名加分；含 `.exe`、`GDI+`、`Default IME` 等直接淘汰）。
- **深色主题下主按钮「白底白图标」看不见**：`--dsw-alias-brand-primary` 在这套设计系统里不是品牌色而是**前景墨色**（浅色 `#0f1115`、深色 `#f9fafb`），拿它当实心按钮底色，深色下就是 `#f9fafb` 底 + `#fff` 图标，整个按钮糊成一个白块，全靠外发光才勉强看出是个圆。改用插件自有的强调色变量 `--nc-accent` / `--nc-accent-ink` / `--nc-surface`，按 `body[data-ds-dark-theme]` 切换。
- **放大界面 / 高 DPI 下按钮的对比度不够**：浅色主题的 `#e5484d` 压白图标只有 3.91:1、自身对卡片 3.84:1，不到 WCAG AA 的 4.5:1。浅色改用 `#d9383f`（白图标 4.58:1、对卡片 4.49:1），深色用 `#ff5a60` + 深墨图标 `#1a0506`（6.44:1）。卡片面层、滑杆圆环、图标按钮的 hover 底色也一并按主题给值，不再借用 `bg-overlay` / `bg-layer-2`。
- **滚动歌词看着不跟歌走**：三个原因叠在一起。(1) LRC 里歌前常有十几二十秒只有「作词/作曲/编曲/制作人」四行署名（每行 1 秒），这段时间高亮本来就该停着 —— 现在署名行不再参与高亮定位（`CREDIT_RE`），滚动位置仍跟着它们走，高亮则等第一句真歌词出现才亮起。(2) `native` 车道原来拿不到时间轴，时钟起点 =「插件第一次看到这首歌的一刻」，**中途打开面板或刷新页面时并不知道歌已经播到哪儿**，于是永久滞后 —— 现在从 `cloudmusic.elog` 回放出真实位置，起点问题从根上消失。(3) 日志不可用时仍有兜底：**点歌词任意一行**即以该行的 LRC 时间戳为锚点校准本地时钟，锚点按歌记进 localStorage（30 分钟过期）。实测（兜底路径）：点 `42730 ms` 那行 → 时间行从 `0:11` 跳到 `0:43`，刷新后从 `0:48` 继续。
- **`native` 车道按暂停「按不动」或「越按越乱」**：`native` 的播放/暂停是同一个切换键，助手只能靠音频峰值猜当前状态，而客户端暂停后有约 900 ms 淡出、恢复后约 1 s 淡入，这段时间峰值还像在播。现在发键前先把日志回放出的真实 `playing` 灌给助手（`{"cmd":"intent"}`），助手优先信它，2.6 秒内有效。
- **`SYS` 音量拖完立刻弹回原值**：服务端只回一路读数，且恒为「APP 优先」（`Get-Volume` 先找网易云的音频会话，找不到才退系统端点）。于是写系统端点时回读的仍是 APP 那一路，界面每两秒轮询一次就把滑块盖回去 —— 真机上系统端点 36%、APP 49%，拖到 70% 后立刻显示回 49%。现在 `/state` 与 `/volume` 同时返回 `volume`（APP）与 `systemVolume`（SYS），写入后回读**实际写的那一路**（`Get-VolumeAt $applied`），前端 `scopeNow` / `activeVol` 决定滑块、百分比、静音图标、`SYS`/`APP` 标签看哪一路。同一根因下 `SYS` 作用域的静音键以前切的是 APP 那一路，也一并修好。
- **系统端点静音静默失败**：`IAudioEndpointVolume::SetMute` 与 `ISimpleAudioVolume::SetMute` 的 `bool` 参数没标 `[MarshalAs(UnmanagedType.Bool)]`，COM 默认按 2 字节 `VARIANT_BOOL` 封送，槽位错位导致 `SetMute(true)` 抛异常、被 `catch` 吞掉后返回 `false` —— 表现为「点了静音没反应」。加上封送声明后三条路径（系统端点 / APP 会话）的 `SetMute` / `GetMute` HRESULT 全是 `0x0`。

### Known limitations

- 只有 Windows 有真实后端。macOS / Linux 上悬浮框与歌词可用，播放控制与音量显示「本机不支持」。
- 必须 PowerShell 5.1；PowerShell 7 无 WinRT 投影，`winrt: false`。
- `native` 车道不能拖 seek：位置是读出来的（准到毫秒），但「跳到某处」没有可用的热键通道，`canSeek` 恒为 false。
- `native` 车的进度依赖客户端日志 `cloudmusic.elog`。日志读不到（旧版客户端 / 关了日志 / 路径不同）时降级为「本地计时 + 点歌词校准」，那一刻起点只能是猜的（滞后量 = 打开前已播的时长）。日志编码若被客户端改成新算法，需要重新对解码表。
- `native` 车道的播放/暂停是**切换键**，为了不出现「想暂停却开始播」，发键前先看 2.6 秒内的「意图缓存」，
  没有意图才采 ~150 ms 峰值判定当前状态。之所以要意图缓存：客户端暂停后有约 900 ms 淡出、恢复后约 1 s 淡入，
  这段时间只看峰值会让状态来回跳、也会让连点两次暂停把歌放回来。极安静的段落仍可能误判（有意图时不受影响）。
- `native` 车道发键前**不抢前台焦点**（全局热键不需要焦点，抢焦点反而打断用户）。
- `native` 车道依赖客户端自己的全局快捷键，必须和插件配置里的三项一致；快捷键被别的程序抢走就按不动。没有采用 `VK_MEDIA_PLAY_PAUSE` 媒体键，因为它会连浏览器里的视频一起暂停。
- `native` 车的歌名来自客户端日志的曲目事件；日志不可用时退回窗口标题，按最后一个 ` - ` 切歌名/歌手（歌名本身含 ` - ` 时可能切错）。
- 不登录、不搜索、不建歌单 —— 只接管正在播放的那首。
- 有 `songId` 时歌词直取，无匹配歧义；只有日志不可用时才靠「标题 + 歌手必须一致 + 时长 ±8 秒」打分匹配，Live / 加长版可能被淘汰而显示「暂无歌词」（宁可空着也不给错词）。
- 有版权限制的曲目（如周杰伦部分作品）搜索接口只返回翻唱，匹配器会把候选全部淘汰。
- 歌词来自网易云 web 接口（非公开），可能限流或改字段。
- 译文的**内容**由网易云提供：某些外语歌没有 `tlyric`、只翻了副歌、或整首没翻，插件不做补译也不做机器翻译；原文与译文时间戳差超过 60 ms 的行不配对（宁缺不错），所以偶尔会有某句外语下面没有小字。
