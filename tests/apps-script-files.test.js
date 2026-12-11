// The sheet script is several .gs files that Apps Script runs in one global scope, in an order
// that isn't guaranteed. So no top-level name may be declared twice (the later file would silently
// replace it), and no file may need another file's top-level values while it loads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parse } from 'espree';

const DIR = new URL('../apps-script/', import.meta.url);
const files = readdirSync(DIR).filter((f) => f.endsWith('.gs'));
const asts = Object.fromEntries(files.map((f) => [f, parse(readFileSync(new URL(f, DIR), 'utf8'), { ecmaVersion: 2022, sourceType: 'script' })]));
const names = (st) => (st.type === 'FunctionDeclaration' ? [st.id.name]
  : st.type === 'VariableDeclaration' ? st.declarations.map((d) => d.id.name) : []);

test('the deploy workflow and the setup instructions know every file', () => {
  assert.ok(files.includes('Code.gs'));
  const workflow = readFileSync(new URL('../.github/workflows/deploy-apps-script.yml', import.meta.url), 'utf8');
  assert.match(workflow, /apps-script\/\*\*/, 'the workflow deploys on a change to any file');
});

test('no top-level name is declared in two files', () => {
  const where = {};
  for (const f of files) {
    for (const st of asts[f].body) {
      for (const n of names(st)) {
        assert.ok(!where[n], `${n} is declared in ${where[n]} and ${f}`);
        where[n] = f;
      }
    }
  }
});

test('no file reads another file\'s top-level values while it loads', () => {
  const where = {};
  for (const f of files) for (const st of asts[f].body) for (const n of names(st)) where[n] = f;
  for (const f of files) {
    for (const st of asts[f].body.filter((s) => s.type === 'VariableDeclaration')) {
      const walk = (n) => {
        if (!n || typeof n.type !== 'string' || /Function/.test(n.type)) return; // functions run later
        if (n.type === 'Identifier' && where[n.name] && where[n.name] !== f) {
          assert.fail(`${f}: ${names(st).join(', ')} uses ${n.name} from ${where[n.name]} while loading`);
        }
        for (const v of Object.values(n)) (Array.isArray(v) ? v : [v]).forEach((c) => c && typeof c.type === 'string' && walk(c));
      };
      walk(st);
    }
  }
});
