import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile, realpath, symlink, link, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkProject, auditProject, checkSkills, resolveLocalCheckoutPath } from '../src/workflow.mjs';

async function fixture(t, name = 'checkout with spaces ; & (literal)') {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'voss-workflow-'));
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  async function repo(dir, marker) {
    const root = join(base, dir);
    await mkdir(root);
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: marker, type: 'module' }));
    return root;
  }
  const project = await repo(name, '@vossbrands/launch-kit');
  const auditor = await repo('auditor', '@vossbrands/site-audit');
  const catalog = await repo('catalog', '@vossbrands/agent-skills');
  for (const dir of [join(project, 'scripts'), join(project, 'test'), join(project, 'dist'),
    join(auditor, 'src'), join(catalog, 'scripts')]) await mkdir(dir);
  await writeFile(join(project, 'scripts', 'build.mjs'), `
    import { writeFileSync } from 'node:fs';
    if (process.argv.length !== 2 || process.env.VOSS_FIXTURE_TOKEN || process.env.NODE_OPTIONS)
      process.exit(1);
    writeFileSync('dist/index.html', '<title>Fixture</title>');
    writeFileSync('build-ran.txt', 'built');
    console.log('DO_NOT_FORWARD_BUILD_STDOUT');
  `);
  for (const filename of ['build.test.mjs', 'integration.test.mjs', 'server.test.mjs']) {
    await writeFile(join(project, 'test', filename), `
      import test from 'node:test'; import assert from 'node:assert/strict';
      import { readFileSync } from 'node:fs';
      test('fixture', () => assert.equal(readFileSync('build-ran.txt','utf8'),'built'));
    `);
  }
  await writeFile(join(auditor, 'src', 'cli.mjs'), `
    import { readFileSync } from 'node:fs';
    const [flag, path, formatFlag, format] = process.argv.slice(2);
    if (process.argv.length !== 6 || flag !== '--file' || formatFlag !== '--format' ||
        readFileSync(path,'utf8') !== '<title>Fixture</title>') process.exit(3);
    console.error('DO_NOT_FORWARD_NATIVE_STDERR');
    console.log(format === 'json' ? JSON.stringify({schemaVersion:1,mode:'file',httpStatus:null,summary:{total:0,pass:0,fail:0,not_applicable:0,unverified:0},findings:[],limitations:[]})
      : '# Voss Site Audit\\n\\n## Summary\\n\\n## Findings\\n\\n## Limitations\\n');
  `);
  await writeFile(join(catalog, 'scripts', 'validate.mjs'), `
    import { writeFileSync } from 'node:fs';
    if (process.argv.length !== 2 || process.env.VOSS_FIXTURE_TOKEN) process.exit(1);
    writeFileSync('validate-ran.txt','ok');
    console.log('DO_NOT_FORWARD_VALIDATION_STDOUT');
  `);
  return { base, project, auditor, catalog };
}

test('denied trust returns before coercing paths or executing', async () => {
  const trap = { toString() { throw new Error('untrusted path touched'); } };
  for (const result of [await checkProject({ project: trap, trust: 'true' }),
    await auditProject({ project: trap, auditor: trap }), await checkSkills({ catalog: trap, trust: false })]) {
    assert.equal(result.code, 2);
    assert.match(result.stderr, /explicit trust/);
    assert.equal(result.stdout, '');
  }
});

