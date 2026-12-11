// The documentation's links into the code stay true: every relative link points at a file that
// exists, links name code by what it is called (never by line number, which goes stale), and a
// name in a link is declared in the file the link points at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const walk = (dir) => readdirSync(path.join(ROOT, dir)).flatMap((f) => {
  const p = path.join(dir, f);
  if (['node_modules', '.git'].includes(f)) return [];
  return statSync(path.join(ROOT, p)).isDirectory() ? walk(p) : [p];
});
const docs = walk('.').filter((f) => f.endsWith('.md'));
const CODE = /\.(js|mjs|cjs|gs|css|html|py)$/;
const declared = (file, name) => new RegExp(
  `^\\s*(?:export\\s+)?(?:async\\s+)?(?:function\\s+${name}\\b|(?:const|let|var|class)\\s+${name}\\b|def\\s+${name}\\b|${name}\\s*=)`, 'm',
).test(readFileSync(file, 'utf8'));

for (const doc of docs) {
  test(`links in ${doc}`, () => {
    const text = readFileSync(path.join(ROOT, doc), 'utf8');
    for (const m of text.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
      const [, label, href] = m;
      if (/^[a-z]+:/i.test(href) || href.startsWith('#')) continue;
      const [target, anchor] = href.split('#');
      const file = path.join(ROOT, path.dirname(doc), decodeURIComponent(target));
      assert.ok(existsSync(file), `${doc}: ${href} does not exist`);
      if (!CODE.test(target)) continue;
      assert.ok(!/^L\d/.test(anchor || ''), `${doc}: ${href} links a line number: name the function instead`);
      // `name`, `a` / `b`, `A` and `B`: each a name declared in that file (paths and calls are fine).
      for (const n of label.matchAll(/`([A-Za-z_$][\w$]*)`/g)) {
        assert.ok(declared(file, n[1]), `${doc}: ${n[1]} is not declared in ${target}`);
      }
    }
  });
}
