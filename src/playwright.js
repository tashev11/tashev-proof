import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { proofPaths } from './paths.js';
import { ensureDir, exec, readJson } from './utils.js';

export const artifactKinds = ['screenshot', 'video', 'trace'];

function* specs(suites) {
  for (const suite of suites) {
    yield* suite.specs || [];
    yield* specs(suite.suites || []);
  }
}

function attachmentKind(attachment) {
  if (attachment.name === 'screenshot' && attachment.contentType?.startsWith('image/')) return 'screenshot';
  if (attachment.name === 'video' && attachment.contentType?.startsWith('video/')) return 'video';
  if (attachment.name === 'trace' && attachment.contentType === 'application/zip') return 'trace';
}

function evidenceFile(root, output, attachment) {
  const kind = attachmentKind(attachment);
  if (!kind || !attachment.path || !existsSync(attachment.path)) return;
  const file = realpathSync(attachment.path);
  const inside = relative(output, file);
  if (!inside || inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) return;
  if (statSync(file).isFile()) return { kind, path: relative(root, file).split(sep).join('/') };
}

export function runPlaywright(root, criterion, evidenceDir = proofPaths(root).evidence) {
  const require = createRequire(resolve(root, 'package.json'));
  let cli;
  try {
    cli = require.resolve('@playwright/test/cli');
  } catch {
    throw new Error('Playwright criterion requires @playwright/test installed in the project.');
  }

  ensureDir(evidenceDir);
  const dir = mkdtempSync(join(evidenceDir, 'playwright-'));
  const output = join(realpathSync(dir), 'results');
  const reportPath = join(dir, 'report.json');
  // Playwright treats positional file filters as regular expressions.
  const spec = resolve(root, criterion.spec);
  const filter = '^' + spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
  const run = exec(process.execPath, [cli, 'test', '--project=' + criterion.project,
    '--output=' + output, '--reporter=json', filter], {
    cwd: root, timeout: criterion.timeoutMs || 60000,
    env: { PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath }
  });

  const report = readJson(reportPath, null);
  // The raw reporter includes arbitrary test output, configuration and inline attachments.
  // Keep only redacted details and the selected artifact paths in Proof's report.
  rmSync(reportPath, { force: true });
  const artifacts = [];
  const detail = [];
  let failed = !run.ok;
  let incomplete = false;
  let selected = 0;
  if (run.error || !run.ok) detail.push(run.error || 'Playwright exited with ' + (run.signal || run.status));
  if (!report || !Array.isArray(report.suites) || !report.config?.rootDir) {
    detail.push('Playwright JSON report missing or invalid.');
    incomplete = true;
  } else {
    for (const error of report.errors || []) {
      failed = true;
      detail.push(error.message || String(error));
    }
    for (const entry of specs(report.suites)) {
      if (resolve(report.config.rootDir, entry.file) !== spec) continue;
      for (const test of entry.tests.filter((t) => t.projectName === criterion.project)) {
        selected++;
        const present = new Set();
        const attempts = test.results || [];
        for (const attempt of attempts) {
          // Keep failing attempts visible even if a retry passes or test.fail() was used.
          if (!['passed', 'skipped'].includes(attempt.status)) {
            failed = true;
            detail.push(entry.title + ': ' + (attempt.error?.message || attempt.status));
          }
          for (const attachment of attempt.attachments || []) {
            const file = evidenceFile(root, output, attachment);
            if (!file) continue;
            if (!artifacts.some((a) => a.path === file.path && a.kind === file.kind)) artifacts.push(file);
            present.add(file.kind);
          }
        }
        if (test.status === 'unexpected' || test.status === 'flaky') failed = true;
        if (!attempts.some((r) => r.status === 'passed')) {
          incomplete = true;
          detail.push(entry.title + ': no passing attempt');
        }
        const missing = (criterion.artifacts || []).filter((kind) => !present.has(kind));
        if (missing.length) {
          incomplete = true;
          detail.push(entry.title + ': missing ' + missing.join(', '));
        }
      }
    }
    if (!selected) {
      incomplete = true;
      detail.push('No tests reported for the requested project and spec.');
    }
  }
  if (failed && run.stderr) detail.push(run.stderr);
  const status = failed ? 'failed' : incomplete ? 'unverified' : 'proven';
  detail.unshift(criterion.project + ' / ' + criterion.spec + ' (' + selected + ' selected)');
  return { status, detail: detail.join('\n'), artifacts };
}
