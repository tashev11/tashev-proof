# Proof Contract Reference

The contract lives at .proof/contract.json.

## Root fields

- schemaVersion: currently 1
- project: display name
- task: the human task being proven
- policy: reserved verification policy configuration
- criteria: ordered evidence criteria

## Common criterion fields

- id: unique stable identifier
- title: human-readable statement that should become true
- type: command, file_exists, file_contains, http, playwright or manual
- required: defaults to true
- files: optional glob patterns used by proof run --since
- tags: optional metadata

## command

Runs a project command. Exit code 0 is PROVEN; non-zero or timeout is FAILED.

## playwright

Run one local spec in a named Playwright project. Install `@playwright/test` and its browsers in the project as usual. Proof invokes that CLI directly. For example, to require screenshot and trace evidence for every selected test:

~~~json
{
  "id": "checkout-browser",
  "title": "A customer can complete checkout",
  "type": "playwright",
  "project": "chromium",
  "spec": "tests/checkout.spec.ts",
  "artifacts": ["screenshot", "trace"],
  "timeoutMs": 120000
}
~~~

`spec` is a file path relative to the project root. Set Playwright's `use.screenshot`, `use.trace` or `use.video` to `"on"` to retain these artifacts for successful tests. Proof lists the selected tests' reported file attachments inside the fresh run output directory and links them from the Markdown report. Supported kinds are `screenshot`, `trace` and `video`. Omit `artifacts` to collect whatever is available without requiring any kind.

A required criterion is FAILED for a nonzero exit, timeout or failed assertion, including an expected failure or a failed attempt followed by a successful retry. Skipped tests, missing requested artifacts or an empty successful selection leave it PARTIAL. A successful run with all selected tests passing and all requested evidence present is PROVEN. The default timeout is 60 seconds. Treat retained browser files as potentially sensitive when sharing reports.

## file_exists

PROVEN when path exists relative to project root.

## file_contains

PROVEN when a file contains the requested string or regular expression.

## http

Checks response status and optionally body contains / regex.

Headers may reference environment variables with {{env.NAME}}.

## manual

PARTIAL until an attestation exists.

Use:

~~~bash
proof attest criterion-id --note "What was checked" --by "Reviewer"
~~~

The attestation is local runtime evidence and can be revoked.
