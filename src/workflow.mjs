import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { dirname, join, posix, win32 } from 'node:path';

const MARKERS = Object.freeze({
  launch: '@vossbrands/launch-kit',
  audit: '@vossbrands/site-audit',
  skills: '@vossbrands/agent-skills',
});
const LAUNCH_TESTS = ['test/build.test.mjs', 'test/integration.test.mjs', 'test/server.test.mjs'];
const LIMITS = Object.freeze({ timeoutMs: 90_000, outputBytes: 2 * 1024 * 1024 });
const MAX_PACKAGE_BYTES = 64 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;
const invalid = () => ({ code: 2, stdout: '', stderr: 'Invalid or unsafe local checkout. Verify the project type and required regular files.\n' });
const denied = () => ({ code: 2, stdout: '', stderr: 'Execution requires explicit trust in reviewed local source.\n' });
const failed = (step, reason) => ({
  code: 1, stdout: '',
  stderr: `${step} failed (${reason}). Review the trusted checkout locally.\n`,
});
const success = (message) => ({ code: 0, stdout: message + '\n', stderr: '' });

function assertLocalPathSyntax(raw, platform) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(raw) || /^[\\/]{2}/.test(raw)) throw new Error('Invalid path.');
  const windows = platform === 'win32';
  if (!windows && (raw.includes('\\') || raw.includes(':'))) throw new Error('Invalid path.');
  if (windows) {
    // Match the init path guard: no UNC/device namespace, ADS, drive-relative
    // or current-drive rooted paths, or reserved Win32 filename components.
    const rest = raw.replace(/^[a-z]:[\\/]/i, '');
    if (rest.includes(':') || /^[\\/]/.test(rest)) throw new Error('Invalid path.');
    for (const segment of rest.split(/[\\/]/)) {
      if (!segment || segment === '.' || segment === '..') continue;
      if (/[<>:"|?*]/.test(segment) || /[ .]$/.test(segment) ||
          /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$|clock\$)(?:\.|$)/i.test(segment)) throw new Error('Invalid path.');
    }
  }
  if (raw.split(windows ? /[\\/]/ : '/').includes('..')) throw new Error('Invalid path.');
}

/** Pure path validation helper; an explicit platform/cwd permits Windows
 * lexical regression tests on POSIX without touching the filesystem. */
export function resolveLocalCheckoutPath(raw, { platform = process.platform, cwd = process.cwd() } = {}) {
  assertLocalPathSyntax(raw, platform);
  const pathApi = platform === 'win32' ? win32 : posix;
  const path = pathApi.resolve(cwd, raw);
  // Relative input can resolve to a UNC or device path through the cwd.
  assertLocalPathSyntax(path, platform);
  if (path === pathApi.parse(path).root) throw new Error('Invalid checkout root.');
  return path;
}

async function directoryChain(path) {
  let cursor = path;
  while (true) {
    const info = await lstat(cursor);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe directory.');
    const parent = dirname(cursor);
    if (parent === cursor) return;
    cursor = parent;
  }
}

async function regular(path, max = MAX_FILE_BYTES) {
  await directoryChain(dirname(path));
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > max) throw new Error('Unsafe file.');
  return info;
}

function sameFile(a, b) {
  return a.isFile() && b.isFile() && a.dev === b.dev && a.ino === b.ino &&
    a.size === b.size && a.nlink === 1 && b.nlink === 1 &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

async function packageName(root) {
  const path = join(root, 'package.json');
  const initial = await regular(path, MAX_PACKAGE_BYTES);
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = await file.stat();
    if (!sameFile(initial, opened)) throw new Error('Unsafe metadata.');
    const bytes = Buffer.alloc(opened.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== opened.size || !sameFile(opened, await file.stat()) ||
        !sameFile(opened, await regular(path, MAX_PACKAGE_BYTES))) throw new Error('Unsafe metadata.');
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset)));
    return parsed?.name;
  } finally {
    await file.close();
  }
}

async function checkout(raw, marker, files) {
  const root = resolveLocalCheckoutPath(raw);
  await directoryChain(root);
  if (await packageName(root) !== marker) throw new Error('Unexpected package.');
  for (const filename of files) await regular(join(root, filename));
  return root;
}

/** Child processes are not sandboxed. This only avoids inheriting unrelated
 * environment variables. Reviewed code can still access the account, OS and
 * network; callers must explicitly trust it.
 */
function childEnv() {
  const env = Object.create(null);
  const allowed = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ']);
  for (const [name, value] of Object.entries(process.env)) {
    if (allowed.has(process.platform === 'win32' ? name.toUpperCase() : name) && typeof value === 'string') env[name] = value;
  }
  return env;
}

function boundedLimits(options) {
  const timeoutMs = options?.timeoutMs;
  const outputBytes = options?.outputBytes;
  return {
    timeoutMs: Number.isInteger(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, LIMITS.timeoutMs) : LIMITS.timeoutMs,
    outputBytes: Number.isInteger(outputBytes) && outputBytes > 0 ? Math.min(outputBytes, LIMITS.outputBytes) : LIMITS.outputBytes,
  };
}

