import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, realpath, lstat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HELP, VERSION, parseArgs } from '../src/cli.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const run = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 5000, maxBuffer: 128 * 1024 });

test('parses explicit fixed commands, options and default format', () => {
  assert.deepEqual(parseArgs(['--help']), { command:'help' });
  assert.deepEqual(parseArgs(['--version']), { command:'version' });
  assert.deepEqual(parseArgs(['init','--dest','new folder','--template','reviewed']), { command:'init', template:'reviewed', dest:'new folder' });
  assert.deepEqual(parseArgs(['check','--project','reviewed','--trust-local-code']), { command:'check',project:'reviewed',trust:true });
  assert.deepEqual(parseArgs(['audit','--trust-local-code','--project','reviewed','--auditor','local audit']), { command:'audit',project:'reviewed',auditor:'local audit',format:'markdown',trust:true });
  assert.deepEqual(parseArgs(['audit','--project','reviewed','--auditor','local audit','--format','json','--trust-local-code']), { command:'audit',project:'reviewed',auditor:'local audit',format:'json',trust:true });
  assert.deepEqual(parseArgs(['skills','--catalog','reviewed','--trust-local-code']), { command:'skills',catalog:'reviewed',trust:true });
});

test('strict parser denies unknown, duplicate, missing, ambiguous or unsupported options', () => {
  const invalid = [
    [], ['help'], ['--help','--version'], ['--version','extra'], ['unknown'],
    ['init','--template','a'], ['init','--template','a','--dest','b','--trust-local-code'],
    ['init','--template','a','--dest','b','--dest','c'], ['init','--template','--dest','b'],
    ['init','--template','a','--dest'], ['init','--template','a','--dest',''],
    ['init','--template','a','--dest','  '], ['init','--template','a','--dest','x'.repeat(4097)],
    ['init','--template','a','--dest','safe\0bad'], ['init','--template','a','--dest','line\nname'],
    ['init','--template','a','--dest','safe\x1b[31m'], ['init','--template','a','--dest','safe\u202ebad'],
    ['init','--template','a','--destination','b'], ['init','--template=a','--dest','b'],
    ['check','--project','a','--trust-local-code','--trust-local-code'],
    ['check','--project','a','--trust-local-code','--format','json'],
    ['check','--project','a','--trust-local-code','true'],
    ['check','--project','-bad','--trust-local-code'],
    ['audit','--project','a','--auditor','b','--format','html','--trust-local-code'],
    ['audit','--project','a','--auditor','b','--format','json','--format','markdown','--trust-local-code'],
    ['skills','--catalog','a','--trust-local-code','--cmd','anything'],
    ['skills','--catalog','a','--trust-local-code=true'],
    ['skills','--catalog','a','--trust-local-code','--help']
  ];
  for (const args of invalid) assert.throws(() => parseArgs(args));
  assert.throws(() => parseArgs(null));
  assert.throws(() => parseArgs([1]));
});

test('trust is required for all commands that run local code', () => {
  for (const args of [
    ['check','--project','a'],
    ['audit','--project','a','--auditor','b'],
    ['skills','--catalog','a'],
  ]) assert.throws(() => parseArgs(args), /Explicit --trust-local-code is required/);
});

test('actual CLI help and version are successful, self-contained and no warnings', () => {
  const help = run(['--help']);
  assert.ifError(help.error);
  assert.equal(help.status, 0);
  assert.equal(help.stderr, '');
  assert.equal(help.stdout, HELP);
  assert.match(help.stdout, /not an execution sandbox/i);
  assert.match(help.stdout, /--trust-local-code/);
  const version = run(['--version']);
  assert.ifError(version.error);
  assert.equal(version.status, 0);
  assert.equal(version.stderr, '');
  assert.equal(version.stdout, VERSION + '\n');
});

test('actual CLI denies absent trust before any local child code runs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'voss-cli-denied-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const marker = join(dir, 'executed');
  const code = `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'not expected');`;
  // Synthetic files at all standard local code entry points. They must not
  // be imported, executed or inspected when trust is absent.
  for (const name of ['src','scripts','dist','skills']) await mkdir(join(dir, name));
  for (const file of ['scripts/build.mjs','scripts/validate.mjs','src/cli.mjs','test.mjs']) await writeFile(join(dir, file), code);
  await writeFile(join(dir, 'package.json'), JSON.stringify({ type:'module', scripts:{ build:'node scripts/build.mjs', test:'node test.mjs' } }));
  await writeFile(join(dir, 'dist','index.html'), '<!doctype html><title>synthetic</title>');
  for (const args of [
    ['check','--project',dir],
    ['audit','--project',dir,'--auditor',dir],
    ['skills','--catalog',dir],
  ]) {
    const denied = run(args);
    assert.ifError(denied.error);
    assert.equal(denied.status, 2);
    assert.equal(denied.stdout, '');
    assert.match(denied.stderr, /Explicit --trust-local-code is required/);
    assert.ok(!denied.stderr.includes(dir));
    await assert.rejects(lstat(marker), { code:'ENOENT' });
  }
});

test('actual CLI invalid arguments return 2 and never echo arbitrary values', () => {
  const synthetic = 'synthetic-private-argument';
  const result = run(['check','--project',synthetic,'--unknown',synthetic]);
  assert.ifError(result.error);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Unknown or misplaced option/);
  assert.ok(!result.stderr.includes(synthetic));
});


test('actual CLI init failures report safe inspection advice without echoing paths or touching existing destinations', async t => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'voss-cli-init-error-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const template = join(dir, 'synthetic-private-template');
  const dest = join(dir, 'synthetic-private-destination');
  const expected = 'Voss CLI: Initialization failed. Verify reviewed template and new destination; inspect the destination if partial output remains.\n';
  await mkdir(template);
  await mkdir(dest);
  const sentinel = join(dest, 'preserve.txt');
  await writeFile(sentinel, 'fixture');
  const existing = run(['init','--template',template,'--dest',dest]);
  assert.ifError(existing.error);
  assert.equal(existing.status, 1);
  assert.equal(existing.stdout, '');
  assert.equal(existing.stderr, expected);
  assert.equal(await readFile(sentinel, 'utf8'), 'fixture');
  const missingDest = join(dir, 'another-new-directory');
  const missingSource = run(['init','--template',join(dir,'missing-private-template'),'--dest',missingDest]);
  assert.ifError(missingSource.error);
  assert.equal(missingSource.status, 1);
  assert.equal(missingSource.stdout, '');
  assert.equal(missingSource.stderr, expected);
  await assert.rejects(lstat(missingDest), { code:'ENOENT' });
});


test('actual trusted CLI preserves workflow code 2 for invalid or unsafe checkouts', async t => {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'voss-cli-invalid-checkout-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'synthetic-private-checkout');
  for (const args of [
    ['check','--project',path,'--trust-local-code'],
    ['audit','--project',path,'--auditor',path,'--trust-local-code'],
    ['skills','--catalog',path,'--trust-local-code'],
  ]) {
    const result = run(args);
    assert.ifError(result.error);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Invalid or unsafe local checkout/);
    assert.ok(!result.stderr.includes(path));
  }
});
