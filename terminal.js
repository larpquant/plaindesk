import { spawn } from 'node:child_process';
import { readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

const LIMIT = 256 * 1024;
const TIMEOUT = 30_000;
const NO_TESTS = 'No passing tests found. Choose a syntax check or add tests.';
const forbidden = /^(?:node_modules|vendor|venv|env|dist|build|__pycache__|coverage)$/i;
const secret = /(?:^|[._-])(?:secret|token|credential|password|private|key)(?:[._-]|$)|\.(?:pem|p12|pfx|key)$/i;

async function files(root, signal) {
  let size = 0, entriesSeen = 0;
  const output = [];
  async function walk(dir, prefix = '') {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (++entriesSeen > 15000 || size > LIMIT - 4096) return;
      if (entry.name.startsWith('.') || forbidden.test(entry.name) || secret.test(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), rel);
      else if (entry.isFile()) { output.push(rel); size += Buffer.byteLength(rel) + 1; }
    }
  }
  await walk(root);
  if (entriesSeen > 15000 || size > LIMIT - 4096) output.push('[listing shortened]');
  return output.join('\n') + (output.length ? '\n' : '');
}

export async function runCommand({ project, command, target, signal, log = () => {} }) {
  if (signal?.aborted) throw new Error('Command cancelled');
  const root = await realpath(project);
  if (root !== project && await realpath(path.dirname(project)) === path.dirname(project)) throw Error('Project path changed');
  if (command === 'files') {
    const result = await files(root, signal);
    if (signal?.aborted) throw new Error('Command cancelled');
    log(result);
    return result;
  }
  const commands = {
    status: ['git', ['-c', 'core.fsmonitor=false', 'status', '--short']],
    diff: ['git', ['-c', 'core.fsmonitor=false', 'diff', '--no-ext-diff', '--no-textconv']],
    'node-test': [process.execPath, ['--test', '--test-reporter=tap']],
    'node-check': [process.execPath, ['--check']],
    'python-test': ['python3', ['-I', '-m', 'unittest', 'discover']],
    'python-check': ['python3', ['-I', '-m', 'py_compile']],
  };
  if (!Object.hasOwn(commands, command)) throw new Error('Unsupported command');
  const [executable, args] = commands[command];
  if (command.endsWith('-check')) {
    if (typeof target !== 'string' || !target || target.startsWith('-') || path.isAbsolute(target) || target.split(/[\\/]/).some(part => !part || part === '.' || part === '..' || part.startsWith('-'))) throw new Error('Invalid target path');
    const resolved = await realpath(path.join(root, target));
    if (!resolved.startsWith(root + path.sep)) throw new Error('Target is outside project');
    args.push(resolved);
  }
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd: root, shell: false, detached: process.platform !== 'win32', env: { PATH: '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin', LANG: 'C.UTF-8', HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', PAGER: 'cat', PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', size = 0, failure;
    const stop = reason => {
      if (failure) return;
      failure = reason;
      try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch {}
    };
    const onAbort = () => stop('Command cancelled');
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    const timer = setTimeout(() => stop('Command timed out'), TIMEOUT);
    const collect = chunk => {
      size += chunk.length;
      if (size > LIMIT) return stop('Command output exceeds limit');
      const text = chunk.toString('utf8');
      output += text;
      log(text);
    };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.on('error', error => { failure ||= `Unable to start command: ${error.message}`; });
    child.on('close', (code, sig) => {
      clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      if (failure) reject(new Error(failure));
      // Python 3.12 and newer end with code 5 when there are no tests; older ones end with 0 (below).
      else if (command === 'python-test' && code === 5 && /^Ran 0 tests? in /m.test(output)) reject(Error(NO_TESTS));
      else if (code !== 0) reject(new Error(`Command failed (${sig || code})${output ? `: ${output}` : ''}`));
      else if ((command === 'node-test' && /^# pass 0$/m.test(output)) ||
               (command === 'python-test' && /^Ran 0 tests? in /m.test(output))) reject(Error(NO_TESTS));
      else resolve(output);
    });
  });
}
