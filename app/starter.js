// Which folders Plaindesk starts with, and where it looks for AI tools.
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

const isFolder = path => { try { return statSync(path).isDirectory(); } catch { return false; } };

// The very first start makes "Plaindesk Projects" in your home folder, so there is a safe place to make things.
// Someone who already has chats or folders keeps what they had: Plaindesk's own folder.
export function startFolders({ home, data, app }) {
  const mine = join(home, 'Plaindesk Projects'), saved = join(data, 'workspace.json');
  if (!existsSync(mine) && !existsSync(saved) && !existsSync(join(data, 'projects.json'))) {
    try { mkdirSync(mine); } catch { /* the app folder is used */ }
  }
  if (!isFolder(mine)) return [app];
  let used = false;
  try { used = readFileSync(saved, 'utf8').includes(JSON.stringify(app)); } catch { /* nothing saved yet */ }
  return used ? [realpathSync(mine), app] : [realpathSync(mine)];
}

// Installers put AI tools in folders that an app opened with a double click does not know about. Your own PATH goes first.
export function toolFolders(path, home, node) {
  const all = (path || '').split(delimiter).filter(Boolean);
  for (const dir of [join(home, '.local', 'bin'), join(home, '.opencode', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', dirname(node)]) if (!all.includes(dir)) all.push(dir);
  return all.join(delimiter);
}
