# Voss CLI

A dependency-free, local command-line workflow for working with reviewed Voss
open-source projects. Initialize a static Launch Kit project, run its checks,
audit locally generated HTML, and validate an Agent Skills catalog from one
consistent entry point.

Voss CLI is a source-based development helper, not a hosted product, package
installer, deployment system, security scanner, or sandbox.

## Requirements

- An existing Node.js 22 or later runtime.
- A trusted local checkout of Voss CLI.
- For each operation, the corresponding reviewed companion checkout already on
  your filesystem.

No installation of package dependencies, registry account, API key, or remote
connection is required by this orchestrator. It does not clone, install,
deploy, publish, or invoke a shell. Trusted child programs can independently
access operating system resources; see [security](SECURITY.md).

## Commands

From the Voss CLI repository root:

```sh
node src/cli.mjs --help
node src/cli.mjs --version
npm test
```

Use fictional paths below as placeholders for your own reviewed local checkouts.
Quoting paths makes paths with spaces work. The CLI does not automatically fetch
the companion projects:

- [Launch Kit](https://github.com/VossBrands/launch-kit), template contract v0.1.0.
- [Site Audit](https://github.com/VossBrands/site-audit), local-file CLI.
- [Agent Skills](https://github.com/VossBrands/agent-skills), local catalog validator.

Review and pin the exact source revision yourself; a known repository name
does not prove local source is unchanged.

### 1. Initialize a static site

```sh
node src/cli.mjs init --template '/path/to/reviewed/launch-kit' --dest '/path/to/new-project'
```

The destination must be new, separate from the template, and have an existing parent directory. Initialization accepts only the fixed supported template layout with the expected package name and v0.1.0 version. It does not copy Git history, GitHub workflows, cached output, or arbitrary private files. Ordinary local, unlinked regular files are required; linked files and symlink ancestors are rejected. Inputs are bounded at 256 KiB per file and 1 MiB total. The version marker alone does not establish source integrity.
It resets `site.config.json` to a fictional public sample with discovery
disabled. The source site configuration is not copied or read for its content. No child code, Git initialization or package installation runs. If initialization fails, inspect and resolve any reported partial output before retrying.
Inspect the resulting files before executing anything. Initialization copies
allowed file contents; a modified local checkout may still contain harmful
code or secrets inside an allowed filename. The CLI cannot certify them.

Copied Launch Kit documentation and validation records describe the upstream template revision; they are not evidence about the newly generated or customized project. Update inherited project documentation, then record fresh results after reviewing and testing your derivative.

The generated project is a static scaffold, not a ready-to-operate SaaS.
Do not store credentials or private customer data in generated pages. Noindex
and robots directives are advisory, not access protection.

### 2. Run the generated project's build and tests

Only after reviewing the generated source locally:

```sh
node src/cli.mjs check --project '/path/to/new-project' --trust-local-code
```

This runs the Launch Kit build followed by Node's test runner for the three known Launch Kit test files in the designated project. It does not discover arbitrary new project tests. Failed build or tests are operational failures. A successful local test
run is evidence about the selected project/revision and runtime, not proof of
hosted availability, production security, search indexing, or commercial readiness.

### 3. Audit generated HTML

Build the project first. Then review the actual Site Audit checkout and run:

```sh
node src/cli.mjs audit --project '/path/to/new-project' --auditor '/path/to/reviewed/site-audit' --trust-local-code --format markdown
node src/cli.mjs audit --project '/path/to/new-project' --auditor '/path/to/reviewed/site-audit' --trust-local-code --format json
```

The orchestrator passes the local `dist/index.html` file to Site Audit's
file-mode CLI. It does not select URL mode or fetch a website. Markdown is
the default; JSON is useful for further processing. Audit success means that a
report was generated, not that all findings passed. The orchestrator verifies only a bounded, expected report envelope; it is not a full schema validator or report sanitizer. A trusted auditor can emit malicious or sensitive content inside a valid-looking report. Review it locally before sharing, rendering it in other applications, or feeding it into another agent. See Site Audit's report
schema and interpret unverified results separately from passes or failures.
Never use these static observations as a ranking, accessibility or security
certification. Child code runs with normal OS privileges, so the local-file
argument alone does not prevent a hostile modified auditor from making requests
or accessing other files.

#### Optional CI severity gate

Use a reviewed Site Audit revision that supports `--fail-on` (the integrated
behavior was verified against [Site Audit revision 968727d](https://github.com/VossBrands/site-audit/tree/968727d7de43f4acedaca801d820049f1fa2aba1)).
Choose an inclusive minimum severity: `info`, `low`, `medium`, or `high`.

```sh
node src/cli.mjs audit --project '/path/to/new-project' --auditor '/path/to/reviewed/site-audit' --trust-local-code --format json --fail-on medium
```

The flag is passed only to the selected local auditor. A completed report
returns exit 1 when at least one `fail` observation is at or above the
threshold; the same complete JSON or Markdown report is written to stdout.
Passed, not-applicable and unverified observations do not trigger this gate.
An inconsistent report/gate outcome, unsupported companion revision, or
other operational failure returns exit 1 with a diagnostic and no report.
The gate checks the bounded JSON report or the version-1 Markdown report
structure against the child's exit status. It does not verify the auditor's
source, the factual accuracy of findings, production readiness, or safety.
Without `--fail-on`, exit 0 still means successful report generation even
when findings fail. Review reports locally before saving or sharing them.

### 4. Validate a Skill catalog

Review the Agent Skills checkout before running:

```sh
node src/cli.mjs skills --catalog '/path/to/reviewed/agent-skills' --trust-local-code
```

This invokes the local catalog validator. It does not install, activate,
execute, or test downstream model invocation of skills.

### Windows PowerShell

The same commands work with quoted Windows paths (use the actual existing
paths to reviewed checkouts and a new destination for initialization):

```powershell
node src/cli.mjs init --template 'C:\work\launch-kit' --dest 'C:\work\new-site'
node src/cli.mjs check --project 'C:\work\new-site' --trust-local-code
node src/cli.mjs audit --project 'C:\work\new-site' --auditor 'C:\work\site-audit' --trust-local-code --format json
node src/cli.mjs skills --catalog 'C:\work\agent-skills' --trust-local-code
```

These are usage examples, not a claim that every platform or companion version
has completed compatibility testing.

## Explicit trust before execution

No external code is run by `init`. All other workflow commands that execute
local child code require `--trust-local-code`, explicitly supplied for that
invocation. Do not use this flag until you have reviewed the actual project,
including scripts and tests. The subprocess executes with your ordinary OS
privileges. It could access the network, other files, secrets or processes if
its code chooses to do so. The orchestrator is not a sandbox, does not guarantee
child output is free from private data, and cannot prevent side effects of
arbitrary local code. Do not run an untrusted checkout; use a separate OS
sandbox when stronger isolation is needed.

## Exit status

| Code | Meaning |
| --- | --- |
| 0 | Command completed (including help/version); any requested audit gate was not triggered. Findings may still fail below the threshold or be unverified. |
| 1 | Selected audit gate triggered (a complete report on stdout), or operational failure (diagnostic and no report), including unsuccessful init, failed child process, or invalid report output. |
| 2 | Invalid CLI arguments, missing execution trust flag, or rejected local checkout/input for an execution workflow. |

Inspect command output and report findings; do not use exit 0 as a production
readiness or compliance signal. A trusted child program controls its own
output, even when the orchestrator does not emit sensitive diagnostics.

## Development, provenance and safety

The project uses original source and documentation developed for Voss Labs with
AI-assisted development and independent review. The companion projects retain
their own licensing and independent release history. Voss CLI bundles no
third-party runtime packages or companion source. The package is marked
private to prevent accidental registry publication; run directly from source.

- [Architecture](docs/ARCHITECTURE.md)
- [Validation](docs/VALIDATION.md)
- [Security](SECURITY.md)
- [Contributing](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [MIT License](LICENSE)

The MIT license does not grant rights to unrelated code, trademarks or
third-party materials. No provider endorsement is implied.
