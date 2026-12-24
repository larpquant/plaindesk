// Stops the copy of Plaindesk that runs, so that opening it again starts a fresh one.
// `node app/stop.js` leaves it alone while an AI is working; `node app/stop.js --force` does not.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const wait = ms => new Promise(r => setTimeout(r, ms));
const run = (command, args) => { try { return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim(); } catch { return ''; } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// What answers on the port: null (nothing), false (another program) or what Plaindesk says about itself.
async function running(port) {
  if (port === '0') return null;
  try {
    const res = await fetch('http://127.0.0.1:' + port + '/api/alerts', { headers: { 'X-Plaindesk': '1' }, signal: AbortSignal.timeout(3000) });
    const body = await res.json().catch(() => null);
    return Array.isArray(body?.tasks) ? body : false;
  } catch (e) { return e.cause?.code === 'ECONNREFUSED' ? null : false; }
}
// Older versions do not say their process number; then the system is asked who listens on the port.
function processOf(copy, port) {
  const pid = Number(copy.pid ?? run(process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-t']).split('\n')[0]);
  // Only ever stop our own server, never whatever else has that number.
  return Number.isInteger(pid) && pid > 1 && /server\.js(\s|$)/.test(run('/bin/ps', ['-o', 'command=', '-p', String(pid)])) ? pid : null;
}

// Gives 'free' (nothing ran), 'stopped', 'busy' (an AI is working), 'stuck' (could not stop it) or 'other' (another program).
export async function stopRunning(port, { force = false } = {}) {
  const copy = await running(port);
  if (copy === null) return 'free';
  if (!copy) return 'other';
  const busy = copy.busy ?? (copy.tasks.some(t => ['running', 'queued'].includes(t?.status)) || Boolean(copy.chats?.some(c => c?.status === 'running')));
  if (busy && !force) return 'busy';
  const pid = processOf(copy, port);
  if (!pid) return 'stuck';
  // It saves its work first. One that still hangs after five seconds is ended.
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    try { process.kill(pid, signal); } catch { /* already gone */ }
    for (let i = 0; i < 50 && alive(pid); i++) await wait(100);
    if (!alive(pid)) return 'stopped';
  }
  return 'stuck';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = await stopRunning(process.env.PORT || '4280', { force: process.argv.includes('--force') });
  process.exitCode = ['free', 'stopped'].includes(result) ? 0 : 1;
}
