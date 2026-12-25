// Git helpers for agent mode and the Git panel.
//
// Agent mode: before and after each turn Plaindesk takes a picture of the folder as a git tree, using its own
// temporary index, so your staged files, branches and stash are never touched. Undo puts back only files that are
// still exactly as the agent left them. Files git ignores (.env, build output) are not in the picture.
import { execFileSync } from 'node:child_process';
import { copyFileSync, rmSync, rmdirSync, mkdtempSync, existsSync, writeFileSync, mkdirSync, chmodSync, lstatSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join, dirname, isAbsolute, resolve, relative } from 'node:path';

// Paths are taken literally: "[id].js" is that one file, never a pattern that also matches "i.js".
const raw = (cwd, args, opts = {}) => execFileSync('git', ['--literal-pathspecs', '-c', 'core.quotepath=off', ...args], { cwd, encoding: opts.buffer ? undefined : 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000, ...opts });

export function inRepo(project) {
  try { return raw(project, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'; } catch { return false; }
}

// A folder without git gets a history of its own in the Plaindesk data folder, only for Undo. Nothing is put in your folder.
// Hidden, secret-looking and downloaded files are left out, and copies older than 30 days are removed.
let histories = null;
const tidied = new Set();
export function keepHistories(dir) { histories = dir; }
// The same names edit.js calls secret, so everything the built-in agent may change is also covered.
const LEFT_OUT = ['.*', 'node_modules/', 'venv/', '__pycache__/', ...['secret', 'secrets', 'credential', 'credentials', 'password', 'passwd', 'token', 'private', 'apikey', 'api-key'].flatMap(w => [w, w + '[._-]*', '*[._-]' + w, '*[._-]' + w + '[._-]*']), '*.pem', '*.key', '*.p12', '*.pfx', '*.keystore', 'id_rsa*', 'id_ed25519*'];
function ownHistory(project) {
  if (!histories) return null;
  const dir = join(histories, createHash('sha256').update(project).digest('hex').slice(0, 24));
  const env = { ...process.env, GIT_DIR: dir, GIT_WORK_TREE: project };
  if (!existsSync(join(dir, 'HEAD'))) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    execFileSync('git', ['init', '-q', '--bare', dir], { stdio: 'ignore', timeout: 20000 });
    raw(project, ['config', 'core.bare', 'false'], { env });
    raw(project, ['config', 'core.ignorecase', 'true'], { env });
    raw(project, ['config', 'core.autocrlf', 'false'], { env });
    mkdirSync(join(dir, 'info'), { recursive: true });
    writeFileSync(join(dir, 'info', 'exclude'), LEFT_OUT.join('\n') + '\n');
  }
  if (!tidied.has(project)) { tidied.add(project); try { raw(project, ['prune', '--expire=30.days.ago'], { env }); } catch { /* tidied another time */ } }
  return env;
}
// Git for snapshots and Undo: the folder's own repository, else the history above.
const git = (project, args, opts = {}) => {
  const own = inRepo(project) ? null : ownHistory(project);
  return raw(project, args, own ? { ...opts, env: { ...own, ...(opts.env?.GIT_INDEX_FILE ? { GIT_INDEX_FILE: opts.env.GIT_INDEX_FILE } : {}) } } : opts);
};
const canUndo = project => inRepo(project) || Boolean(histories);

// A git tree of the folder as it is now (tracked and untracked files, not ignored ones).
export const SNAPSHOT_MAX = 200 * 1024 * 1024;
export function snapshotTree(project, max = SNAPSHOT_MAX) {
  if (!canUndo(project)) return null;
  // Every untracked file is copied into git's store, so a folder full of large untracked files is left out.
  let size = 0;
  for (const path of git(project, ['ls-files', '-z', '--others', '--exclude-standard', '--', '.']).split('\0').filter(Boolean)) {
    try { size += lstatSync(join(project, path)).size; } catch { /* gone meanwhile */ }
    if (size > max) throw Error('This folder has more than ' + Math.round(max / 1048576) + ' MB of files git does not track yet, so Plaindesk cannot keep a copy for Undo.');
  }
  const dir = mkdtempSync(join(tmpdir(), 'plaindesk-index-'));
  const index = join(dir, 'index');
  try {
    const real = git(project, ['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim();
    // Start from a copy of the real index so unchanged files are not read again.
    // Keep the index file's own time, so git still re-reads files changed in the same second it was written.
    if (existsSync(real)) { copyFileSync(real, index); const t = statSync(real); utimesSync(index, t.atime, t.mtime); }
    const env = { ...process.env, GIT_INDEX_FILE: index };
    git(project, ['add', '-A', '--', '.'], { env });
    const tree = git(project, ['write-tree'], { env }).trim();
    // Our own history remembers what it has seen, so the next snapshot is quick.
    if (!inRepo(project)) { const t = statSync(index); copyFileSync(index, real); utimesSync(real, t.atime, t.mtime); }
    return tree;
  } catch { return null; } finally { rmSync(dir, { recursive: true, force: true }); }
}

const prefixOf = project => git(project, ['rev-parse', '--show-prefix']).trim();

// Files that differ between two trees, inside the folder, as { path, status } (A added, M changed, D deleted).
export function changedFiles(project, before, after) {
  if (!before || !after || before === after) return [];
  // -z: status and name take turns, and names come as they are (without it git writes "caf\303\251.txt" for café.txt).
  const parts = git(project, ['diff-tree', '-r', '-z', '--no-renames', '--name-status', '--relative', before, after, '--', '.']).split('\0');
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) files.push({ path: parts[i + 1], status: parts[i][0] });
  return files;
}

export function treeDiff(project, before, after, max = 60000) {
  if (!before || !after || before === after) return '';
  const text = git(project, ['diff-tree', '-p', '--no-renames', '--no-color', '--relative', before, after, '--', '.']);
  return text.length > max ? text.slice(0, max) + '\n… (cut, ' + Math.round(text.length / 1024) + ' KB in all)' : text;
}

function blobAt(project, tree, path) {
  // --verify: without it git answers a missing "[id].js" with the question itself instead of an error.
  try { return git(project, ['rev-parse', '--verify', '--quiet', tree + ':' + prefixOf(project) + path]).trim(); } catch { return null; }
}
function modeAt(project, tree, path) {
  // ls-tree reads names from the folder it runs in, so a subfolder's prefix is not added here.
  const line = git(project, ['ls-tree', tree, '--', path]).trim();
  return line ? line.split(' ')[0] : null;
}
function currentBlob(project, path) {
  const full = join(project, path);
  try { const s = lstatSync(full); if (!s.isFile()) return s.isSymbolicLink() ? 'link' : 'other'; } catch { return null; }
  return git(project, ['hash-object', '--', path]).trim();
}

// Put the agent's changes back. Refuses (and changes nothing) if any of those files changed again since.
export function undoWork(project, work) {
  if (!work?.before || !work?.after || !Array.isArray(work.files) || !canUndo(project)) throw Error('This work cannot be undone.');
  const changedSince = work.files.filter(f => currentBlob(project, f.path) !== blobAt(project, work.after, f.path));
  if (changedSince.length) throw Error('These files changed after the agent finished, so nothing was undone: ' + changedSince.map(f => f.path).slice(0, 8).join(', '));
  const done = [];
  try {
    for (const f of work.files) {
      const full = join(project, f.path);
      const blob = blobAt(project, work.before, f.path);
      if (!blob) {
        rmSync(full, { force: true }); done.push(f);
        // Folders the agent made for this file go too, once they are empty.
        for (let dir = dirname(f.path); dir !== '.' && !blobAt(project, work.before, dir); dir = dirname(dir)) { try { rmdirSync(join(project, dir)); } catch { break; } }
        continue;
      }
      const bytes = git(project, ['cat-file', 'blob', blob], { buffer: true });
      mkdirSync(dirname(full), { recursive: true });
      if (modeAt(project, work.before, f.path) === '120000') { rmSync(full, { force: true }); execFileSync('ln', ['-s', bytes.toString('utf8'), full]); }
      else { writeFileSync(full, bytes); chmodSync(full, modeAt(project, work.before, f.path) === '100755' ? 0o755 : 0o644); }
      done.push(f);
    }
  } catch (err) {
    throw Error('Undo stopped part-way (' + done.length + ' of ' + work.files.length + ' files put back): ' + String(err?.message || err).slice(0, 200));
  }
  return { ...work, status: 'undone', undone: Date.now() };
}

// The Git panel: what is uncommitted in the folder, and a commit of the files you tick.
export function gitStatus(project) {
  if (!inRepo(project)) return { repo: false };
  const branch = git(project, ['branch', '--show-current']).trim() || '(no branch)';
  const files = git(project, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', '.']).split('\0').filter(Boolean)
    .map(entry => ({ code: entry.slice(0, 2), path: entry.slice(3) })).slice(0, 400);
  let last = '';
  try { last = git(project, ['log', '-1', '--format=%h %s']).trim(); } catch { /* no commits yet */ }
  const root = git(project, ['rev-parse', '--show-toplevel']).trim();
  const prefix = prefixOf(project);
  return { repo: true, branch, last, prefix, root, files: files.map(f => ({ ...f, path: f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path })) };
}

export function fileDiff(project, path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || relative(project, resolve(project, path)).startsWith('..')) throw Error('Choose a file in this folder.');
  const tracked = (() => { try { git(project, ['ls-files', '--error-unmatch', '--', path]); return true; } catch { return false; } })();
  let text = '';
  if (tracked) text = git(project, ['diff', '--no-color', 'HEAD', '--', path]);
  else if (existsSync(join(project, path))) { try { git(project, ['diff', '--no-color', '--no-index', '/dev/null', path]); } catch (e) { text = String(e.stdout || ''); } }
  return text.length > 80000 ? text.slice(0, 80000) + '\n… (cut)' : text;
}

const SECRETISH = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx)|id_(rsa|ed25519)[^/]*|credentials[^/]*\.json|secrets?[^/]*\.json|\.npmrc)$/i;

