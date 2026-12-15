const MIN_RATE = 0.35
const MAX_RATE = 8
const BASE_DEG_PER_SEC = 360
const DIZZY_RATE = 4
const FLICK_PX_PER_MS = 0.85

const appEl = document.getElementById('app')
const sprite = document.getElementById('sprite')
const viewFront = document.getElementById('view-front')
const viewSide = document.getElementById('view-side')
const viewBackQuarter = document.getElementById('view-back-quarter')
const viewBack = document.getElementById('view-back')
const comboEl = document.getElementById('combo')
const moodEl = document.getElementById('mood')
const streakEl = document.getElementById('streak')
const fxEl = document.getElementById('fx')

const bridge = window.pet || {
  moveBy() {},
  listMusic: async () => [],
  getState: async () => ({ muted: false }),
  onMusicChanged() {},
  onResetSpeed() {},
  onMuted() {},
}

let rate = 1
let angle = 0
let paused = false
let muted = false
let mode = 'generated'
let currentName = null
let combo = 0
let lastWhipAt = 0
let comboUntil = 0
let happyUntil = 0
let stumbleT = 0
let stumbleLock = 0
let easeBoost = 0
let ornamentsGone = false
let particleAcc = 0
let lastAction = 'none'
let gesture = null

let audioCtx = null
let master = null
let musicGain = null
let loopBuffer = null
let source = null
let builtinOn = false
let htmlAudio = null

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function envelope(t, dur) {
  const attack = 0.018
  const release = 0.04
  if (t < attack) return t / attack
  if (t > dur - release) return Math.max(0, (dur - t) / release)
  return 1
}

function composeLoop(ctx) {
  const sr = ctx.sampleRate
  const quarter = 60 / 126
  const melody = [
    [392.0, quarter * 0.5],
    [493.88, quarter * 0.5],
    [587.33, quarter],
    [523.25, quarter * 0.5],
    [440.0, quarter * 0.5],
    [349.23, quarter],
    [392.0, quarter * 0.5],
    [440.0, quarter * 0.5],
    [493.88, quarter * 0.5],
    [587.33, quarter * 1.5],
    [523.25, quarter * 0.5],
    [392.0, quarter],
  ]
  const bass = [
    [196.0, quarter * 2],
    [174.61, quarter * 2],
    [196.0, quarter * 2],
    [130.81, quarter * 2],
  ]
  const total = melody.reduce((sum, note) => sum + note[1], 0)
  const length = Math.floor(sr * total)
  const buffer = ctx.createBuffer(1, length, sr)
  const data = buffer.getChannelData(0)

  function addVoice(notes, gain, shape) {
    let cursor = 0
    for (const [freq, dur] of notes) {
      const start = Math.floor(cursor * sr)
      const end = Math.min(length, Math.floor((cursor + dur) * sr))
      for (let i = start; i < end; i++) {
        const t = (i - start) / sr
        const env = envelope(t, dur)
        let sample
        if (shape === 'tri') {
          const phase = (freq * i) / sr
          const wrapped = phase - Math.floor(phase)
          sample = 2 * Math.abs(2 * wrapped - 1) - 1
        } else {
          sample = Math.sin((2 * Math.PI * freq * i) / sr)
        }
        data[i] += sample * env * gain
      }
      cursor += dur
    }
  }

  addVoice(melody, 0.22, 'tri')
  addVoice(bass, 0.12, 'sine')

  const fade = Math.floor(sr * 0.012)
  for (let i = 0; i < fade; i++) {
    const g = i / fade
    data[i] *= g
    data[length - 1 - i] *= g
  }
  let peak = 0
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(data[i]))
  if (peak > 0.9) {
    const norm = 0.9 / peak
    for (let i = 0; i < length; i++) data[i] *= norm
  }
  return buffer
}

function ensureAudio() {
  if (audioCtx) return audioCtx
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null
  audioCtx = new Ctx()
  master = audioCtx.createGain()
  master.gain.value = 0.32
  musicGain = audioCtx.createGain()
  musicGain.gain.value = muted ? 0 : 1
  musicGain.connect(master)
  master.connect(audioCtx.destination)
  loopBuffer = composeLoop(audioCtx)
  return audioCtx
}

