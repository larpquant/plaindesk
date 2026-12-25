// Resolve saved preferences before the first paint, including in the Mac web view.
{
  const root = document.documentElement
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const apply = () => {
    const theme = root.dataset.theme
    root.dataset.palette = theme === 'system' ? dark.matches ? 'dark' : 'light' : theme
  }
  const read = key => { try { return localStorage.getItem(key) } catch { return null } }
  const theme = read('plaindesk:theme')
  root.dataset.theme = ['light', 'dark'].includes(theme) ? theme : 'system'
  const accent = read('plaindesk:accent'), width = read('plaindesk:width')
  root.dataset.accent = ['green', 'plum', 'earth'].includes(accent) ? accent : 'blue'
  root.dataset.width = ['narrow', 'wide'].includes(width) ? width : 'standard'
  const size = read('plaindesk:text'), font = read('plaindesk:font')
  root.dataset.text = ['small', 'large', 'larger'].includes(size) ? size : 'standard'
  root.dataset.font = ['serif', 'rounded'].includes(font) ? font : 'system'
  // The Mac app draws the page under its title bar and says so in its name.
  root.toggleAttribute('data-mac', typeof navigator === 'object' && navigator.userAgent.includes('PlaindeskMac'))
  root.toggleAttribute('data-rail', read('plaindesk:rail') === 'true')
  root.toggleAttribute('data-quiet', read('plaindesk:quiet') === 'true')
  apply()
  dark.addEventListener('change', apply)
  new MutationObserver(apply).observe(root, {attributes: true, attributeFilter: ['data-theme']})
}
