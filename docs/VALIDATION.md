# Validation

Voss CLI orchestrates reviewed local source projects. It is not a sandbox,
production deployment system, security certification tool, or guarantee
of search visibility or commercial readiness.

## Automated local checks

Run from the Voss CLI repository with an existing supported Node runtime:

```sh
npm test
node src/cli.mjs --help
node src/cli.mjs --version
```

Observed on Linux, Node.js v24.24.0, npm 11.21.3:

| Check | Result |
| --- | --- |
| `node --test test/integration.test.mjs` | 4 passed, 0 failed, 0 skipped |
| `npm test` | 33 passed, 0 failed, 0 skipped |

The integration suite executes the real CLI entry point in isolated temporary
directories using synthetic companion source files. It verifies:

- Initialization copies exactly 18 expected files and replaces the source site
  configuration with discovery-disabled fictional defaults. Extra Git files,
  GitHub workflows, generated output, environment files and synthetic private
  sentinels are excluded. An existing destination and its contents remain
  unchanged.
- No local child code runs before explicit trust for check, audit or skills.
- Trusted check runs the fixed build and tests, in sequence; arbitrary package
  script commands are not executed. Project paths containing spaces and an
  ampersand are passed as data, without shell interpolation.
- Audit passes the exact local built HTML path to the controlled auditor and
  preserves its validated JSON or Markdown report. It does not select URL mode.
- Skills runs the controlled local validator.
- Duplicate, unexpected and unsupported arguments return usage failure; failed
  builds return operational failure and do not advance to tests.

Other suites exercise strict parsing, package/layout markers, byte limits,
invalid UTF-8, filesystem paths and links, child environment, deadline, output
limits and report envelope validation. The temporary fixtures contain no real
credentials or customer information.

## Actual companion interoperability

In addition to synthetic tests, the candidate was exercised against clean local
clones of these exact public source revisions:

| Companion | Validated commit |
| --- | --- |
| [Launch Kit](https://github.com/VossBrands/launch-kit) | `f96fd4f6ed92ba12f143647c888bab60c38a027a` |
| [Site Audit](https://github.com/VossBrands/site-audit) | `1e60d42fbf1df60cb28f97dbfd90e09ce6cdd5ff` |
| [Agent Skills](https://github.com/VossBrands/agent-skills) | `3975f02da130c6fab81e3539cb0d4e1bc63c6cc4` |

With local clones already present, run the following commands, substituting
reviewed local paths and a disposable destination that does not yet exist:

```sh
node src/cli.mjs init --template '/path/to/launch-kit' --dest '/path/to/new-project'
node src/cli.mjs check --project '/path/to/new-project' --trust-local-code
node src/cli.mjs audit --project '/path/to/new-project' --auditor '/path/to/site-audit' --format json --trust-local-code
node src/cli.mjs audit --project '/path/to/new-project' --auditor '/path/to/site-audit' --format markdown --trust-local-code
node src/cli.mjs skills --catalog '/path/to/agent-skills' --trust-local-code
```

Observed results:

| Operation | Result |
| --- | --- |
| init | Exit 0; exactly 18 files copied to a fresh disposable destination |
| check | Exit 0; build and all three known Launch Kit test files completed |
| audit JSON | Exit 0; schema version 1, local file mode, no HTTP status |
| audit Markdown | Exit 0; report generated, 10,349 bytes |
| skills | Exit 0; real Agent Skills catalog validator completed |

The static JSON report returned 25 findings: 8 pass, 0 fail, 4 not applicable,
13 unverified; seven limitations were reported. These numbers reflect only the
specific starter HTML inspected, not any other site. An unverified check is not
a passing check.

The public companion clones remained clean (no tracked or untracked changes
reported by Git) before and after the smoke run. The generated project and
reports were removed with the disposable test directory. No package installation,
external HTTP requests, new credentials, publishing, or deployment took place
during the smoke; the companion Launch Kit tests used loopback HTTP only.

## Limits

The checks do not establish safety of arbitrary modified companion code.
Explicit trust allows local code to run under the caller's OS permissions;
review the exact revision and its output. Init excludes unlisted filenames,
but does not sanitize all content of each copied allowed file. Local code may
read other files, use the network, or produce sensitive output. Noindex and
robots controls are not access controls.

The initial Linux run did not verify macOS execution, future companion versions,
a hosted production site, actual search indexing or AI citation, registry
publication, or accessibility/security conformance. CI results and any
additional platform verification should be evaluated separately for the exact
candidate revision.

## Additional native Windows verification

Node v26.13.1: 28 of 33 tests passed, with five explicit skips because this host denied creation of symbolic-link fixtures. Linux exercised all 33 tests, including link guards. The complete native Windows workflow also succeeded against the same three public companion commit IDs: initialization in a new path containing spaces and an ampersand, build and tests, local JSON and Markdown audit (25 observations, 8 pass, 0 fail, 4 not applicable, 13 unverified), and catalog validation. Companion checkouts remained unchanged. No external network calls, package installs, or production deployment took place; the generated project tests used loopback HTTP.
