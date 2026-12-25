// Text you typed but did not send yet, kept in this browser so a reload does not lose it.
// Works without storage too (blocked or full): then it only lasts until the page is reloaded.
const KEEP = 40
const browser = () => { try { return globalThis.localStorage } catch { return undefined } }

export function savedDrafts(name, storage = browser()) {
  let all = {}
  try { const v = JSON.parse(storage?.getItem(name)); if (v && typeof v === 'object' && !Array.isArray(v)) all = Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === 'string')) } catch { /* junk or blocked */ }
  const keep = () => { try { if (Object.keys(all).length) storage?.setItem(name, JSON.stringify(all)); else storage?.removeItem(name) } catch { /* full or blocked */ } }
  return {
    get: key => Object.hasOwn(all, key) ? all[key] : '',
    set(key, text) {
      delete all[key]
      if (text) all[key] = String(text)
      const old = Object.keys(all)
      for (const k of old.slice(0, Math.max(0, old.length - KEEP))) delete all[k]
      keep()
    },
    // A file or folder got another name: its texts go along.
    rename(from, to) {
      for (const k of Object.keys(all)) if (k === from || k.startsWith(from + '/')) { const text = all[k]; delete all[k]; all[to + k.slice(from.length)] = text }
      keep()
    },
    delete(key) { delete all[key]; keep() }
  }
}
