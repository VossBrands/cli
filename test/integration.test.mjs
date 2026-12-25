import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, readFile, readdir, realpath, rm, access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));

async function fixture(t) {
  const dir = await mkdtemp(path.join(await realpath(os.tmpdir()), 'voss-cli-int-'));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}));
  return dir;
}

async function write(root, relative, value) {
  const destination = path.join(root, ...relative.split('/'));
  await mkdir(path.dirname(destination), {recursive:true});
  await writeFile(destination, value);
  return destination;
}

async function exists(file) {
  try { await access(file); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function run(args, {cwd, env = process.env} = {}) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd, env, encoding: 'utf8', timeout: 20_000, maxBuffer: 2 * 1024 * 1024,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, 'CLI interrupted unexpectedly');
  return result;
}

function status(result, expected) {
  assert.equal(result.status, expected, (result.stderr || result.stdout).slice(0,1000));
}

async function marker(root, name) {
  return exists(path.join(root, name));
}

async function tree(root) {
  const found = [];
  async function walk(relative) {
    for (const item of await readdir(path.join(root, relative), {withFileTypes:true})) {
      const child = relative ? relative + '/' + item.name : item.name;
      if (item.isDirectory()) await walk(child);
      else found.push(child);
    }
  }
  await walk('');
  return found.sort();
}

const FILES = [
  '.gitignore','CODE_OF_CONDUCT.md','CONTRIBUTING.md','LICENSE','README.md','SECURITY.md',
  'docs/ARCHITECTURE.md','docs/LAUNCH-CHECKLIST.md','docs/VALIDATION.md','package.json',
  'scripts/build.mjs','site.config.json','src/config.mjs','src/render.mjs','src/server.mjs',
  'test/build.test.mjs','test/integration.test.mjs','test/server.test.mjs',
].sort();

const buildScript = `
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('dist', {recursive:true});
writeFileSync('dist/index.html', '<!doctype html><html lang="en"><head><meta name="robots" content="noindex, nofollow"><title>Fixture</title></head><body><h1>Fixture</h1></body></html>');
writeFileSync('build-ran', 'synthetic');
`;
const testScript = `
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
test('controlled fixture build was run', () => {
  assert.ok(existsSync('dist/index.html'));
  writeFileSync('test-ran', 'synthetic');
});
`;

async function template(root, overrides = {}) {
  for (const file of FILES) await write(root, file, '# Synthetic integration fixture\n');
  await write(root, 'package.json', JSON.stringify({name:'@vossbrands/launch-kit',version:'0.1.0',private:true,type:'module',
    scripts:{build:'node ambient-forbidden.mjs',test:'node ambient-forbidden.mjs'}}));
  await write(root, 'site.config.json', JSON.stringify({name:'Synthetic fixture',description:'Local deterministic fixture only.',
    siteUrl:'https://example.test',indexable:false,...overrides}));
  await write(root, 'scripts/build.mjs', buildScript);
  for (const relative of ['src/config.mjs','src/render.mjs','src/server.mjs','test/integration.test.mjs','test/server.test.mjs']) {
    await write(root, relative, 'export {};\n');
  }
  await write(root, 'test/build.test.mjs', testScript);
  return root;
}

async function auditor(root) {
  await write(root, 'package.json', JSON.stringify({name:'@vossbrands/site-audit',private:true,type:'module',version:'0.1.0'}));
  await write(root, 'src/cli.mjs', `
import { writeFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const file = args[args.indexOf('--file') + 1];
if (!args.includes('--file') || args.includes('--url') || !readFileSync(file, 'utf8').includes('noindex')) process.exit(9);
const format = args[args.indexOf('--format') + 1];
writeFileSync('audit-ran', JSON.stringify(args));
process.stdout.write(format === 'json' ? JSON.stringify({schemaVersion:1, mode:'file', httpStatus:null, summary:{total:0,pass:0,fail:0,not_applicable:0,unverified:0}, findings:[], limitations:[]}) + '\\n' : '# Voss Site Audit\\n\\n## Summary\\nFixture audit\\n\\n## Findings\\nSynthetic only.\\n\\n## Limitations\\nSynthetic only.\\n');
`);
  return root;
}

async function catalog(root) {
  await write(root, 'package.json', JSON.stringify({name:'@vossbrands/agent-skills',private:true,type:'module',version:'0.1.0'}));
  await write(root, 'scripts/validate.mjs', "import {writeFileSync} from 'node:fs'; writeFileSync('skills-ran','synthetic'); console.log('Fixture catalog valid');\n");
  await write(root, 'test/validator.test.mjs', "import {test} from 'node:test'; import {existsSync,writeFileSync} from 'node:fs'; import assert from 'node:assert/strict'; test('controlled skills validation',()=>{assert.ok(existsSync('skills-ran'));writeFileSync('skills-test-ran','synthetic');});\n");
  return root;
}