function applyMute() {
  if (musicGain) musicGain.gain.value = muted ? 0 : 1
  if (htmlAudio) htmlAudio.muted = muted
}

function applyRate() {
  const playback = clamp(rate, MIN_RATE, MAX_RATE)
  if (mode === 'generated' && source) source.playbackRate.value = playback
  if (htmlAudio && (mode === 'bundled' || mode === 'user')) {
    try {
      htmlAudio.playbackRate = playback
    } catch {
      /* some decoders reject a rate until metadata is ready */
    }
  }
}

function startBuiltin() {
  const ctx = ensureAudio()
  if (!ctx || !loopBuffer || builtinOn) {
    mode = builtinOn ? 'builtin' : mode
    return
  }
  source = ctx.createBufferSource()
  source.buffer = loopBuffer
  source.loop = true
  source.playbackRate.value = clamp(rate, MIN_RATE, MAX_RATE)
  source.connect(musicGain)
  source.start()
  builtinOn = true
  mode = 'generated'
  currentName = null
  if (paused) ctx.suspend()
}

function stopBuiltin() {
  if (source) {
    try { source.stop() } catch { /* already stopped */ }
    try { source.disconnect() } catch { /* already disconnected */ }
  }
  source = null
  builtinOn = false
}

function stopFile() {
  if (!htmlAudio) return
  htmlAudio.pause()
  htmlAudio.removeAttribute('src')
  htmlAudio.load()
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => {
      setTimeout(() => reject(new Error(label)), ms)
    }),
  ])
}

async function playUrl(track, nextMode) {
  stopBuiltin()
  if (!htmlAudio) {
    htmlAudio = new Audio()
    htmlAudio.loop = true
    htmlAudio.preload = 'auto'
  }
  htmlAudio.preservesPitch = false
  htmlAudio.mozPreservesPitch = false
  htmlAudio.webkitPreservesPitch = false
  htmlAudio.src = track.url
  htmlAudio.playbackRate = clamp(rate, MIN_RATE, MAX_RATE)
  htmlAudio.muted = muted
  mode = nextMode
  currentName = track.name
  if (!paused) await withTimeout(htmlAudio.play(), 3000, 'play-timeout')
}

async function startDefaultMusic() {
  try {
    await playUrl({ name: 'happy-loop.mp3', url: 'assets/happy-loop.mp3' }, 'bundled')
  } catch (err) {
    console.error('bundled-audio-failed', err && err.message ? err.message : err)
    currentName = null
    stopFile()
    startBuiltin()
  }
}

async function syncMusic() {
  let files = []
  try {
    files = await bridge.listMusic()
  } catch {
    files = []
  }
  if (!files.length) {
    if (mode === 'user') {
      currentName = null
      stopFile()
      await startDefaultMusic()
    }
    return mode
  }
  const next = files[0]
  if (mode === 'user' && currentName === next.name) {
    applyRate()
    return mode
  }
  try {
    await playUrl(next, 'user')
  } catch (err) {
    console.error('user-audio-failed', err && err.message ? err.message : err)
    currentName = null
    stopFile()
    await startDefaultMusic()
  }
  return mode
}

function setPaused(next) {
  paused = next
  if (paused) {
    if (mode === 'generated') audioCtx?.suspend()
    else htmlAudio?.pause()
    return
  }
  if (mode === 'generated') audioCtx?.resume()
  else htmlAudio?.play().catch(() => {})
}

function triggerStumble() {
  const now = performance.now()
  if (now < stumbleLock) return
  stumbleLock = now + 900
  stumbleT = 0.72
  easeBoost = Math.max(easeBoost, 2.1)
}

function showStreak(x0, y0, x1, y1) {
  const len = Math.max(42, Math.hypot(x1 - x0, y1 - y0))
  const ang = Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI
  streakEl.style.left = `${x0}px`
  streakEl.style.top = `${y0 - 4}px`
  streakEl.style.width = `${len}px`
  streakEl.style.transform = `rotate(${ang}deg)`
  streakEl.classList.remove('show')
  void streakEl.offsetWidth
  streakEl.classList.add('show')
}

