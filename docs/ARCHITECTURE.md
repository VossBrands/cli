# Architecture

## ADR-001 — Explicit local orchestration

**Decision:** Provide small, focused commands built on Node.js 22+ standard APIs,
using reviewed local companion source checkouts instead of fetching or installing
dependencies during execution.

### Context

Each Voss companion project can be used independently. This CLI coordinates
specific local workflows while preserving the source, permissions, and
responsibility boundaries of the separate projects.

### Command boundaries

| Command | Input | Side effects |
| --- | --- | --- |
| `init` | Reviewed Launch Kit v0.1.0 layout and new destination | Copy only fixed supported source files, generate safe sample configuration; no execution |
| `check` | Reviewed project + explicit trust | Run build and Node tests as child processes in that project |
| `audit` | Generated project and reviewed Site Audit + explicit trust, optional output format and severity threshold | Invoke audit in local-file mode for dist/index.html |
| `skills` | Reviewed Agent Skills catalog + explicit trust | Invoke its local validator, not skill installation or activation |
| `--help`, `--version` | No project needed | Print help or version |

### Design

- Parse command and arguments before touching inputs or running scripts.
- Validate expected file/directory shapes and copy only the explicit template
  allowlist. Reject an existing destination rather than overwrite it. Exclude
  Git metadata, GitHub workflows, build output, credentials, and unrelated source. Copied upstream validation records are historical evidence about the source template, not about a new derivative. Require fresh validation after any customization. Verify the expected package name/version marker and bound files to 256 KiB individually and 1 MiB aggregate. This marker is compatibility metadata, not cryptographic verification. Reset product
  configuration independently instead of copying actual product metadata.
- Permit child script execution only with the explicit trust flag and fixed
  process executable/argument structure, without shell evaluation.
- Pass the local HTML file to Site Audit rather than accepting a remote target. Check only the bounded report envelope, not full schema semantics or content sanitization. Trusted child reports may still contain sensitive or malicious data. Review outputs before sharing, rendering or downstream processing.
- When explicitly requested, pass the fixed severity threshold and preserve
  a complete audit report if the gate returns exit 1. Verify the completed
  version-1 report structure and threshold outcome against that exit status.
  Do not run a second audit or swallow a child processing failure.
- Preserve distinction between successful orchestration, completed gate failure, operational failure,
  and invalid arguments, denied trust or rejected execution-workflow inputs. Invalid initializer paths/templates can produce operational failure (exit 1).
- Keep tests synthetic and local. CI runs Node's native test runner with
  read-only GitHub token permissions, official actions pinned to immutable
  commit SHAs, no package install or deployment step, and no persisted checkout
  credentials.

### Security implications

Input path validation and a fixed allowlist narrow what is copied, but do not
verify every allowed source file is trustworthy. A maliciously modified template
can still embed inappropriate or dangerous content in an expected filename.
Review all copied source before authorizing execution. Use an ordinary trusted
local filesystem; concurrent filesystem mutation or OS-mounted storage remains
outside the intended workflow.

Explicit trust is an acknowledgment of code execution, not OS isolation. A child
Node process runs with the same OS account rights as the caller and can access
the filesystem, spawn processes, use a shell itself, contact the network or
emit sensitive output. The wrapper's fixed arguments do not prevent such behavior.
Do not provide secrets in configuration or run a checkout merely because it has
an expected directory layout. A hardened deployment or multi-tenant service
would require separate process, identity, network and storage isolation.

### Non-goals

Automatic repository acquisition, package management, dependency resolution,
registry publication, deployment, real SaaS backend, authentication, billing,
customer data, secret management, analysis of untrusted repositories, live web
crawling, skill activation, and hosted multi-tenant execution. The CLI neither
verifies the origin of arbitrary local source nor claims that a successful
build, test, audit or structural skill validation establishes production readiness.

### Verification

Exercise the actual entry point and independent companion command boundaries
with synthetic fixtures. Record exact version/revision, OS and observed
results. Cover invalid/missing arguments, denied trust with no child execution,
unsafe copy paths, unexpected existing destination, safe reset of indexing,
failure propagation and allowed output formats. Review the real source
checkouts separately before optional local end-to-end integration. See
[security](../SECURITY.md) for operation and disclosure limits.
