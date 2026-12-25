# Security

## Trust boundary

Voss CLI works with source checkouts and files already on the user's computer.
It does not clone, download, install, deploy or publish anything. It does not
provide access control, virtual execution, restricted operating system
permissions, or a safe way to execute untrusted code.

The `init` command copies the explicitly supported Launch Kit v0.1.0 layout to
a new directory and resets site configuration to a non-indexable public sample.
It does not read source site configuration contents or execute any template scripts. GitHub workflows are not copied. The required package name/version marker is not cryptographic integrity verification. This is a file allowlist, not a
malware detector: a modified allowed file can contain arbitrary code or
sensitive material. Review the actual checkout and file contents, not just the
branch or repository name. Do not initialize from an untrusted or concurrent-
writer-controlled directory. Inspect the generated project before any execution,
and keep secrets and proprietary content out of the source.

The execution commands (`check`, `audit`, `skills`) require an explicit
`--trust-local-code` flag because they execute local Node.js code from companion
checkouts. These child processes run with the caller's OS privileges. They may
read, write, delete, access other files, launch processes or use the network
independently of this CLI. No shell is used by the orchestrator, but arbitrary
trusted child code can launch a shell or other software. The trust flag is an
acknowledgment, not a security sandbox. Never use it with an untrusted checkout,
modified dependency, unknown script, or shared writable directory. Use a
separate restricted operating system environment when real isolation is needed.

Generated Launch Kit sites are static public-facing projects. Search directives
such as robots.txt and noindex are advisory only and do not authorize access.
Do not expose private data in site configuration or the generated public
directory. Site Audit operates on local HTML for this integration; its process
may have access to other resources under OS permissions. The wrapper validates a bounded expected report envelope, not full report schema or content sanitization. A valid-looking report may still contain sensitive values, misleading or active content. Review it before sharing, rendering in other applications or feeding it into an agent, and do not treat audit completion as security certification.
The Agent Skills validator does not install or activate skills.

## Sensitive data

Use synthetic inputs in examples, tests, and public issue reports. Keep
credentials, tokens, config secrets, private domains, production records, and
personal filesystem paths out of version control and generated artifacts.
Ignore rules reduce accidental commits but cannot remove a published credential
from history. Child programs control their own outputs and side effects; this
wrapper does not comprehensively redact them.

## Reporting vulnerabilities

Use an authorized private maintainer route. If enabled, use GitHub private
vulnerability reporting; verify availability first. Provide a minimal synthetic
reproduction and affected revision without including real secrets or exploiting
unrelated systems. Do not post credentials, private data or exploitation details
in public issues.

This source is provided under the MIT license without warranty. Review each
companion revision and operating environment independently before relying on it.
