const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, shell, screen, protocol } = require('electron')
const path = require('path')
const fs = require('fs')
const zlib = require('zlib')

const WINDOW_W = 200
const WINDOW_H = 220
const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.flac', '.webm'])
const AUDIO_MIME = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
}

app.setName('nero-padoru-pet')
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('enable-transparent-visuals')
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pet-audio',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
])

let win = null
let tray = null
let alwaysOnTop = true
let muted = false
let saveTimer = null
let watchTimer = null

function configFile() {
  return path.join(app.getPath('userData'), 'window-state.json')
}

function musicDir() {
  const dir = path.join(app.getPath('userData'), 'music')
  fs.mkdirSync(dir, { recursive: true })
  const note = path.join(dir, '把你的音频放在这里.txt')
  if (!fs.existsSync(note)) {
    fs.writeFileSync(
      note,
      '把 mp3、wav、ogg、m4a、flac 或 webm 放在这个文件夹里。\n桌宠会改播这里的音频，播放速度跟着转速变化。\n这个文件夹在应用数据目录中，不会进入项目仓库。请只放入你有权使用的音频。\n',
      'utf8',
    )
  }
  return dir
}

function loadState() {
  try {
    const data = JSON.parse(fs.readFileSync(configFile(), 'utf8'))
    if (typeof data.alwaysOnTop === 'boolean') alwaysOnTop = data.alwaysOnTop
    if (typeof data.muted === 'boolean') muted = data.muted
    return data
  } catch {
    return {}
  }
}

function saveNow() {
  if (!win || win.isDestroyed()) return
  const [x, y] = win.getPosition()
  try {
    fs.mkdirSync(path.dirname(configFile()), { recursive: true })
    fs.writeFileSync(configFile(), JSON.stringify({ x, y, alwaysOnTop, muted }))
  } catch (err) {
    console.error('save-state', err.message)
  }
}

function saveSoon() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 180)
}

function listTracks() {
  const dir = musicDir()
  return fs.readdirSync(dir)
    .filter((name) => AUDIO_EXT.has(path.extname(name).toLowerCase()))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      name,
      url: `pet-audio://local/${encodeURIComponent(name)}`,
    }))
}

function resolveTrack(requestUrl) {
  const url = new URL(requestUrl)
  const name = path.basename(decodeURIComponent(url.pathname))
  const ext = path.extname(name).toLowerCase()
  if (!name || name === '.' || name === '..' || !AUDIO_EXT.has(ext)) return null
  const root = fs.realpathSync(musicDir())
  const file = path.join(root, name)
  if (path.dirname(file) !== root) return null
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null
  return { file, ext }
}

function readRange(file, start, end) {
  const length = end - start + 1
  const buffer = Buffer.alloc(length)
  const fd = fs.openSync(file, 'r')
  try {
    fs.readSync(fd, buffer, 0, length, start)
  } finally {
    fs.closeSync(fd)
  }
  return buffer
}

function registerAudioProtocol() {
  protocol.handle('pet-audio', (request) => {
    try {
      const track = resolveTrack(request.url)
      if (!track) return new Response('not found', { status: 404 })
      const size = fs.statSync(track.file).size
      if (size > 80 * 1024 * 1024) return new Response('too large', { status: 413 })
      const type = AUDIO_MIME[track.ext] || 'application/octet-stream'
      const range = request.headers.get('range')
      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range)
        if (!match) return new Response('bad range', { status: 416 })
        const start = Number(match[1])
        const end = match[2] ? Math.min(Number(match[2]), size - 1) : Math.min(start + 1024 * 1024 - 1, size - 1)
        if (start >= size || end < start) return new Response('bad range', { status: 416 })
        const chunk = readRange(track.file, start, end)
        return new Response(chunk, {
          status: 206,
          headers: {
            'Content-Type': type,
            'Content-Length': String(chunk.length),
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Accept-Ranges': 'bytes',
          },
        })
      }
      return new Response(fs.readFileSync(track.file), {
        status: 200,
        headers: {
          'Content-Type': type,
          'Content-Length': String(size),
          'Accept-Ranges': 'bytes',
        },
      })
    } catch (err) {
      console.error('pet-audio', err.message)
      return new Response('error', { status: 500 })
    }
  })
}