function whip(speed, x0, y0, x1, y1) {
  const now = performance.now()
  combo = now - lastWhipAt < 1100 ? combo + 1 : 1
  lastWhipAt = now
  comboUntil = now + 980
  const boost = 0.7 + Math.min(1.6, Math.max(0, speed - 0.8) * 0.35)
  rate = clamp(rate + boost, MIN_RATE, MAX_RATE)
  if (rate >= MAX_RATE - 0.08) triggerStumble()
  showStreak(x0, y0, x1, y1)
  lastAction = 'whip'
  comboEl.classList.remove('pop')
  void comboEl.offsetWidth
  comboEl.classList.add('pop')
}

function spawnHearts() {
  const head = document.getElementById('hit-head')
  const rect = head.getBoundingClientRect()
  for (let i = 0; i < 5; i++) {
    const wrap = document.createElement('div')
    wrap.className = 'heart-wrap'
    wrap.style.left = `${rect.left + rect.width * (0.18 + Math.random() * 0.64)}px`
    wrap.style.top = `${rect.top + rect.height * 0.22}px`
    wrap.style.animationDelay = `${i * 70}ms`
    wrap.style.setProperty('--dx', `${Math.round(Math.random() * 28 - 14)}px`)
    const heart = document.createElement('div')
    heart.className = 'heart'
    wrap.appendChild(heart)
    fxEl.appendChild(wrap)
    wrap.addEventListener('animationend', () => wrap.remove())
  }
}

function headpat() {
  rate = clamp(Math.min(rate * 0.62, rate - 0.28), MIN_RATE, MAX_RATE)
  happyUntil = performance.now() + 1400
  spawnHearts()
  lastAction = 'headpat'
}

function spawnSpark(kind, x, y, flung) {
  const el = document.createElement('div')
  el.className = `spark ${kind}${flung ? ' flung' : ''}`
  el.style.left = `${x}px`
  el.style.top = `${y}px`
  const dx = flung ? Math.round(Math.random() * 90 - 45) : Math.round(Math.random() * 36 - 18)
  const dy = flung ? Math.round(Math.random() * 70 - 55) : Math.round(-28 - Math.random() * 36)
  el.style.setProperty('--dx', `${dx}px`)
  el.style.setProperty('--dy', `${dy}px`)
  fxEl.appendChild(el)
  el.addEventListener('animationend', () => el.remove())
}

function flingOrnaments() {
  document.querySelectorAll('.ornament').forEach((el) => {
    const rect = el.getBoundingClientRect()
    el.classList.add('gone')
    const kind = el.id === 'bell' ? 'bell' : 'star'
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    for (let i = 0; i < 3; i++) spawnSpark(kind, x, y, true)
  })
}

function restoreOrnaments() {
  document.querySelectorAll('.ornament.gone').forEach((el) => el.classList.remove('gone'))
}

const TURN_FRAMES = [
  { el: () => viewFront, flip: false, facing: 'front' },
  { el: () => viewSide, flip: false, facing: 'side' },
  { el: () => viewBackQuarter, flip: false, facing: 'back' },
  { el: () => viewBack, flip: false, facing: 'back' },
  { el: () => viewBackQuarter, flip: true, facing: 'back' },
  { el: () => viewSide, flip: true, facing: 'side' },
]

function applyYaw(yaw) {
  const a = ((yaw % 360) + 360) % 360
  const frame = TURN_FRAMES[Math.floor(a / 60) % TURN_FRAMES.length]
  const shown = new Set()
  for (const step of TURN_FRAMES) {
    const el = step.el()
    if (shown.has(el)) continue
    shown.add(el)
    el.style.visibility = 'hidden'
    el.style.transform = 'none'
  }
  const current = frame.el()
  current.style.visibility = 'visible'
  current.style.transform = frame.flip ? 'scaleX(-1)' : 'none'
  appEl.dataset.facing = frame.facing
}

