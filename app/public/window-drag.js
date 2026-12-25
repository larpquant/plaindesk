// The Mac app has no separate title bar, so the empty top of the page moves the window, as people expect.
const TOP = 72, CONTROLS = 'button,input,textarea,select,summary,label,iframe,dialog,[contenteditable],[role=menu],[role=slider],a:not(.brand)'
const send = what => window.webkit?.messageHandlers?.moveWindow?.postMessage(what)
// The sidebar's first row and a chat's name bar, or an empty spot beside them. Text on other pages stays selectable.
export function movesWindow(target, x, y) {
  if (!(target instanceof Element) || y > TOP || target.closest(CONTROLS)) return false
  if (target.closest('.brand-row,.chat-top')) return true
  const box = target.getBoundingClientRect()
  return x < box.left + target.clientLeft + target.clientWidth && ![...target.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.data.trim())
}
export function dragWindow() {
  if (!document.documentElement.hasAttribute('data-mac')) return
  let from = null
  document.addEventListener('mousedown', e => {
    from = e.button === 0 && !e.ctrlKey && movesWindow(e.target, e.clientX, e.clientY) ? [e.screenX, e.screenY] : null
    // No text selection or link drag from here. Typing elsewhere still ends, as with any click beside it.
    if (from) { e.preventDefault(); document.activeElement?.blur() }
  })
  document.addEventListener('mousemove', e => {
    if (!from) return
    if (!(e.buttons & 1)) from = null
    else if (Math.hypot(e.screenX - from[0], e.screenY - from[1]) > 3) { from = null; send('drag') }
  })
  document.addEventListener('mouseup', () => { from = null })
  // As on any Mac title bar. A chat's name keeps its own double-click: rename.
  document.addEventListener('dblclick', e => { if (e.isTrusted && !e.target.closest?.('.chat-title,.brand') && movesWindow(e.target, e.clientX, e.clientY)) send('double') })
}
