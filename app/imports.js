import path from 'node:path';

// Mask comments while preserving strings and line boundaries.
function uncomment(source, python) {
  let out = '', quote = '', escaped = false, block = false, line = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i], n = source[i + 1];
    if (line) { if (c === '\n') { line = false; out += c; } else out += ' '; continue; }
    if (block) { if (c === '*' && n === '/') { out += '  '; i++; block = false; } else out += c === '\n' ? '\n' : ' '; continue; }
    if (quote) { out += c; if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'" || (!python && c === '`')) { quote = c; out += c; }
    else if ((python && c === '#') || (!python && c === '/' && n === '/')) { line = true; out += ' '; if (!python) { out += ' '; i++; } }
    else if (!python && c === '/' && n === '*') { block = true; out += '  '; i++; }
    else out += c;
  }
  return out;
}

export function dependencies(file, source, paths) {
  const result = new Set(), dir = path.posix.dirname(file);
  const add = candidates => { for (const candidate of candidates) { const p = path.posix.normalize(candidate); if (p !== file && paths.has(p)) { result.add(p); return; } } };
  if (/\.(?:[cm]?[jt]sx?)$/.test(file)) {
    const text = uncomment(source, false);
    const pattern = /(?:\b(?:import|export)\s+(?:[^;'"`]*?\s+from\s+)?|\brequire\s*\(\s*)["']([^"'\n]+)["']/g;
    for (const match of text.matchAll(pattern)) {
      if (!match[1].startsWith('.')) continue;
      const base = path.posix.join(dir, match[1]);
      add([base, ...['.js','.jsx','.ts','.tsx','.mjs','.cjs','.mts','.cts','.json'].map(x => base + x), ...['js','jsx','ts','tsx','mjs','cjs'].map(x => `${base}/index.${x}`)]);
    }
  } else if (file.endsWith('.py')) {
    const text = uncomment(source, true);
    const resolve = (module, relative = false) => {
      const base = relative ? path.posix.join(dir, module.replace(/\./g, '/')) : module.replace(/\./g, '/');
      add([`${base}.py`, `${base}/__init__.py`]);
    };
    for (const line of text.split('\n')) {
      let m = line.match(/^\s*from\s+([.\w]+)\s+import\s+(.+)/);
      if (m) {
        const dots = (m[1].match(/^\.+/) || [''])[0].length;
        let base = dots ? dir : '';
        for (let i = 1; i < dots; i++) base = path.posix.dirname(base);
        const mod = m[1].slice(dots).replace(/\./g, '/');
        const prefix = path.posix.join(base, mod);
        add([`${prefix}.py`, `${prefix}/__init__.py`]);
        for (const name of m[2].replace(/[()]/g, '').split(',')) {
          const item = name.trim().match(/^([A-Za-z_]\w*)/);
          if (item && item[1] !== '*') add([`${prefix}/${item[1]}.py`, `${prefix}/${item[1]}/__init__.py`]);
        }
      } else if ((m = line.match(/^\s*import\s+(.+)/))) {
        for (const item of m[1].split(',')) { const name = item.trim().match(/^[\w.]+/); if (name) resolve(name[0]); }
      }
    }
  }
  return [...result];
}
