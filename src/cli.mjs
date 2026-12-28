#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const VERSION = '0.1.0';
export const HELP = `Voss CLI ${VERSION}

Usage:
  node src/cli.mjs init --template <directory> --dest <new-directory>
  node src/cli.mjs check --project <directory> --trust-local-code
  node src/cli.mjs audit --project <directory> --auditor <directory> [--format markdown|json] [--fail-on info|low|medium|high] --trust-local-code
  node src/cli.mjs skills --catalog <directory> --trust-local-code
  node src/cli.mjs --help
  node src/cli.mjs --version

Commands:
  init    Copy a reviewed local launch template into a new directory.
  check   Build and test a reviewed local project.
  audit   Run a reviewed local auditor against generated project HTML.
  skills  Validate a reviewed local skills catalog.

Trust and safety:
  init does not run template code. The other commands require explicit
  --trust-local-code on every invocation. Local code runs with your current
  account permissions; it may read data, modify files or use the network.
  Review the selected code first. This CLI is not an execution sandbox.
  No package installation, shell commands, or remote repository operations
  are initiated by the CLI itself. Do not put secrets in command arguments
  or publish subprocess output without reviewing it.

Exit codes: 0 = operation completed successfully (an audit may have failed
observations); 1 = selected audit gate triggered (complete report) or operation
failed (no report); 2 = invalid arguments, missing trust,
or invalid/unsafe workflow checkout.
`;

const MAX_VALUE_LENGTH = 4096;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const COMMANDS = new Map([
  ['init', { required: ['--template', '--dest'], optional: [], trust: false }],
  ['check', { required: ['--project'], optional: [], trust: true }],
  ['audit', { required: ['--project', '--auditor'], optional: ['--format', '--fail-on'], trust: true }],
  ['skills', { required: ['--catalog'], optional: [], trust: true }],
]);

class UsageError extends Error {}
const invalid = message => { throw new UsageError(message); };

function validValue(value) {
  return typeof value === 'string' && !!value.trim() &&
    value.length <= MAX_VALUE_LENGTH && !value.startsWith('-') &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
}

/** Parse only. Never open a path or load an operation module. */
export function parseArgs(argv = []) {
  if (!Array.isArray(argv) || argv.length > 10 || argv.some(value => typeof value !== 'string')) {
    invalid('Invalid argument list.');
  }
  if (argv.length === 1 && argv[0] === '--help') return { command: 'help' };
  if (argv.length === 1 && argv[0] === '--version') return { command: 'version' };
  const command = argv[0];
  const spec = COMMANDS.get(command);
  if (!spec) invalid('Unknown or missing command.');
  const values = new Map();
  const allowed = new Set([...spec.required, ...spec.optional, ...(spec.trust ? ['--trust-local-code'] : [])]);
  for (let i = 1; i < argv.length; i++) {
    const flag = argv[i];
    if (!allowed.has(flag)) invalid('Unknown or misplaced option.');
    if (values.has(flag)) invalid('Each option may be supplied only once.');
    if (flag === '--trust-local-code') {
      values.set(flag, true);
      continue;
    }
    const value = argv[++i];
    if (!validValue(value)) invalid('Missing or invalid option value.');
    values.set(flag, value);
  }
  if (spec.required.some(flag => !values.has(flag))) invalid('A required option is missing.');
  if (values.has('--format') && !['markdown', 'json'].includes(values.get('--format'))) invalid('Unsupported audit format.');
  if (values.has('--fail-on') && !['info', 'low', 'medium', 'high'].includes(values.get('--fail-on'))) invalid('Unsupported audit severity threshold.');
  if (spec.trust && !values.has('--trust-local-code')) invalid('Explicit --trust-local-code is required. Review the code before running it.');
  switch (command) {
    case 'init': return { command, template: values.get('--template'), dest: values.get('--dest') };
    case 'check': return { command, project: values.get('--project'), trust: true };
    case 'audit': return { command, project: values.get('--project'), auditor: values.get('--auditor'), format: values.get('--format') ?? 'markdown', trust: true, ...(values.has('--fail-on') ? { failOn: values.get('--fail-on') } : {}) };
    case 'skills': return { command, catalog: values.get('--catalog'), trust: true };
    default: invalid('Unknown or missing command.');
  }
}

function boundedOutput(value) {
  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= MAX_OUTPUT_BYTES &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value);
}

function deliver(result, io) {
  if (!result || typeof result !== 'object' || !Number.isInteger(result.code) ||
    !boundedOutput(result.stdout) || !boundedOutput(result.stderr)) {
    io.stderr.write('Voss CLI: operation returned unsupported or oversized output.\n');
    return 1;
  }
  // Output belongs to explicitly trusted local tools, not the CLI's own
  // diagnostics. Preserve the report verbatim, including machine-readable JSON.
  if (result.stdout) io.stdout.write(result.stdout);
  if (result.stderr) io.stderr.write(result.stderr);
  if (result.code === 1 && result.gateFailed === true && result.stdout) return 1;
  if (result.code !== 0) {
    io.stderr.write('Voss CLI: local operation failed.\n');
    return result.code === 2 ? 2 : 1;
  }
  return 0;
}

export async function main(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  let options;
  try { options = parseArgs(argv); } catch (error) {
    const message = error instanceof UsageError ? error.message : 'Invalid arguments.';
    io.stderr.write(`Voss CLI: ${message} Use --help.\n`);
    return 2;
  }
  if (options.command === 'help') { io.stdout.write(HELP); return 0; }
  if (options.command === 'version') { io.stdout.write(`${VERSION}\n`); return 0; }
  try {
    // All module and function selections are constants, reached only after
    // validation. Invalid arguments never load workflow modules.
    if (options.command === 'init') {
      const { initProject } = await import('./init.mjs');
      await initProject({ template: options.template, dest: options.dest });
      io.stdout.write('Voss CLI: initialized project. Review files before running local code.\n');
      return 0;
    }
    const { checkProject, auditProject, checkSkills } = await import('./workflow.mjs');
    if (options.command === 'check') return deliver(await checkProject({ project: options.project, trust: options.trust }), io);
    if (options.command === 'audit') return deliver(await auditProject({ project: options.project, auditor: options.auditor, format: options.format, trust: options.trust, failOn: options.failOn }), io);
    return deliver(await checkSkills({ catalog: options.catalog, trust: options.trust }), io);
  } catch {
    // Native and child errors can contain arguments, paths or secret material.
    const message = options.command === 'init'
      ? 'Initialization failed. Verify reviewed template and new destination; inspect the destination if partial output remains.'
      : 'Operation could not complete safely. Review the selected local directories and their requirements.';
    io.stderr.write(`Voss CLI: ${message}\n`);
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await main();
}
