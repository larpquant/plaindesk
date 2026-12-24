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
  root.toggleAttribute('data-rail', read('plaindesk:rail') === 'true')
  root.toggleAttribute('data-quiet', read('plaindesk:quiet') === 'true')
  apply()
  dark.addEventListener('change', apply)
  new MutationObserver(apply).observe(root, {attributes: true, attributeFilter: ['data-theme']})
}