function notifyMusic() {
  if (win && !win.isDestroyed()) win.webContents.send('music-changed')
}

function watchMusic() {
  try {
    fs.watch(musicDir(), () => {
      clearTimeout(watchTimer)
      watchTimer = setTimeout(notifyMusic, 200)
    })
  } catch (err) {
    console.error('watch-music', err.message)
  }
}

function positionFor(state) {
  const savedX = Number(state.x)
  const savedY = Number(state.y)
  const visible = Number.isFinite(savedX) && Number.isFinite(savedY) && screen.getAllDisplays().some((display) => {
    const area = display.workArea
    return savedX > area.x - 160 && savedY > area.y - 220 && savedX < area.x + area.width - 40 && savedY < area.y + area.height - 40
  })
  if (visible) return { x: Math.round(savedX), y: Math.round(savedY) }
  const area = screen.getPrimaryDisplay().workArea
  return {
    x: Math.round(area.x + area.width - WINDOW_W - 28),
    y: Math.round(area.y + area.height - WINDOW_H - 28),
  }
}

function createWindow() {
  const state = loadState()
  const pos = positionFor(state)
  const verify = process.env.NERO_VERIFY === '1'
  win = new BrowserWindow({
    width: WINDOW_W,
    height: WINDOW_H,
    x: pos.x,
    y: pos.y,
    useContentSize: true,
    frame: false,
    transparent: true,
    alwaysOnTop,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    thickFrame: false,
    roundedCorners: false,
    show: false,
    backgroundColor: '#00000000',
    title: '尼禄桌宠',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  win.setAlwaysOnTop(alwaysOnTop, 'floating')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.on('move', saveSoon)
  win.once('ready-to-show', () => {
    win.setContentSize(WINDOW_W, WINDOW_H)
    win.show()
  })
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    trace(`console ${level} ${sourceId}:${line} ${message}`)
  })
  win.webContents.on('did-fail-load', (_event, code, desc, url) => {
    trace(`fail-load ${code} ${desc} ${url}`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    trace(`render-gone ${details.reason}`)
  })
  const pageReady = new Promise((resolve) => {
    win.webContents.once('did-finish-load', resolve)
  })
  win.loadFile('index.html', verify ? { query: { verify: '1' } } : undefined)
  if (verify) {
    pageReady.then(() => {
      trace('did-finish-load')
      runVerify().catch((err) => {
        trace(`verify-failed ${err && err.stack ? err.stack : err}`)
        console.error('verify-failed', err && err.stack ? err.stack : err)
        app.exit(2)
      })
    })
  }
}

function crcTable() {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
}

const CRC_TABLE = crcTable()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type)
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