function render(now) {
  const happy = now < happyUntil
  let sx = 0
  let sy = 0
  let extra = 0
  if (stumbleT > 0) {
    const p = 1 - stumbleT / 0.72
    sx += Math.sin(p * Math.PI * 3) * 16 * (1 - p)
    sy += Math.abs(Math.sin(p * Math.PI * 2)) * 7
    extra += Math.sin(p * Math.PI * 3) * 14 * (1 - p)
  } else if (rate >= DIZZY_RATE && !paused) {
    const wob = Math.min(9, (rate - DIZZY_RATE) * 2.1)
    sx += Math.sin(now / 70) * wob
    sy += Math.cos(now / 95) * wob * 0.35
    extra += Math.sin(now / 80) * wob * 0.45
  }
  sprite.style.transform = `translate(${sx.toFixed(2)}px, ${sy.toFixed(2)}px)`
  applyYaw(angle)

  appEl.classList.toggle('dizzy', rate >= DIZZY_RATE && !happy)
  appEl.classList.toggle('happy', happy)
  appEl.classList.toggle('paused', paused)

  if (rate >= DIZZY_RATE && !ornamentsGone) {
    ornamentsGone = true
    flingOrnaments()
  } else if (rate < 3.6 && ornamentsGone) {
    ornamentsGone = false
    restoreOrnaments()
  }

  const showCombo = now < comboUntil && combo > 0
  comboEl.textContent = showCombo ? `Padoru x ${combo}` : ''
  comboEl.style.visibility = showCombo ? 'visible' : 'hidden'

  let mood = ''
  if (paused) mood = '暂停'
  else if (stumbleT > 0) mood = '踉跄'
  else if (rate >= DIZZY_RATE && !happy) mood = '晕'
  moodEl.textContent = mood
}

function step(dt, now) {
  if (!paused) {
    const k = easeBoost > 0 ? 1.35 : 0.42
    if (easeBoost > 0) easeBoost = Math.max(0, easeBoost - dt)
    const blend = 1 - Math.exp(-k * dt)
    rate = clamp(rate + (1 - rate) * blend, MIN_RATE, MAX_RATE)
    angle = (angle + BASE_DEG_PER_SEC * rate * dt) % 360
    if (stumbleT > 0) stumbleT = Math.max(0, stumbleT - dt)
    if (rate > 2.2) {
      particleAcc += dt
      const interval = Math.max(0.08, 0.28 - (rate - 2.2) * 0.03)
      if (particleAcc >= interval) {
        particleAcc = 0
        const kind = Math.random() < 0.55 ? 'star' : 'bell'
        spawnSpark(kind, 28 + Math.random() * 184, 48 + Math.random() * 150, false)
      }
    }
  }
  render(now)
  applyRate()
}

function zoneOf(target) {
  const el = target && target.closest ? target.closest('[data-zone]') : null
  return el ? el.dataset.zone : 'empty'
}

function onPointerDown(event) {
  if (event.button !== 0) return
  gesture = {
    id: event.pointerId,
    zone: zoneOf(event.target),
    x: event.screenX,
    y: event.screenY,
    cx: event.clientX,
    cy: event.clientY,
    t: performance.now(),
    lastX: event.screenX,
    lastY: event.screenY,
    lastT: performance.now(),
    peak: 0,
    dist: 0,
    dragging: false,
  }
  try { appEl.setPointerCapture(event.pointerId) } catch { /* untrusted or unsupported */ }
}

function onPointerMove(event) {
  if (!gesture || event.pointerId !== gesture.id) return
  const now = performance.now()
  const dx = event.screenX - gesture.lastX
  const dy = event.screenY - gesture.lastY
  const stepDt = Math.max(1, now - gesture.lastT)
  const speed = Math.hypot(dx, dy) / stepDt
  gesture.peak = Math.max(gesture.peak, speed)
  gesture.dist = Math.hypot(event.screenX - gesture.x, event.screenY - gesture.y)
  gesture.lastX = event.screenX
  gesture.lastY = event.screenY
  gesture.lastT = now
  const age = now - gesture.t
  if (!gesture.dragging && age > 90 && gesture.dist > 8 && gesture.peak < FLICK_PX_PER_MS) {
    gesture.dragging = true
    appEl.classList.add('dragging')
  }
  if (gesture.dragging && gesture.peak < FLICK_PX_PER_MS) {
    bridge.moveBy(dx, dy)
  }
}

