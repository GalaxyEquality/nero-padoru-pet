const MIN_RATE = 0.35
const MAX_RATE = 8
const FRAME_MS = 100
const TURN_MS = 400
const FLICK_PX_PER_MS = 0.85
const IDLE_MS = 10000
const SLEEP_MS = 180000
const DIZZY_SPIN_MS = 30000
const VERIFY = new URLSearchParams(location.search).get('verify') === '1'
const DEFAULT_VOLUME = 0.5
const GRAVITY = 1600
const BOUNCE = 0.6
const WINDOW_W = 200
const WINDOW_H = 220

const RANK = {
  drag: 60,
  thrown: 50,
  wall: 40,
  runaway: 30,
  sleep: 20,
  splat: 18,
  dizzy: 16,
  poke: 12,
  happy: 12,
  turbo: 11,
  climb: 10,
  chase: 10,
  walk: 9,
  roll: 9,
  peek: 8,
  peekSide: 8,
  shake: 8,
  idle: 5,
  spin: 5,
}

function seq(dir, count, ms, loop) {
  return {
    files: Array.from({ length: count }, (_, i) => `assets/actions/${dir}/${i}.png`),
    ms,
    loop,
  }
}

const CLIPS = {
  spin: {
    files: [0, 1, 2, 3].map((i) => `assets/frames/frame-${i}.png`),
    ms: FRAME_MS,
    loop: true,
  },
  turbo: seq('spin-turbo', 4, 45, true),
  idle: seq('idle-bounce', 8, 110, true),
  poke: seq('poke-squash', 5, 80, false),
  happy: seq('happy-jump', 8, 80, false),
  walk: seq('walk', 4, 120, true),
  dizzy: seq('dizzy', 8, 90, true),
  sleep: seq('sleep', 6, 180, true),
  peek: seq('peek', 16, 90, false),
  picked: seq('picked-up', 8, 80, true),
  fly: seq('thrown-fly', 6, 70, true),
  splat: seq('land-splat', 5, 70, false),
  wallL: seq('wall-stick-left', 8, 120, false),
  wallR: seq('wall-stick-right', 8, 120, false),
  climb: seq('wall-climb', 6, 120, false),
  runR: seq('run-away', 4, 70, true),
  runL: seq('run-away-left', 4, 70, true),
  roll: seq('roll', 8, 80, false),
  shake: seq('shake-no', 6, 80, false),
  peekSide: seq('peek-side', 7, 100, false),
  chase: seq('chase', 4, 80, true),
}

const appEl = document.getElementById('app')
const sprite = document.getElementById('sprite')
const view = document.getElementById('view')
const comboEl = document.getElementById('combo')
const moodEl = document.getElementById('mood')
const streakEl = document.getElementById('streak')
const fxEl = document.getElementById('fx')

const bridge = window.pet || {
  moveBy() {},
  moveTo() {},
  getLayout: async () => ({ x: 0, y: 0, w: WINDOW_W, h: WINDOW_H, work: { x: 0, y: 0, width: 1920, height: 1080 } }),
  cursorPoint: async () => ({ x: 0, y: 0 }),
  listMusic: async () => [],
  getState: async () => ({ muted: false }),
  onMusicChanged() {},
  onResetSpeed() {},
  onMuted() {},
}

let rate = 1
let paused = false
let muted = false
let mode = 'generated'
let currentName = null
let combo = 0
let lastWhipAt = 0
let comboUntil = 0
let happyUntil = 0
let easeBoost = 0
let particleAcc = 0
let lastAction = 'none'
let gesture = null
let pokeCount = 0
let pokeWindowUntil = 0
let lastInput = performance.now()
let spinAccum = 0
let spinClock = 0
let randomAt = performance.now() + (VERIFY ? 1e12 : 15000 + Math.random() * 25000)
let hourPeekAt = -1
let musicWanted = true
let musicFade = 1

