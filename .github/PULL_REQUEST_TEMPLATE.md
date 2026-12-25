## Context

What behavior does this change improve?

## Scope

-

## Verification

- Exact commands run:
- Observed test results:
- Negative paths covered:
- Remaining limitations:

## Checklist

- [ ] Initialization copies only explicitly approved template files, resets public sample configuration, and executes no template code.
- [ ] Child execution requires explicit trust; the CLI uses fixed executable arguments without a shell.
- [ ] Tests use synthetic local inputs; no real external services, secrets, or production resources.
- [ ] Paths, output, diagnostics, and failure handling are reviewed for privacy and filesystem safety.
- [ ] Documentation distinguishes orchestration from sandboxing, deployment and production readiness.