function onPointerUp(event) {
  if (!gesture || event.pointerId !== gesture.id) return
  const g = gesture
  gesture = null
  appEl.classList.remove('dragging')
  try { appEl.releasePointerCapture(event.pointerId) } catch { /* not captured */ }
  const dt = Math.max(1, performance.now() - g.t)
  const dist = Math.hypot(event.screenX - g.x, event.screenY - g.y)
  const speed = Math.max(g.peak, dist / dt)
  if (g.dragging && g.peak < FLICK_PX_PER_MS) return
  if (paused) return
  if (speed >= FLICK_PX_PER_MS && dist >= 26 && (g.zone === 'body' || g.zone === 'head')) {
    whip(speed, g.cx, g.cy, event.clientX, event.clientY)
    return
  }
  if (g.zone === 'head' && dist < 18 && dt >= 250 && speed < FLICK_PX_PER_MS) {
    headpat()
  }
}

appEl.addEventListener('pointerdown', onPointerDown)
appEl.addEventListener('pointermove', onPointerMove)
appEl.addEventListener('pointerup', onPointerUp)
appEl.addEventListener('pointercancel', onPointerUp)
appEl.addEventListener('dblclick', () => {
  if (gesture && gesture.dist > 12) return
  setPaused(!paused)
})
appEl.addEventListener('contextmenu', (event) => event.preventDefault())

let lastFrame = performance.now()
function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000)
  lastFrame = now
  step(dt, now)
  requestAnimationFrame(frame)
}

function pointer(el, type, cx, cy, sx, sy) {
  el.dispatchEvent(new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: cx,
    clientY: cy,
    screenX: sx,
    screenY: sy,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    view: window,
  }))
}

function snapshot() {
  return {
    angle,
    rate,
    paused,
    muted,
    mode,
    combo,
    lastAction,
    dizzy: appEl.classList.contains('dizzy'),
    happy: appEl.classList.contains('happy'),
    playbackRate: mode === 'generated'
      ? (source ? source.playbackRate.value : null)
      : (htmlAudio ? htmlAudio.playbackRate : null),
    audioState: audioCtx ? audioCtx.state : 'none',
    ornamentsHidden: ornamentsGone,
  }
}

if (new URLSearchParams(location.search).get('verify') === '1') {
  window.__nero = {
    snapshot,
    pose(degrees) {
      angle = degrees
      render(performance.now())
    },
    flickBody() {
      const el = document.getElementById('hit-body')
      pointer(el, 'pointerdown', 20, 40, 400, 400)
      pointer(el, 'pointermove', 130, 48, 520, 410)
      pointer(el, 'pointerup', 140, 50, 530, 412)
      return snapshot()
    },
    patDown() {
      pointer(document.getElementById('hit-head'), 'pointerdown', 30, 30, 300, 300)
      return snapshot()
    },
    patUp() {
      pointer(document.getElementById('hit-head'), 'pointerup', 32, 31, 302, 301)
      return snapshot()
    },
    syncMusic,
  }
}

async function boot() {
  try {
    const state = await bridge.getState()
    muted = !!state.muted
  } catch {
    muted = false
  }
  try {
    ensureAudio()
    if (audioCtx && audioCtx.state === 'suspended') await audioCtx.resume()
    applyMute()
    await startDefaultMusic()
  } catch (err) {
    console.error('audio-init-failed', err && err.message ? err.message : err)
  }
  await syncMusic()
  bridge.onMusicChanged(() => { syncMusic().catch(() => {}) })
  bridge.onMuted((value) => {
    muted = value
    applyMute()
  })
  bridge.onResetSpeed(() => {
    rate = 1
    easeBoost = 0
    stumbleT = 0
    applyRate()
  })
  setInterval(() => { syncMusic().catch(() => {}) }, 1500)
  requestAnimationFrame(frame)
}

boot()
