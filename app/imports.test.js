import { test } from 'node:test';
import { deepStrictEqual } from 'node:assert';
import { dependencies } from './imports.js';

test('resolves relative JS imports, requires, and reexports', () => {
  const paths = new Set(['src/a.ts', 'src/b.ts', 'src/c/index.js', 'src/d.js']);
  deepStrictEqual(dependencies('src/a.ts', `// import './d'\nimport { b } from './b';\nexport * from './c';\nconst d = require('./d');\nimport 'package';`, paths), ['src/b.ts', 'src/c/index.js', 'src/d.js']);
});
test('resolves Python project and relative imports', () => {
  const paths = new Set(['pkg/a.py', 'pkg/b.py', 'pkg/sub/__init__.py', 'pkg/sub/c.py', 'other.py']);
  deepStrictEqual(dependencies('pkg/a.py', `from . import b\nfrom .sub import c\nimport other\n# import absent`, paths), ['pkg/b.py', 'pkg/sub/__init__.py', 'pkg/sub/c.py', 'other.py']);
});