function runNode(cwd, args, options, allowGateFailure = false) {
  const limits = boundedLimits(options);
  return new Promise((resolveRun) => {
    let child;
    let timer;
    let done = false;
    let stopping = null;
    let cleanupTimer;
    let size = 0;
    const stdout = [];
    function finish(reason, output = '', code = null) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(cleanupTimer);
      resolveRun({ reason, output, code });
    }
    function stop(reason) {
      if (done || stopping) return;
      stopping = reason;
      clearTimeout(timer);
      // POSIX process groups allow terminating ordinary descendants. On
      // Windows the direct child is terminated; escaped descendants cannot be
      // guaranteed stopped without a sandbox/job object.
      if (child?.pid) {
        if (process.platform !== 'win32') {
          try { process.kill(-child.pid, 'SIGKILL'); } catch { /* child already exited */ }
        }
        try { child.kill('SIGKILL'); } catch { /* child already exited */ }
      }
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      if (!child?.pid) return finish(reason);
      // Give the direct child a bounded interval to close, including on Windows.
      // A descendant holding inherited descriptors cannot block the caller.
      cleanupTimer = setTimeout(() => {
        child.unref();
        finish(reason);
      }, 2_000);
    }
    function add(chunk, capture) {
      if (done || stopping) return;
      size += chunk.length;
      if (size > limits.outputBytes) return stop('output limit exceeded');
      if (capture) stdout.push(chunk);
    }
    try {
      child = spawn(process.execPath, args, {
        cwd, shell: false, detached: process.platform !== 'win32', windowsHide: true,
        env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.on('data', (chunk) => add(chunk, true));
      child.stderr.on('data', (chunk) => add(chunk, false));
      child.stdout.on('error', () => stop('child output unavailable'));
      child.stderr.on('error', () => stop('child output unavailable'));
      child.once('error', () => stop('could not start child'));
      child.once('close', (code, signal) => {
        if (done) return;
        if (stopping) return finish(stopping);
        if (signal || (code !== 0 && !(allowGateFailure && code === 1))) return finish('child exited unsuccessfully');
        try {
          const output = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(stdout));
          finish(null, output, code);
        } catch {
          finish('invalid child output');
        }
      });
      timer = setTimeout(() => stop('time limit exceeded'), limits.timeoutMs);
    } catch {
      stop('could not start child');
    }
  });
}

/** Workflow functions require trust before any filesystem or execution work.
 * The optional second argument only lowers resource limits for local tests.
 */
export async function checkProject({ project, trust } = {}, options = {}) {
  if (trust !== true) return denied();
  let root;
  try {
    root = await checkout(project, MARKERS.launch, ['scripts/build.mjs', ...LAUNCH_TESTS]);
  } catch { return invalid(); }
  const build = await runNode(root, ['scripts/build.mjs'], options);
  if (build.reason) return failed('Build', build.reason);
  try {
    await regular(join(root, 'dist', 'index.html'));
    for (const filename of LAUNCH_TESTS) await regular(join(root, filename));
  } catch { return failed('Build', 'required safe output unavailable'); }
  const tests = await runNode(root, ['--test', ...LAUNCH_TESTS], options);
  if (tests.reason) return failed('Tests', tests.reason);
  return success('Build and three known Launch Kit test files completed successfully.');
}

function validReport(output, format) {
  // The auditor is reviewed user-trusted local code, not a report sanitizer.
  // Verify only the expected bounded envelope and avoid active control codes.
  if (!output || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(output)) return false;
  if (format === 'markdown') return output.startsWith('# Voss Site Audit\n') &&
    output.includes('\n## Summary\n') && output.includes('\n## Findings\n') && output.includes('\n## Limitations\n');
  try {
    const parsed = JSON.parse(output);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        parsed.schemaVersion !== 1 || parsed.mode !== 'file' || parsed.httpStatus !== null ||
        !Array.isArray(parsed.findings) || parsed.findings.length > 256 ||
        !Array.isArray(parsed.limitations) || parsed.limitations.some((value) => typeof value !== 'string')) return false;
    const statuses = ['pass', 'fail', 'not_applicable', 'unverified'];
    const severities = ['high', 'medium', 'low', 'info'];
    const summaryKeys = ['total', ...statuses];
    const summary = parsed.summary;
    if (!summary || typeof summary !== 'object' || Array.isArray(summary) ||
        Object.keys(summary).length !== summaryKeys.length ||
        summaryKeys.some((key) => !Object.hasOwn(summary, key) || !Number.isSafeInteger(summary[key]) || summary[key] < 0) ||
        summary.total !== parsed.findings.length) return false;
    const counts = { pass: 0, fail: 0, not_applicable: 0, unverified: 0 };
    for (const finding of parsed.findings) {
      if (!finding || typeof finding !== 'object' || Array.isArray(finding) ||
          !['id', 'category'].every((key) => typeof finding[key] === 'string' && /^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(finding[key])) ||
          !statuses.includes(finding.status) || !severities.includes(finding.severity) ||
          !['message', 'evidence', 'recommendation'].every((key) => typeof finding[key] === 'string')) return false;
      counts[finding.status]++;
    }
    return statuses.every((status) => summary[status] === counts[status]);
  } catch { return false; }
}