test('init uses a fixed allowlist, ignores unrelated data and refuses destination overwrite', async t => {
  const dir = await fixture(t);
  const source = await template(path.join(dir, 'template & literal'), {name:'PRIVATE_FIXTURE_DO_NOT_COPY',siteUrl:'https://production-fixture.dev',indexable:true});
  const destination = path.join(dir, 'new project & literal');
  for (const relative of ['.git/config','.github/workflows/ci.yml','.env','dist/index.html','ambient-forbidden.mjs','secrets/private.txt']) {
    await write(source, relative, 'PRIVATE_FIXTURE_DO_NOT_COPY');
  }
  const result = run(['init','--template',source,'--dest',destination], {cwd:dir});
  status(result, 0);
  assert.deepEqual(await tree(destination), FILES);
  const config = JSON.parse(await readFile(path.join(destination,'site.config.json'),'utf8'));
  assert.equal(config.indexable, false);
  assert.equal(config.siteUrl, 'https://example.test');
  assert.equal(await marker(source,'build-ran'), false);
  assert.equal(await marker(destination,'build-ran'), false);
  assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_FIXTURE_DO_NOT_COPY/);
  for (const relative of FILES) {
    assert.doesNotMatch(await readFile(path.join(destination,relative),'utf8'), /PRIVATE_FIXTURE_DO_NOT_COPY/);
  }
  await write(destination, 'sentinel.txt', 'immutable fixture');
  const repeat = run(['init','--template',source,'--dest',destination], {cwd:dir});
  assert.notEqual(repeat.status, 0);
  assert.equal(await readFile(path.join(destination,'sentinel.txt'),'utf8'),'immutable fixture');
});

test('check, audit and skills deny code execution until explicit local-code trust', async t => {
  const dir = await fixture(t);
  const project = await template(path.join(dir,'project'));
  const audit = await auditor(path.join(dir,'auditor'));
  const skills = await catalog(path.join(dir,'catalog'));
  status(run(['check','--project',project],{cwd:dir}), 2);
  status(run(['audit','--project',project,'--auditor',audit],{cwd:dir}), 2);
  status(run(['skills','--catalog',skills],{cwd:dir}), 2);
  assert.equal(await marker(project,'build-ran'), false);
  assert.equal(await marker(project,'test-ran'), false);
  assert.equal(await marker(audit,'audit-ran'), false);
  assert.equal(await marker(skills,'skills-ran'), false);
});

test('trusted check builds then tests; audit uses local HTML and fixed format; skills validates without shell interpolation', async t => {
  const dir = await fixture(t);
  const project = await template(path.join(dir,'project & literal'));
  const audit = await auditor(path.join(dir,'auditor & literal'));
  const skills = await catalog(path.join(dir,'catalog & literal'));
  await write(project,'ambient-forbidden.mjs',"import {writeFileSync} from 'node:fs';writeFileSync('ambient-ran','synthetic');\n");
  status(run(['check','--project',project,'--trust-local-code'],{cwd:dir}),0);
  assert.equal(await marker(project,'build-ran'),true);
  assert.equal(await marker(project,'test-ran'),true);
  assert.equal(await marker(project,'ambient-ran'),false);
  const json = run(['audit','--project',project,'--auditor',audit,'--format','json','--trust-local-code'],{cwd:dir});
  status(json,0);
  assert.equal(JSON.parse(json.stdout).mode,'file');
  assert.equal(await marker(audit,'audit-ran'),true);
  const args = JSON.parse(await readFile(path.join(audit,'audit-ran'),'utf8'));
  assert.equal(args.includes('--url'),false);
  assert.equal(path.resolve(audit,args[args.indexOf('--file')+1]),path.join(project,'dist','index.html'));
  const markdown = run(['audit','--project',project,'--auditor',audit,'--format','markdown','--trust-local-code'],{cwd:dir});
  status(markdown,0);
  assert.match(markdown.stdout,/Fixture audit/);
  status(run(['skills','--catalog',skills,'--trust-local-code'],{cwd:dir}),0);
  assert.equal(await marker(skills,'skills-ran'),true);
});

test('unknown and duplicate arguments fail without executing code; operational subprocess failure returns 1', async t => {
  const dir = await fixture(t);
  const project = await template(path.join(dir,'project'));
  for (const args of [
    ['check','--project',project,'--project',project,'--trust-local-code'],
    ['check','--project',project,'--trust-local-code','--exec','ambient-forbidden.mjs'],
    ['check','--project',project,'--trust-local-code','extra'],
    ['audit','--project',project,'--auditor',project,'--format','shell','--trust-local-code'],
  ]) status(run(args,{cwd:dir}),2);
  assert.equal(await marker(project,'build-ran'),false);
  await write(project,'scripts/build.mjs',"process.exit(7);\n");
  status(run(['check','--project',project,'--trust-local-code'],{cwd:dir}),1);
  assert.equal(await marker(project,'test-ran'),false);
});
