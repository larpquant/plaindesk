// What `npm start` and "Start Plaindesk.command" run: starts the server and opens the page in your browser.
// A copy that already runs is closed first, unless an AI is working in it. PLAINDESK_OPEN=0 starts it without opening anything.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stopRunning } from './stop.js';

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) {
  console.error('Plaindesk needs a newer Node.js (22 or later). You have ' + process.versions.node + '.\nGet it from https://nodejs.org, install it, and start Plaindesk again.');
  process.exit(1);
}
const port = process.env.PORT || '4280';

function open(url) {
  if (process.env.PLAINDESK_OPEN === '0') return;
  const [command, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => { /* no browser to open: the address is printed */ });
  child.unref();
}

// Starting again gives you a fresh copy: the old one is closed first, unless an AI is working in it.
const there = await stopRunning(port), page = 'http://127.0.0.1:' + port + '/';
if (there === 'busy' || there === 'stuck') {
  console.log((there === 'busy' ? 'An AI is still working, so Plaindesk was not restarted: ' : 'Plaindesk is already running: ') + page);
  open(page);
} else if (there === 'other') {
  console.error('Another program is using the address Plaindesk needs (port ' + port + ').\nClose that program and try again, or use another number:\n\n  PORT=4179 npm start\n');
  process.exitCode = 1;
} else {
  const server = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'server.js'), ...process.argv.slice(2)], { stdio: ['inherit', 'pipe', 'inherit'] });
  let said = '', opened = false;
  server.stdout.on('data', chunk => {
    if (opened) { process.stdout.write(chunk); return; }
    said += chunk;
    const url = /listening on (http:\S+)\n/.exec(said)?.[1];
    if (!url) return;
    opened = true;
    console.log('Plaindesk is running: ' + url + '/\nKeep this window open while you use it. Close it to stop.');
    open(url + '/');
  });
  // Ctrl+C reaches the server by itself; here it only must not end this program first.
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => server.kill('SIGTERM'));
  process.on('SIGHUP', () => server.kill('SIGTERM'));
  server.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); if (opened) console.log('Plaindesk was closed. You can close this window.'); });
}