test('reviewed local workflows use fixed argv, local cwd, sanitized environment, and bounded reports', { timeout: 30_000 }, async (t) => {
  const f = await fixture(t);
  const prior = process.env.VOSS_FIXTURE_TOKEN;
  process.env.VOSS_FIXTURE_TOKEN = 'synthetic-not-inherited';
  t.after(() => { if (prior === undefined) delete process.env.VOSS_FIXTURE_TOKEN; else process.env.VOSS_FIXTURE_TOKEN = prior; });
  const built = await checkProject({ ...f, trust: true });
  assert.equal(built.code, 0, built.stderr);
  assert.doesNotMatch(built.stdout, /DO_NOT_FORWARD/);
  assert.equal(await readFile(join(f.project, 'build-ran.txt'), 'utf8'), 'built');
  const md = await auditProject({ ...f, trust: true });
  assert.equal(md.code, 0, md.stderr);
  assert.match(md.stdout, /^# Voss Site Audit/);
  assert.equal(md.stderr, '');
  const json = await auditProject({ ...f, trust: true, format: 'json' });
  assert.equal(json.code, 0);
  assert.equal(JSON.parse(json.stdout).mode, 'file');
  const skills = await checkSkills({ ...f, trust: true });
  assert.equal(skills.code, 0);
  assert.equal(await readFile(join(f.catalog, 'validate-ran.txt'), 'utf8'), 'ok');
  assert.doesNotMatch(skills.stdout, /DO_NOT_FORWARD/);
});

test('bad marker, UNC-like path, traversal and wrong audit format fail before executing', async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.project, 'package.json'), '{"name":"wrong"}');
  const responses = [
    await checkProject({ ...f, trust: true }),
    await checkProject({ project: '//server/share', trust: true }),
    await checkProject({ project: f.project + '/../other', trust: true }),
    await auditProject({ ...f, trust: true, format: 'html' }),
  ];
  for (const res of responses) {
    assert.equal(res.code, 2);
    assert.equal(res.stdout, '');
    assert.doesNotMatch(res.stderr, /server\/share|checkout with spaces/);
  }
  await assert.rejects(stat(join(f.project, 'build-ran.txt')), { code: 'ENOENT' });
});

test('failed build stops tests and suppresses child output', { timeout: 10_000 }, async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.project, 'scripts', 'build.mjs'), "console.error('PRIVATE_FIXTURE');process.exit(7);");
  await writeFile(join(f.project, 'test', 'build.test.mjs'), "import {writeFileSync} from 'node:fs';writeFileSync('test-ran.txt','ran');");
  const res = await checkProject({ ...f, trust: true });
  assert.equal(res.code, 1);
  assert.match(res.stderr, /Build failed/);
  await assert.rejects(stat(join(f.project, 'test-ran.txt')), { code: 'ENOENT' });
  assert.doesNotMatch(res.stderr, /PRIVATE_FIXTURE/);
  assert.equal(res.stdout, '');
  await assert.rejects(stat(join(f.project, 'build-ran.txt')), { code: 'ENOENT' });
});

test('deadline and combined output cap terminate child without printing its output', { timeout: 15_000 }, async (t) => {
  const f = await fixture(t);
  const validate = join(f.catalog, 'scripts', 'validate.mjs');
  await writeFile(validate, "setInterval(()=>{},1000);");
  const slow = await checkSkills({ ...f, trust: true }, { timeoutMs: 200 });
  assert.equal(slow.code, 1);
  assert.match(slow.stderr, /time limit/);
  await writeFile(validate, "process.stderr.write('X'.repeat(65536));");
  const large = await checkSkills({ ...f, trust: true }, { outputBytes: 128 });
  assert.equal(large.code, 1);
  assert.match(large.stderr, /output limit/);
  assert.equal(large.stdout, '');
});

test('missing, hardlinked and oversized input files are rejected', async (t) => {
  const f = await fixture(t);
  const input = join(f.project, 'dist', 'index.html');
  assert.equal((await auditProject({ ...f, trust: true })).code, 2);
  const external = join(f.base, 'external.html');
  await writeFile(external, '<title>Fixture</title>');
  await link(external, input);
  assert.equal((await auditProject({ ...f, trust: true })).code, 2);
  await rm(input);
  await writeFile(input, Buffer.alloc(1024 * 1024 + 1));
  assert.equal((await auditProject({ ...f, trust: true })).code, 2);
});

test('symlinked checkout ancestor is rejected when symlink creation is available', async (t) => {
  const f = await fixture(t);
  const linked = join(f.base, 'linked-catalog');
  try {
    await symlink(f.catalog, linked, 'dir');
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
    t.skip('Directory symlink creation is unavailable.');
    return;
  }
  assert.equal((await checkSkills({ catalog: linked, trust: true })).code, 2);
});