let state = 'spin'
let clip = CLIPS.spin
let frameIndex = 0
let frameElapsed = 0
let flip = false
let squashY = 1
let vx = 0
let vy = 0
let actionUntil = 0
let wallSide = 'right'
let layout = { x: 0, y: 0, w: WINDOW_W, h: WINDOW_H, work: { x: 0, y: 0, width: 1920, height: 1080 } }
let lastCursor = { x: 0, y: 0, t: performance.now() }
let chaseUntil = 0
let walkUntil = 0
let peekHomeX = 0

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
  master.gain.value = DEFAULT_VOLUME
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

function playbackTarget() {
  let playback = clamp(rate, MIN_RATE, MAX_RATE)
  if (state === 'runaway') playback = clamp(playback * 1.25, MIN_RATE, MAX_RATE)
  return playback
}

function applyRate() {
  const playback = playbackTarget()
  if (mode === 'generated' && source) source.playbackRate.value = playback
  if (htmlAudio && (mode === 'bundled' || mode === 'user')) {
    try {
      htmlAudio.playbackRate = playback
    } catch {
      /* some decoders reject a rate until metadata is ready */
    }
  }
  const vol = DEFAULT_VOLUME * musicFade
  if (htmlAudio) htmlAudio.volume = vol
  if (master) master.gain.value = vol
}

function startBuiltin() {
  const ctx = ensureAudio()
  if (!ctx || !loopBuffer || builtinOn) {
    mode = builtinOn ? 'generated' : mode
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
  if (paused || !musicWanted) ctx.suspend()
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
    htmlAudio.volume = DEFAULT_VOLUME
  }
  htmlAudio.preservesPitch = false
  htmlAudio.mozPreservesPitch = false
  htmlAudio.webkitPreservesPitch = false
  htmlAudio.src = track.url
  htmlAudio.playbackRate = clamp(rate, MIN_RATE, MAX_RATE)
  htmlAudio.muted = muted
  htmlAudio.volume = DEFAULT_VOLUME * musicFade
  htmlAudio.loop = true
  mode = nextMode
  currentName = track.name
  if (!paused && musicWanted) await withTimeout(htmlAudio.play(), 3000, 'play-timeout')
}

