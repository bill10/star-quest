// A scratch git setup for Settings' Update tests (test/update.test.js, test/settings-page.test.js):
// a bare origin, a clone that plays Star Quest's checkout, and a second clone that pushes to origin.
import { execFileSync } from 'child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// origin.git, star-quest (the checkout, on main, tracking origin) and dev (pushes to origin)
export function scratchCheckout() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sq-update-')));
  const origin = join(root, 'origin.git'), dir = join(root, 'star-quest'), dev = join(root, 'dev');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, dev], { stdio: 'ignore' });
  for (const d of [dev]) { git(d, 'config', 'user.email', 'dev@example.com'); git(d, 'config', 'user.name', 'Dev'); git(d, 'checkout', '-q', '-b', 'main'); }
  writeFileSync(join(dev, 'README.md'), '# Star Quest\n');
  writeFileSync(join(dev, 'package-lock.json'), '{"v":1}\n');
  git(dev, 'add', '.'); git(dev, 'commit', '-q', '-m', 'First light'); git(dev, 'push', '-q', 'origin', 'main');
  execFileSync('git', ['clone', '-q', origin, dir], { stdio: 'ignore' });
  git(dir, 'config', 'user.email', 'me@example.com'); git(dir, 'config', 'user.name', 'Me');
  const push = (...subjects) => { for (const s of subjects) { writeFileSync(join(dev, 'log.txt'), `${s}\n`, { flag: 'a' }); git(dev, 'add', '.'); git(dev, 'commit', '-q', '-m', s); } git(dev, 'push', '-q', 'origin', 'main'); };
  return { root, origin, dir, dev, push, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