test('audit child output must have expected report envelope', async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.project, 'dist', 'index.html'), '<title>Fixture</title>');
  await writeFile(join(f.auditor, 'src', 'cli.mjs'), "console.log('PRIVATE_FIXTURE');");
  const result = await auditProject({ ...f, trust: true, format: 'json' });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /invalid report/);
  assert.equal(result.stdout, '');
});

test('symlinked executable leaf is rejected when symlink creation is available', async (t) => {
  const f = await fixture(t);
  const script = join(f.catalog, 'scripts', 'validate.mjs');
  await rm(script);
  const external = join(f.base, 'outside.mjs');
  await writeFile(external, "import {writeFileSync} from 'node:fs';writeFileSync('unsafe-ran.txt','ran');");
  try { await symlink(external, script, 'file'); }
  catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
    t.skip('File symlink creation is unavailable.');
    return;
  }
  assert.equal((await checkSkills({ ...f, trust: true })).code, 2);
  await assert.rejects(stat(join(f.catalog, 'unsafe-ran.txt')), { code: 'ENOENT' });
});

test('child test failures return code 1 and do not forward native test output', async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.project, 'test', 'build.test.mjs'), "throw new Error('NATIVE_PRIVATE_FIXTURE');");
  const result = await checkProject({ ...f, trust: true });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Tests failed/);
  assert.doesNotMatch(result.stderr, /NATIVE_PRIVATE_FIXTURE/);
  assert.equal(result.stdout, '');
});

test('Windows lexical guard rejects device, ADS, rooted and resolved UNC paths without filesystem access', () => {
  const windows = { platform: 'win32', cwd: 'C:\\safe\\projects' };
  assert.equal(resolveLocalCheckoutPath('good\\kit', windows), 'C:\\safe\\projects\\good\\kit');
  assert.equal(resolveLocalCheckoutPath('D:\\checkout\\kit', windows), 'D:\\checkout\\kit');
  for (const value of ['CON', 'NUL.txt', 'aux.bin', 'COM1.log', 'lpt³.txt', 'CONIN$', 'nested\\PRN',
    'folder.\\kit', 'folder \\kit', 'bad:stream', 'C:relative', '\\root-relative',
    '\\\\server\\share', '\\\\?\\C:\\kit', '\\\\.\\NUL', 'bad<>folder']) {
    assert.throws(() => resolveLocalCheckoutPath(value, windows), /Invalid/);
  }
  assert.throws(() => resolveLocalCheckoutPath('kit', { platform: 'win32', cwd: '\\\\server\\share' }), /Invalid/);
  assert.equal(resolveLocalCheckoutPath('D:\\local\\kit', { platform: 'win32', cwd: '\\\\server\\share' }), 'D:\\local\\kit');
});

test('JSON report envelope rejects inconsistent summary and invalid finding fields', async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.project, 'dist', 'index.html'), '<title>Fixture</title>');
  const report = {
    schemaVersion: 1, mode: 'file', httpStatus: null,
    summary: { total: 1, pass: 1, fail: 0, not_applicable: 0, unverified: 0 },
    findings: [{ id: 'title', category: 'seo', status: 'pass', severity: 'info',
      message: 'Title observed.', evidence: 'One title.', recommendation: '' }],
    limitations: ['Synthetic fixture.'],
  };
  const writeReport = (value) => writeFile(join(f.auditor, 'src', 'cli.mjs'),
    'console.log(' + JSON.stringify(JSON.stringify(value)) + ');');
  await writeReport(report);
  assert.equal((await auditProject({ ...f, trust: true, format: 'json' })).code, 0);
  for (const value of [
    { ...report, summary: {} },
    { ...report, summary: { ...report.summary, total: 2 } },
    { ...report, summary: { ...report.summary, pass: 0, fail: 1 } },
    { ...report, findings: [{ ...report.findings[0], status: 'unknown' }] },
    { ...report, findings: [{ ...report.findings[0], severity: 'invalid' }] },
    { ...report, findings: [{ ...report.findings[0], message: 42 }] },
    { ...report, limitations: [{ arbitrary: 'fixture' }] },
  ]) {
    await writeReport(value);
    const res = await auditProject({ ...f, trust: true, format: 'json' });
    assert.equal(res.code, 1);
    assert.equal(res.stdout, '');
  }
});
