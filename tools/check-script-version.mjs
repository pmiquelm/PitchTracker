// CI check: when a branch changes the sheet script (apps-script/), its VERSION must go up, because
// the deploy workflow only passes once the live script reports the new VERSION.
//
//   node tools/check-script-version.mjs <base ref, e.g. origin/main>
import { execFileSync } from 'node:child_process';

const base = process.argv[2];
if (!base) { console.error('Usage: node tools/check-script-version.mjs <base ref>'); process.exit(2); }
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const version = (text) => Number(/^const VERSION = (\d+);/m.exec(text)?.[1]);

const changed = git('diff', '--name-only', `${base}...HEAD`, '--', 'apps-script/').trim();
if (!changed) { console.log('The sheet script is unchanged.'); process.exit(0); }
const was = version(git('show', `${base}:apps-script/Code.gs`));
const now = version(git('show', 'HEAD:apps-script/Code.gs'));
if (!(now > was)) {
  console.error(`apps-script/ changed (${changed.split('\n').join(', ')}) but VERSION in Code.gs is ${now}, was ${was}: bump it.`);
  process.exit(1);
}
console.log(`The sheet script changed and VERSION went from ${was} to ${now}.`);