async function startDefaultMusic() {
  try {
    await playUrl({ name: 'padoru-audio.mp3', url: 'assets/padoru-audio.mp3' }, 'bundled')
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

function setMusicPlaying(on) {
  musicWanted = on
  paused = !on
  if (!on) {
    if (mode === 'generated') audioCtx?.suspend()
    else htmlAudio?.pause()
    return
  }
  musicFade = 1
  if (mode === 'generated') audioCtx?.resume()
  else htmlAudio?.play().catch(() => {})
}

function restState() {
  return musicWanted ? 'spin' : 'idle'
}

function canEnter(next) {
  return RANK[next] >= RANK[state]
}

function applyFrame() {
  const file = clip.files[frameIndex] || clip.files[0]
  if (view.getAttribute('src') !== file) view.src = file
  const sx = flip ? -1 : 1
  sprite.style.transform = `scale(${sx}, ${squashY})`
}

function play(name, nextClip, opts = {}) {
  if (!opts.force && !canEnter(name)) return false
  state = name
  clip = nextClip
  frameIndex = opts.frame || 0
  frameElapsed = 0
  if (opts.flip != null) flip = opts.flip
  squashY = opts.squash != null ? opts.squash : 1
  if (opts.vx != null) vx = opts.vx
  if (opts.vy != null) vy = opts.vy
  if (opts.until != null) actionUntil = opts.until
  applyFrame()
  return true
}

function goRest(force) {
  const next = restState()
  play(next, next === 'spin' ? CLIPS.spin : CLIPS.idle, { force: !!force })
}

function touch() {
  lastInput = performance.now()
  spinAccum = 0
  if (state === 'sleep') {
    musicFade = 1
    setMusicPlaying(true)
    play('peek', CLIPS.peek, { force: true })
  }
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
  showStreak(x0, y0, x1, y1)
  lastAction = 'whip'
  comboEl.classList.remove('pop')
  void comboEl.offsetWidth
  comboEl.classList.add('pop')
  if (state === 'idle' || state === 'sleep') play('spin', CLIPS.spin, { force: true })
  if (!musicWanted) setMusicPlaying(true)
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

async function refreshLayout() {
  try {
    layout = await bridge.getLayout()
  } catch {
    /* keep last */
  }
}

function clampPos(x, y) {
  const area = layout.work || { x: 0, y: 0, width: 1920, height: 1080 }
  return {
    x: clamp(x, area.x, area.x + area.width - WINDOW_W),
    y: clamp(y, area.y, area.y + area.height - WINDOW_H),
  }
}

function moveWindowTo(x, y) {
  const next = clampPos(x, y)
  layout.x = next.x
  layout.y = next.y
  bridge.moveTo(next.x, next.y)
  return next
}

function moveWindowBy(dx, dy) {
  return moveWindowTo((layout.x || 0) + dx, (layout.y || 0) + dy)
}

function atLeft() {
  return layout.x <= (layout.work.x || 0) + 2
}

function atRight() {
  return layout.x >= (layout.work.x || 0) + (layout.work.width || 1920) - WINDOW_W - 2
}

function atBottom() {
  return layout.y >= (layout.work.y || 0) + (layout.work.height || 1080) - WINDOW_H - 2
}

function atTop() {
  return layout.y <= (layout.work.y || 0) + 2
}

function land(impact) {
  const squash = clamp(1 - Math.min(0.45, Math.abs(impact) / 1800), 0.55, 1)
  play('splat', CLIPS.splat, { force: true, squash, vx: 0, vy: 0 })
}

function stickWall(side) {
  wallSide = side
  vx = 0
  vy = 28
  play('wall', side === 'left' ? CLIPS.wallL : CLIPS.wallR, { force: true, flip: false })
}

function startThrow(speedX, speedY) {
  play('thrown', CLIPS.fly, {
    force: true,
    vx: clamp(speedX, -1400, 1400),
    vy: clamp(speedY, -1400, 800),
  })
}

function startRun(awayFromX) {
  const cx = (layout.x || 0) + WINDOW_W / 2
  const goRight = cx < awayFromX
  const dir = goRight ? 1 : -1
  vx = dir * 320
  vy = 0
  play('runaway', goRight ? CLIPS.runR : CLIPS.runL, {
    force: true,
    flip: false,
    until: performance.now() + 1400,
  })
}

function startChase() {
  chaseUntil = performance.now() + 2500
  play('chase', CLIPS.chase, { force: true })
}

function startWalk() {
  const goRight = Math.random() < 0.5
  vx = goRight ? 90 : -90
  walkUntil = performance.now() + 1800 + Math.random() * 1200
  play('walk', CLIPS.walk, { flip: !goRight })
}

function startRoll() {
  const goRight = Math.random() < 0.5
  vx = goRight ? 220 : -220
  play('roll', CLIPS.roll, { flip: !goRight, until: performance.now() + 640 })
}

function startClimb() {
  vx = 0
  vy = -70
  const side = atRight() || Math.random() < 0.5 ? 'right' : 'left'
  if (side === 'left') moveWindowTo(layout.work.x, layout.y)
  else moveWindowTo(layout.work.x + layout.work.width - WINDOW_W, layout.y)
  play('climb', CLIPS.climb, { until: performance.now() + 1800 })
}

function startPeekSide() {
  peekHomeX = layout.x
  const right = layout.work.x + layout.work.width - WINDOW_W
  moveWindowTo(right, layout.y)
  play('peekSide', CLIPS.peekSide, { until: performance.now() + 2800 })
}

function startTurbo() {
  play('turbo', CLIPS.turbo, { force: true, until: performance.now() + 2400 })
  rate = clamp(rate + 1.4, MIN_RATE, MAX_RATE)
}

function pokeOnce() {
  const now = performance.now()
  pokeCount = now < pokeWindowUntil ? pokeCount + 1 : 1
  pokeWindowUntil = now + 1600
  lastAction = 'poke'
  if (pokeCount >= 8 && pokeCount < 10) {
    play('shake', CLIPS.shake, { force: true })
    return
  }
  if (pokeCount >= 10) {
    pokeCount = 0
    startTurbo()
    return
  }
  play('poke', CLIPS.poke, { force: true })
}

function onClipEnd() {
  if (state === 'splat' || state === 'poke' || state === 'shake' || state === 'peek') {
    goRest(true)
    return
  }
  if (state === 'happy') {
    goRest(true)
    return
  }
  if (state === 'roll') {
    vx = 0
    goRest(true)
    return
  }
  if (state === 'wall') {
    land(400)
    return
  }
  if (state === 'climb') {
    if (Math.random() < 0.5) land(300)
    else play('peek', CLIPS.peek, { force: true })
    return
  }
  if (state === 'peekSide') {
    moveWindowTo(peekHomeX, layout.y)
    goRest(true)
    return
  }
  if (state === 'dizzy') {
    musicFade = 0
    setMusicPlaying(false)
    play('idle', CLIPS.idle, { force: true })
  }
}

function pickRandom() {
  const roll = Math.random()
  if (roll < 0.3) startWalk()
  else if (roll < 0.55) play('spin', CLIPS.spin)
  else if (roll < 0.65) startRoll()
  else if (roll < 0.75) startPeekSide()
  else if (roll < 0.85) startClimb()
  else if (roll < 0.9) startChase()
}

function maybeDizzy(now, dt) {
  if (VERIFY) return
  if (state !== 'spin' && state !== 'turbo') {
    spinAccum = 0
    return
  }
  spinAccum += dt * 1000
  if (spinAccum >= DIZZY_SPIN_MS) {
    spinAccum = 0
    play('dizzy', CLIPS.dizzy, { until: now + 3000 })
  }
}

function maybeIdleSleep(now) {
  if (VERIFY) return
  const idleFor = now - lastInput
  if (state === 'spin' && idleFor >= IDLE_MS && musicWanted) {
    play('idle', CLIPS.idle)
  }
  if ((state === 'idle' || state === 'spin') && idleFor >= SLEEP_MS) {
    musicFade = 0.15
    setMusicPlaying(false)
    play('sleep', CLIPS.sleep, { force: true })
  }
}

function maybeHourPeek(now) {
  if (VERIFY) return
  const d = new Date()
  if (d.getMinutes() === 0 && d.getSeconds() < 2) {
    const key = d.getHours()
    if (hourPeekAt !== key && (state === 'idle' || state === 'spin' || state === 'sleep')) {
      hourPeekAt = key
      if (Math.random() < 0.5) startPeekSide()
      else play('peek', CLIPS.peek, { force: true })
    }
  }
}

function christmasTurbo() {
  const d = new Date()
  return d.getMonth() === 11 && d.getDate() === 25
}

async function senseCursor(now) {
  if (VERIFY) return
  let point
  try {
    point = await bridge.cursorPoint()
  } catch {
    return
  }
  const dt = Math.max(1, now - lastCursor.t)
  const speed = Math.hypot(point.x - lastCursor.x, point.y - lastCursor.y) / dt
  lastCursor = { x: point.x, y: point.y, t: now }
  const cx = (layout.x || 0) + WINDOW_W / 2
  const cy = (layout.y || 0) + WINDOW_H / 2
  const dist = Math.hypot(point.x - cx, point.y - cy)

  if (state === 'sleep' && dist < 90) {
    touch()
    return
  }
  if (state === 'chase') {
    const dx = point.x - cx
    vx = clamp(dx * 3, -360, 360)
    flip = dx < 0
    if (Math.abs(dx) < 36) {
      play('happy', CLIPS.happy, { force: true })
      vx = 0
    }
    return
  }
  if (dist < 150 && speed > 1.1 && canEnter('runaway') && state !== 'chase' && state !== 'drag') {
    startRun(point.x)
  }
}

function stepPhysics(dt) {
  if (state === 'drag') return
  if (state === 'thrown') {
    vy += GRAVITY * dt
    const before = { x: layout.x, y: layout.y }
    const next = moveWindowBy(vx * dt, vy * dt)
    if (next.x !== before.x + vx * dt) {
      if (Math.abs(vx) > 220) {
        stickWall(next.x <= layout.work.x + 2 ? 'left' : 'right')
        return
      }
      vx *= -BOUNCE
    }
    if (next.y <= layout.work.y + 2 && vy < 0) vy *= -BOUNCE
    if (atBottom() && vy > 80) {
      land(vy)
    }
    return
  }
  if (state === 'wall') {
    moveWindowBy(0, 48 * dt)
    if (atBottom()) land(280)
    return
  }
  if (state === 'runaway' || state === 'walk' || state === 'roll' || state === 'chase') {
    const beforeX = layout.x
    const next = moveWindowBy(vx * dt, 0)
    if (next.x === beforeX || atLeft() || atRight()) {
      if (state === 'runaway') {
        play('shake', CLIPS.shake, { force: true })
        vx = 0
        return
      }
      if (state === 'walk') {
        vx *= -1
        flip = vx < 0
      }
      if (state === 'roll') vx *= -1
    }
  }
  if (state === 'climb') {
    moveWindowBy(0, vy * dt)
    if (layout.y <= layout.work.y + (layout.work.height || 800) * 0.66 && Math.random() < 0.01) {
      land(200)
    }
  }
}

function stepClip(dt, now) {
  const spinning = state === 'spin' || state === 'turbo'
  const scale = spinning ? rate : 1
  const ms = Math.max(16, (clip.ms || FRAME_MS) / Math.max(0.2, scale))
  frameElapsed += dt * 1000
  while (frameElapsed >= ms) {
    frameElapsed -= ms
    frameIndex += 1
    if (frameIndex >= clip.files.length) {
      if (clip.loop) frameIndex = 0
      else {
        frameIndex = clip.files.length - 1
        onClipEnd()
        break
      }
    }
  }
  if (spinning && musicWanted) spinClock += dt * 1000 * rate
  applyFrame()

  if (state === 'dizzy' && now >= actionUntil) onClipEnd()
  if (state === 'turbo' && now >= actionUntil) goRest(true)
  if (state === 'runaway' && now >= actionUntil) goRest(true)
  if (state === 'walk' && now >= walkUntil) {
    vx = 0
    goRest(true)
  }
  if (state === 'chase' && now >= chaseUntil) {
    vx = 0
    goRest(true)
  }
  if (state === 'peekSide' && now >= actionUntil) onClipEnd()
  if (state === 'climb' && now >= actionUntil) onClipEnd()
}

function render(now) {
  const showCombo = now < comboUntil && combo > 0
  comboEl.textContent = showCombo ? `Padoru x ${combo}` : ''
  comboEl.style.visibility = showCombo ? 'visible' : 'hidden'
  appEl.classList.toggle('happy', now < happyUntil)
  appEl.classList.toggle('dragging', state === 'drag')
  appEl.classList.toggle('paused', !musicWanted)

  let mood = ''
  if (!musicWanted && state !== 'sleep') mood = '暂停'
  else if (state === 'sleep') mood = '睡'
  else if (state === 'dizzy') mood = '晕'
  else if (state === 'runaway') mood = '逃'
  else if (state === 'thrown') mood = '飞'
  moodEl.textContent = mood
}

function step(dt, now) {
  const k = easeBoost > 0 ? 1.35 : 0.42
  if (easeBoost > 0) easeBoost = Math.max(0, easeBoost - dt)
  if (state !== 'turbo') {
    const blend = 1 - Math.exp(-k * dt)
    rate = clamp(rate + (1 - rate) * blend, MIN_RATE, MAX_RATE)
  }
  if (squashY < 1 && state !== 'splat') {
    squashY = Math.min(1, squashY + dt * 2.4)
  }
  stepPhysics(dt)
  stepClip(dt, now)
  maybeDizzy(now, dt)
  maybeIdleSleep(now)
  maybeHourPeek(now)
  if (!VERIFY && now >= randomAt && (state === 'idle' || state === 'spin')) {
    randomAt = now + 15000 + Math.random() * 25000
    pickRandom()
  }
  if (christmasTurbo() && state === 'spin' && rate < 2) startTurbo()
  if (rate > 2.2 && (state === 'spin' || state === 'turbo')) {
    particleAcc += dt
    const interval = Math.max(0.08, 0.28 - (rate - 2.2) * 0.03)
    if (particleAcc >= interval) {
      particleAcc = 0
      const kind = Math.random() < 0.55 ? 'star' : 'bell'
      spawnSpark(kind, 28 + Math.random() * 140, 48 + Math.random() * 120, false)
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
  if (state === 'wall') {
    land(200)
    return
  }
  touch()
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
    vx: 0,
    vy: 0,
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
  gesture.vx = dx / (stepDt / 1000)
  gesture.vy = dy / (stepDt / 1000)
  gesture.lastX = event.screenX
  gesture.lastY = event.screenY
  gesture.lastT = now
  const age = now - gesture.t
  if (!gesture.dragging && age > 90 && gesture.dist > 8 && gesture.peak < FLICK_PX_PER_MS) {
    gesture.dragging = true
    play('drag', CLIPS.picked, { force: true })
  }
  if (gesture.dragging) {
    bridge.moveBy(dx, dy)
    layout.x = (layout.x || 0) + dx
    layout.y = (layout.y || 0) + dy
  }
}

function onPointerUp(event) {
  if (!gesture || event.pointerId !== gesture.id) return
  const g = gesture
  gesture = null
  try { appEl.releasePointerCapture(event.pointerId) } catch { /* not captured */ }
  const dt = Math.max(1, performance.now() - g.t)
  const dist = Math.hypot(event.screenX - g.x, event.screenY - g.y)
  const speed = Math.max(g.peak, dist / dt)
  if (g.dragging) {
    refreshLayout()
    if (speed >= FLICK_PX_PER_MS) {
      startThrow(g.vx, g.vy)
      return
    }
    if (atLeft() || atRight()) {
      stickWall(atLeft() ? 'left' : 'right')
      return
    }
    goRest(true)
    return
  }
  if (speed >= FLICK_PX_PER_MS && dist >= 26 && (g.zone === 'body' || g.zone === 'head')) {
    whip(speed, g.cx, g.cy, event.clientX, event.clientY)
    return
  }
  if (g.zone === 'head' && dist < 18 && dt >= 250 && speed < FLICK_PX_PER_MS) {
    headpat()
    return
  }
  if (dist < 18 && dt < 280) pokeOnce()
}

appEl.addEventListener('pointerdown', onPointerDown)
appEl.addEventListener('pointermove', onPointerMove)
appEl.addEventListener('pointerup', onPointerUp)
appEl.addEventListener('pointercancel', onPointerUp)
appEl.addEventListener('dblclick', () => {
  if (gesture && gesture.dist > 12) return
  touch()
  setMusicPlaying(!musicWanted)
  play('happy', CLIPS.happy, { force: true })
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
    angle: ((spinClock / TURN_MS) * 360) % 360,
    frame: state === 'spin' ? frameIndex : frameIndex,
    spinClock,
    rate,
    paused: !musicWanted,
    muted,
    mode,
    combo,
    lastAction,
    petState: state,
    dizzy: state === 'dizzy',
    happy: appEl.classList.contains('happy'),
    playbackRate: mode === 'generated'
      ? (source ? source.playbackRate.value : null)
      : (htmlAudio ? htmlAudio.playbackRate : null),
    audioState: audioCtx ? audioCtx.state : 'none',
  }
}

if (VERIFY) {
  window.__nero = {
    snapshot,
    pose(degrees) {
      play('spin', CLIPS.spin, { force: true, frame: Math.round((((degrees % 360) + 360) % 360) / 90) % 4 })
      frameElapsed = 0
      applyFrame()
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
    const appState = await bridge.getState()
    muted = !!appState.muted
  } catch {
    muted = false
  }
  await refreshLayout()
  view.src = CLIPS.spin.files[0]
  applyFrame()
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
    applyRate()
    if (state === 'turbo' || state === 'dizzy') goRest(true)
  })
  setInterval(() => { syncMusic().catch(() => {}) }, 1500)
  setInterval(() => { refreshLayout().catch(() => {}) }, 400)
  setInterval(() => { senseCursor(performance.now()).catch(() => {}) }, 90)
  requestAnimationFrame(frame)
}

boot()
