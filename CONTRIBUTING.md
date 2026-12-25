# Contributing

Voss CLI is a local orchestration tool for reviewed source checkouts. Keep changes
focused on explicit operations, predictable outcomes and understandable trust
boundaries. The project is not a package manager, deployment service or code
sandbox.

## Development

Use an existing Node.js 22+ runtime and run from the repository root:

```sh
node src/cli.mjs --help
node src/cli.mjs --version
npm test
```

No package installation is required. Regression tests must use bounded synthetic
fixtures; tests that execute mock child scripts must not contact external
services or use production data.

- Maintain a fixed version-specific template file allowlist, verify path and
  object types, and never copy unknown directories or configuration wholesale.
- Reset new site configuration to fictional, non-indexable public defaults.
  Initialization must never execute template code.
- Require the explicit trust flag before any script execution.
- Retain fixed executable/argument construction and no shell interpolation.
- Preserve clear, documented exit status distinctions. Never represent a
  successful auditor process as a clean audit.
- Treat existing child checkout code as potentially powerful. Do not claim
  argument validation, no shell, output limits or trust flags provide a sandbox.
- Avoid leaking sensitive paths or source values in the CLI's own diagnostics.
  Child behavior is outside those guarantees.
- Record actual command results, platform and remaining limitations. Keep
  documentation aligned with tested behavior and companion version contracts.

Use focused commits and pull requests with context, scope, regression evidence,
known limitations, and source provenance. Read [our code of conduct](CODE_OF_CONDUCT.md)
and [security policy](SECURITY.md). Public examples must not include real
credentials, private repositories, proprietary source or customer records.