function trayPng(size = 32) {
  const stride = size * 4 + 1
  const raw = Buffer.alloc(stride * size)
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0
    for (let x = 0; x < size; x++) {
      const dx = x - cx
      const dy = y - cy
      const dist = Math.hypot(dx, dy)
      if (dist > size * 0.48) continue
      let r = 229
      let g = 57
      let b = 74
      if (dy < -1) {
        r = 240
        g = 180
        b = 50
      }
      if (dy > -2 && dist < size * 0.32) {
        r = 255
        g = 224
        b = 204
      }
      const eyeY = cy + 1
      if (Math.hypot(x - (cx - 5), y - eyeY) < 1.7 || Math.hypot(x - (cx + 5), y - eyeY) < 1.7) {
        r = 44
        g = 36
        b = 32
      }
      const o = y * stride + 1 + x * 4
      raw[o] = r
      raw[o + 1] = g
      raw[o + 2] = b
      raw[o + 3] = 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function sendTray(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

function setMuted(value) {
  muted = !!value
  sendTray('muted', muted)
  saveSoon()
  rebuildTray()
}

function setTop(value) {
  alwaysOnTop = !!value
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(alwaysOnTop, 'floating')
  saveSoon()
  rebuildTray()
}

function rebuildTray() {
  if (!tray) return
  const menu = Menu.buildFromTemplate([
    { label: '静音', type: 'checkbox', checked: muted, click: (item) => setMuted(item.checked) },
    { label: '恢复转速', click: () => sendTray('reset-speed') },
    { label: '置顶', type: 'checkbox', checked: alwaysOnTop, click: (item) => setTop(item.checked) },
    {
      label: '打开音乐文件夹',
      click: async () => {
        const dir = musicDir()
        const error = await shell.openPath(dir)
        if (error) console.error('open-music-folder', error)
        notifyMusic()
      },
    },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ])
  tray.setContextMenu(menu)
}

function createTray() {
  try {
    const image = nativeImage.createFromBuffer(trayPng(32))
    if (image.isEmpty()) throw new Error('empty tray icon')
    tray = new Tray(image.resize({ width: 22, height: 22 }))
    tray.setToolTip('尼禄桌宠')
    rebuildTray()
    tray.on('click', () => tray.popUpContextMenu())
  } catch (err) {
    console.error('tray-failed', err.message)
    tray = null
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function trace(message) {
  try {
    fs.appendFileSync('/tmp/nero-main.log', `${new Date().toISOString()} ${message}\n`)
  } catch {
    /* logging must not break the pet */
  }
}

async function runVerify() {
  const logs = []
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) logs.push(String(message))
  })
  trace('verify-start')
  await sleep(250)
  const probe = await win.webContents.executeJavaScript('({href:location.href, has:typeof window.__nero})')
  trace(`probe ${JSON.stringify(probe)}`)
  const before = await win.webContents.executeJavaScript('window.__nero.snapshot()')
  trace(`spin-before clock=${before.spinClock} frame=${before.frame}`)
  await sleep(420)
  const afterSpin = await win.webContents.executeJavaScript('window.__nero.snapshot()')
  trace(`spin-after clock=${afterSpin.spinClock} frame=${afterSpin.frame} mode ${afterSpin.mode}`)
  const spinDelta = afterSpin.spinClock - before.spinClock

  await win.webContents.executeJavaScript('window.__nero.pose(0)')
  await sleep(80)
  const shotPath = process.env.NERO_SHOT
  if (shotPath) {
    fs.mkdirSync(path.dirname(shotPath), { recursive: true })
    trace('capture-start')
    try {
      let timer
      const image = await Promise.race([
        win.webContents.capturePage(),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('capture-timeout')), 8000)
        }),
      ]).finally(() => clearTimeout(timer))
      fs.writeFileSync(shotPath, image.toPNG())
      trace(`capture-bytes ${fs.statSync(shotPath).size}`)
    } catch (err) {
      trace(`capture-failed ${err && err.message ? err.message : err}`)
      logs.push(String(err && err.message ? err.message : err))
    }
  }

  const whipped = await win.webContents.executeJavaScript('window.__nero.flickBody()')
  await sleep(60)
  const afterWhip = await win.webContents.executeJavaScript('window.__nero.snapshot()')
  await win.webContents.executeJavaScript('window.__nero.patDown()')
  await sleep(420)
  const beforePat = await win.webContents.executeJavaScript('window.__nero.snapshot()')
  await win.webContents.executeJavaScript('window.__nero.patUp()')
  await sleep(40)
  const afterPat = await win.webContents.executeJavaScript('window.__nero.snapshot()')

  const wavName = 'verify-beep.wav'
  const wavPath = path.join(musicDir(), wavName)
  fs.writeFileSync(wavPath, tinyWav())
  notifyMusic()
  await sleep(500)
  await win.webContents.executeJavaScript('window.__nero.syncMusic()')
  const withFile = await win.webContents.executeJavaScript('window.__nero.snapshot()')
  fs.rmSync(wavPath, { force: true })
  notifyMusic()
  await sleep(200)
  await win.webContents.executeJavaScript('window.__nero.syncMusic()')
  const restored = await win.webContents.executeJavaScript('window.__nero.snapshot()')

  const bounds = win.getBounds()
  const content = win.getContentBounds()
  const report = {
    bounds,
    content,
    alwaysOnTop: win.isAlwaysOnTop(),
    spinDelta,
    rateBefore: afterSpin.rate,
    rateAfterWhip: afterWhip.rate,
    whipAction: whipped.lastAction,
    rateBeforePat: beforePat.rate,
    rateAfterPat: afterPat.rate,
    patAction: afterPat.lastAction,
    playbackAfterWhip: afterWhip.playbackRate,
    audioState: afterWhip.audioState,
    fileMode: withFile.mode,
    fileRate: withFile.playbackRate,
    restoredMode: restored.mode,
    shot: shotPath || null,
    shotBytes: shotPath && fs.existsSync(shotPath) ? fs.statSync(shotPath).size : 0,
    tray: !!tray,
    logs,
  }
  report.ok = Math.abs(content.width - WINDOW_W) <= 2
    && Math.abs(content.height - WINDOW_H) <= 2
    && report.alwaysOnTop === true
    && spinDelta > 200
    && afterWhip.rate > afterSpin.rate + 0.35
    && whipped.lastAction === 'whip'
    && afterPat.rate < beforePat.rate * 0.85
    && afterPat.lastAction === 'headpat'
    && afterWhip.playbackRate != null
    && Math.abs(afterWhip.playbackRate - afterWhip.rate) < 0.2
    && withFile.mode === 'user'
    && restored.mode === 'bundled'
    && report.shotBytes > 1000
  const out = process.env.NERO_REPORT || '/tmp/nero-verify.json'
  fs.writeFileSync(out, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
  app.exit(report.ok ? 0 : 2)
}