// Commit only the ticked files, with your message. Never pushes, amends or rewrites anything.
export function commitFiles(project, paths, message, scan = scanStaged) {
  if (!inRepo(project)) throw Error('This folder is not a git repository.');
  if (typeof message !== 'string' || !message.trim() || message.length > 5000) throw Error('Write a commit message.');
  if (!Array.isArray(paths) || !paths.length || paths.length > 400 || paths.some(p => typeof p !== 'string' || !p || isAbsolute(p) || relative(project, resolve(project, p)).startsWith('..')))
    throw Error('Tick the files to commit.');
  const risky = paths.filter(p => SECRETISH.test(p));
  if (risky.length) throw Error('These look like secret files and are never committed from Plaindesk: ' + risky.join(', '));
  const status = gitStatus(project);
  const known = new Set(status.files.map(f => f.path));
  const unknown = paths.filter(p => !known.has(p));
  if (unknown.length) throw Error('These files have nothing to commit (refresh the list): ' + unknown.slice(0, 5).join(', '));
  // Commit from a temporary index built from HEAD plus the ticked files, so anything else you staged stays as it is.
  const dir = mkdtempSync(join(tmpdir(), 'plaindesk-commit-'));
  const index = join(dir, 'index');
  try {
    const env = { ...process.env, GIT_INDEX_FILE: index };
    let head = null;
    try { head = git(project, ['rev-parse', '--verify', 'HEAD']).trim(); } catch { /* first commit */ }
    if (head) git(project, ['read-tree', 'HEAD'], { env });
    git(project, ['add', '-A', '--', ...paths], { env });
    const problem = scan(project, env);
    if (problem) throw Error(problem);
    const tree = git(project, ['write-tree'], { env }).trim();
    const commit = git(project, ['commit-tree', tree, ...(head ? ['-p', head] : []), '-F', '-'], { input: message.trim() + '\n' }).trim();
    // Move the branch only if nobody else committed meanwhile.
    git(project, ['update-ref', '-m', 'Plaindesk commit', 'HEAD', commit, ...(head ? [head] : ['0000000000000000000000000000000000000000'])]);
    // Bring the real index in line for the committed files only.
    git(project, ['reset', '-q', '--', ...paths]);
    return { commit: commit.slice(0, 7), files: paths.length };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Secret scan of what is about to be committed. gitleaks if installed; otherwise a few obvious key patterns.
export function scanStaged(project, env) {
  const diff = git(project, ['diff', '--cached', '--no-color', '-U0'], { env });
  try {
    execFileSync('gitleaks', ['stdin', '--no-banner', '--redact', '--exit-code', '3'], { input: diff, stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000 });
    return null;
  } catch (e) {
    if (e.status === 3) return 'The secret scan (gitleaks) found what looks like a key or password in these changes. Nothing was committed.';
    // If the scan itself fails, do not commit without it.
    if (e.code !== 'ENOENT') return 'The secret scan (gitleaks) did not finish, so nothing was committed. Try again.';
  }
  return /(sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[0-9A-Za-z_-]{30,})/.test(diff)
    ? 'These changes contain what looks like a key. Nothing was committed.' : null;
}
