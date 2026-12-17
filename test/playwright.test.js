import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { validateContract } from '../src/contract.js';
import { runProof } from '../src/runner.js';

// Exercise the local CLI boundary without requiring a browser for Proof's own tests.
const cli = `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync('scenario.json'));
const dir = args.find(a => a.startsWith('--output=')).slice(9);
if (args.includes('--') || args[0] !== 'test' || !args.includes('--project=chromium') ||
    !args.includes('--reporter=json') || !new RegExp(args.at(-1)).test(path.resolve(config.spec))) process.exit(3);
fs.mkdirSync(dir, {recursive: true});
const file = path.join(dir, 'image (1)#.png');
fs.writeFileSync(file, 'screenshot');
const results = config.attempts.map(status => ({
  status, error: status === 'failed' ? {message:'expected button to be visible'} : undefined,
  attachments: [{name:'screenshot', contentType:'image/png', path:file},
    {name:'trace', contentType:'application/zip', path:path.resolve('scenario.json')}]
}));
const test = {projectName:'chromium', status:config.status, results};
const entry = {title:'button', file:config.spec, tests:[test]};
fs.writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE, JSON.stringify({
  config:{rootDir:process.cwd()}, suites:[{suites:[{specs:[entry]}]}], errors:[]
}));
process.exit(config.exit);
`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'proof browser '));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const packageDir = join(root, 'node_modules/@playwright/test');
  mkdirSync(packageDir, { recursive: true });
  mkdirSync(join(root, '.proof'));
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({exports:{'./cli':'./cli.cjs'}}));
  writeFileSync(join(packageDir, 'cli.cjs'), cli);
  return root;
}

async function run(root, scenario, artifacts) {
  const spec = 'tests/button [dark].spec.js';
  writeFileSync(join(root, 'scenario.json'), JSON.stringify({ spec, ...scenario }));
  const criterion = { id:'browser', title:'Button', type:'playwright', project:'chromium', spec, artifacts };
  writeFileSync(join(root, '.proof/contract.json'), JSON.stringify({ schemaVersion:1, task:'button', criteria:[criterion] }));
  return runProof(root);
}

test('Playwright links selected attachments in the generated Markdown report', async (t) => {
  const root = fixture(t);
  const run1 = await run(root, { attempts:['passed'], status:'expected', exit:0 }, ['screenshot']);
  assert.equal(run1.summary.verdict, 'PROVEN');
  assert.deepEqual(run1.results[0].artifacts.map(a => a.kind), ['screenshot']);
  const report = join(root, '.proof/reports', run1.id + '.md');
  const href = readFileSync(report, 'utf8').match(/\[screenshot\]\(([^)]+)\)/)[1];
  const target = resolve(dirname(report), decodeURIComponent(href));
  assert.equal(target, resolve(root, run1.results[0].artifacts[0].path));
  assert.ok(existsSync(target));
  const run2 = await run(root, { attempts:['passed'], status:'expected', exit:0 }, ['trace']);
  assert.equal(run2.summary.verdict, 'PARTIAL');
  assert.match(run2.results[0].detail, /missing trace/);
  assert.notEqual(run2.results[0].artifacts[0].path, run1.results[0].artifacts[0].path);
  assert.ok(existsSync(target));
});

test('Playwright preserves failed assertions, retries, nonzero exits and skipped tests', async (t) => {
  const root = fixture(t);
  for (const [attempts, status, exit, verdict] of [
    [['failed'], 'unexpected', 1, 'FAILED'],
    [['failed','passed'], 'flaky', 0, 'FAILED'],
    [['failed'], 'expected', 0, 'FAILED'],
    [['passed'], 'expected', 1, 'FAILED'],
    [['skipped'], 'skipped', 0, 'PARTIAL']
  ]) {
    const report = await run(root, { attempts, status, exit }, []);
    assert.equal(report.summary.verdict, verdict);
    if (attempts.includes('failed')) assert.match(report.results[0].detail, /expected button to be visible/);
  }
});

test('Playwright contract requires named selectors and supported artifact kinds', () => {
  const contract = { schemaVersion:1, task:'x', criteria:[{id:'x', title:'x', type:'playwright', artifacts:'png'}] };
  const errors = validateContract(contract);
  for (const name of ['project', 'spec', 'artifacts']) assert.ok(errors.some(e => e.includes(name)));
});