const GATE_SEVERITIES = ['high', 'medium', 'low', 'info'];

// The opted-in gate must agree with the report: a child exit 1 with only an
// envelope-shaped fragment is not a completed audit. Markdown v1 emitted by
// the reviewed Site Audit renderer has deterministic structural lines. Keep
// the default ungated envelope acceptance unchanged for older companions.
function canonicalMarkdownIdentifier(value) {
  if (typeof value !== 'string') return false;
  const plain = value.replace(/\\_/g, '_');
  // Normalize only the renderer's canonical underscore escape. Other
  // Markdown escapes, raw underscores, and whitespace are not identifiers.
  return /^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(plain) && value === plain.replace(/_/g, '\\_');
}

function markdownGateFindings(output) {
  const lines = output.split('\n');
  if (lines.pop() !== '') return null;
  let i = 0;
  const exact = value => lines[i++] === value;
  const field = label => {
    const line = lines[i++];
    return typeof line === 'string' && line.startsWith(label) ? line.slice(label.length) : null;
  };
  for (const line of ['# Voss Site Audit', '', 'Static evidence report · schema version 1', '',
    '- Mode: file', '- Observed HTTP status: not available', '', '## Summary', '']) if (!exact(line)) return null;
  const counts = {};
  for (const [key, label] of [['total','Total findings'], ['pass','Passed observations'],
    ['fail','Failed observations'], ['not_applicable','Not applicable'], ['unverified','Unverified']]) {
    const value = field('- ' + label + ': ');
    if (value === null || !/^(?:0|[1-9][0-9]{0,2})$/.test(value) || Number(value) > 256) return null;
    counts[key] = Number(value);
  }
  if (!exact('') || !exact('## Findings') || !exact('')) return null;
  const findings = [];
  const actual = { pass: 0, fail: 0, not_applicable: 0, unverified: 0 };
  if (counts.total === 0 && (!exact('No finding records were produced. This does not establish that the page is free of issues.') || !exact(''))) return null;
  for (let n = 0; n < counts.total; n++) {
    if (!canonicalMarkdownIdentifier(field('### ')) || !exact('') ||
        !canonicalMarkdownIdentifier(field('- Category: '))) return null;
    const status = field('- Status: '), severity = field('- Severity: ');
    if (!Object.hasOwn(actual, status) || !GATE_SEVERITIES.includes(severity)) return null;
    for (const label of ['- Observation: ', '- Evidence: ', '- Recommendation: ']) if (!field(label)?.trim()) return null;
    if (!exact('')) return null;
    actual[status]++;
    findings.push({ status, severity });
  }
  if (Object.keys(actual).some(key => actual[key] !== counts[key])) return null;
  if (!exact('## Limitations') || !exact('') || i >= lines.length || lines.slice(i).some(line => !/^-[ ]\S/.test(line))) return null;
  return findings;
}

function reportMatchesGate(output, format, failOn, code) {
  const findings = format === 'json' ? JSON.parse(output).findings : markdownGateFindings(output);
  if (findings === null) return false;
  const threshold = GATE_SEVERITIES.indexOf(failOn);
  const matched = findings.some(finding => finding.status === 'fail' && GATE_SEVERITIES.indexOf(finding.severity) <= threshold);
  return code === (matched ? 1 : 0);
}

export async function auditProject({ project, auditor, trust, format = 'markdown', failOn } = {}, options = {}) {
  if (trust !== true) return denied();
  if (!['markdown', 'json'].includes(format) || (failOn !== undefined && !GATE_SEVERITIES.includes(failOn))) return invalid();
  let root, auditRoot;
  try {
    root = await checkout(project, MARKERS.launch, ['dist/index.html']);
    auditRoot = await checkout(auditor, MARKERS.audit, ['src/cli.mjs']);
  } catch { return invalid(); }
  const gate = failOn !== undefined;
  const args = ['src/cli.mjs', '--file', join(root, 'dist', 'index.html'), '--format', format];
  if (gate) args.push('--fail-on', failOn);
  const result = await runNode(auditRoot, args, options, gate);
  if (result.reason) return failed('Audit', result.reason);
  if (!validReport(result.output, format)) return failed('Audit', 'invalid report envelope');
  if (gate && !reportMatchesGate(result.output, format, failOn, result.code))
    return failed('Audit', 'report does not match severity gate outcome');
  if (gate && result.code === 1)
    return { code: 1, stdout: result.output, stderr: '', gateFailed: true };
  return { code: 0, stdout: result.output, stderr: '' };
}

export async function checkSkills({ catalog, trust } = {}, options = {}) {
  if (trust !== true) return denied();
  let root;
  try {
    root = await checkout(catalog, MARKERS.skills, ['scripts/validate.mjs']);
  } catch { return invalid(); }
  const result = await runNode(root, ['scripts/validate.mjs'], options);
  if (result.reason) return failed('Skills validation', result.reason);
  return success('Agent Skills catalog validation completed successfully.');
}