function tinyWav() {
  const sr = 22050
  const seconds = 0.4
  const samples = Math.floor(sr * seconds)
  const data = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) {
    const env = Math.min(1, i / 200, (samples - i) / 200)
    const sample = Math.sin((2 * Math.PI * 523.25 * i) / sr) * 0.25 * env
    data.writeInt16LE(Math.round(sample * 32767), i * 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sr, 24)
  header.writeUInt32LE(sr * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

if (process.env.NERO_VERIFY !== '1') {
  const locked = app.requestSingleInstanceLock()
  if (!locked) app.quit()
  app.on('second-instance', () => {
    if (!win || win.isDestroyed()) return
    if (!win.isVisible()) win.show()
    win.focus()
  })
}

app.whenReady().then(() => {
  loadState()
  registerAudioProtocol()
  musicDir()
  watchMusic()
  createWindow()
  createTray()
  trace(`ready tray=${!!tray}`)

  ipcMain.on('move-by', (_event, dx, dy) => {
    if (!win || win.isDestroyed()) return
    if (typeof dx !== 'number' || typeof dy !== 'number') return
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    const [x, y] = win.getPosition()
    const area = screen.getDisplayNearestPoint({ x, y }).workArea
    const nx = Math.round(clamp(x + Math.max(-800, Math.min(800, dx)), area.x, area.x + area.width - WINDOW_W))
    const ny = Math.round(clamp(y + Math.max(-800, Math.min(800, dy)), area.y, area.y + area.height - WINDOW_H))
    win.setPosition(nx, ny)
  })
  ipcMain.on('move-to', (_event, x, y) => {
    if (!win || win.isDestroyed()) return
    if (typeof x !== 'number' || typeof y !== 'number') return
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    const area = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea
    const nx = Math.round(clamp(x, area.x, area.x + area.width - WINDOW_W))
    const ny = Math.round(clamp(y, area.y, area.y + area.height - WINDOW_H))
    win.setPosition(nx, ny)
  })
  ipcMain.handle('get-layout', () => {
    if (!win || win.isDestroyed()) return { x: 0, y: 0, w: WINDOW_W, h: WINDOW_H, work: screen.getPrimaryDisplay().workArea }
    const [x, y] = win.getPosition()
    const area = screen.getDisplayNearestPoint({ x, y }).workArea
    return { x, y, w: WINDOW_W, h: WINDOW_H, work: area }
  })
  ipcMain.handle('cursor-point', () => screen.getCursorScreenPoint())
  ipcMain.handle('list-music', () => listTracks())
  ipcMain.handle('get-state', () => ({ muted, alwaysOnTop }))
})

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

app.on('before-quit', saveNow)
app.on('window-all-closed', () => app.quit())
