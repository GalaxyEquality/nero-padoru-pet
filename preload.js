const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pet', {
  moveBy(dx, dy) {
    ipcRenderer.send('move-by', dx, dy)
  },
  moveTo(x, y) {
    ipcRenderer.send('move-to', x, y)
  },
  getLayout() {
    return ipcRenderer.invoke('get-layout')
  },
  cursorPoint() {
    return ipcRenderer.invoke('cursor-point')
  },
  listMusic() {
    return ipcRenderer.invoke('list-music')
  },
  getState() {
    return ipcRenderer.invoke('get-state')
  },
  onMusicChanged(callback) {
    const listener = () => callback()
    ipcRenderer.on('music-changed', listener)
    return () => ipcRenderer.removeListener('music-changed', listener)
  },
  onResetSpeed(callback) {
    const listener = () => callback()
    ipcRenderer.on('reset-speed', listener)
    return () => ipcRenderer.removeListener('reset-speed', listener)
  },
  onMuted(callback) {
    const listener = (_event, value) => callback(!!value)
    ipcRenderer.on('muted', listener)
    return () => ipcRenderer.removeListener('muted', listener)
  },
})
