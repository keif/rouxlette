# `yarn release` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One local command (`yarn release <patch|minor|major> [--dry-run]`) bumps `app.json`, commits, tags, pushes, and publishes a GitHub Release with generated notes.

**Architecture:** A single CommonJS script, `scripts/release.js`, exports four pure functions (unit-tested) and a thin `main()` that shells out to `git`/`gh`/`yarn` via `execFileSync` (no shell string interpolation). `main()` only runs when invoked directly (`require.main === module`), so tests can `require` the file safely. `.github/release.yml` categorizes GitHub's PR-based notes.

**Tech Stack:** Node (CommonJS, matching `scripts/checkUnsafeLogging.js`), Jest via the existing `jest-expo` preset, `gh` CLI, git.

**Spec:** `docs/superpowers/specs/2026-08-01-yarn-release-notes-design.md`

---

## Context for the implementer

- **Package manager is yarn. Never run `npm`** — it rewrites `yarn.lock`.
- One-shot tests: `yarn jest --watchAll=false <path>` (`yarn test` is watch mode and never exits).
- `jest.config.js` uses the `jest-expo` preset, whose default `testMatch` already picks up `**/__tests__/**/*.test.js`, so `scripts/__tests__/release.test.js` needs no config change.
- `app.json` is 2-space indented with a trailing newline; `expo.version` is currently `"1.0.0"`. `runtimeVersion.policy` is `appVersion`, so bumping the version is a **native-build boundary**.
- The repo has **no tags and no releases yet** — the first release has no previous tag.
- Commits land directly on `main`; some arrive via PRs (Dependabot squash merges end with `(#NN)`).

## Deviations from the spec (deliberate, small)

1. **Previous tag is resolved before tagging** with `git describe --tags --abbrev=0` (empty when none), not `git describe vX.Y.Z^`. Same result for real runs, and it also works in `--dry-run`, where the new tag never exists.
2. **`filterConventionalCommits` also drops subjects ending in `(#NN)`.** Those are PR merges that GitHub's generated notes already list, so keeping them would duplicate every Dependabot bump in the `### Commits` section.

## File structure

| File | Action | Responsibility |
|---|---|---|
| `scripts/release.js` | Create | Pure helpers + `main()` orchestrator |
| `scripts/__tests__/release.test.js` | Create | Unit tests for the four pure helpers |
| `.github/release.yml` | Create | GitHub auto-notes categories |
| `package.json` | Modify (`scripts`) | Add `"release": "node scripts/release.js"` |

---

### Task 1: `computeNextVersion`

**Files:**
- Create: `scripts/release.js`
- Create: `scripts/__tests__/release.test.js`

- [ ] **Step 1: Write the failing tests**

`scripts/__tests__/release.test.js`:

```js
const { computeNextVersion } = require('../release');

describe('computeNextVersion', () => {
  it('bumps patch', () => {
    expect(computeNextVersion('1.0.0', 'patch')).toBe('1.0.1');
  });

  it('bumps minor and resets patch', () => {
    expect(computeNextVersion('1.2.3', 'minor')).toBe('1.3.0');
  });

  it('bumps major and resets minor + patch', () => {
    expect(computeNextVersion('1.2.3', 'major')).toBe('2.0.0');
  });

  it('handles multi-digit components numerically', () => {
    expect(computeNextVersion('1.9.99', 'patch')).toBe('1.9.100');
  });

  it.each([undefined, null, '', 'PATCH', 'prerelease', 'patch; rm -rf /'])(
    'rejects invalid bump %p',
    (bump) => {
      expect(() => computeNextVersion('1.0.0', bump)).toThrow(/Invalid bump/);
    }
  );

  it.each([undefined, null, '', '1.0', '1.0.0.0', 'v1.0.0', '1.0.0-beta.1', 'a.b.c', ' 1.0.0'])(
    'rejects malformed version %p',
    (version) => {
      expect(() => computeNextVersion(version, 'patch')).toThrow(/Malformed version/);
    }
  );
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `yarn jest --watchAll=false scripts/__tests__/release.test.js`
Expected: FAIL — `Cannot find module '../release'`.

- [ ] **Step 3: Implement**

`scripts/release.js`:

```js
#!/usr/bin/env node

/**
 * yarn release <patch|minor|major> [--dry-run]
 *
 * Cuts a release locally: bumps app.json `expo.version`, commits, tags vX.Y.Z,
 * pushes, and publishes a GitHub Release with generated notes.
 *
 * IMPORTANT: app.json `version` drives `runtimeVersion.policy: appVersion`, so a
 * release is a NATIVE-BUILD boundary. Do not use this for OTA-only JS pushes —
 * those keep the version and go out via `eas update`.
 *
 * This does not run `eas build` / `eas submit`; trigger those separately.
 *
 * Spec: docs/superpowers/specs/2026-08-01-yarn-release-notes-design.md
 */

const BUMPS = ['patch', 'minor', 'major'];
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function computeNextVersion(current, bump) {
  if (!BUMPS.includes(bump)) {
    throw new Error(`Invalid bump "${bump}". Expected one of: ${BUMPS.join(', ')}`);
  }
  const match = typeof current === 'string' ? current.match(SEMVER) : null;
  if (!match) {
    throw new Error(`Malformed version "${current}". Expected MAJOR.MINOR.PATCH`);
  }
  let [major, minor, patch] = match.slice(1).map(Number);
  if (bump === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (bump === 'minor') {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }
  return `${major}.${minor}.${patch}`;
}

module.exports = { computeNextVersion };
```

- [ ] **Step 4: Run to verify it passes**

Run: `yarn jest --watchAll=false scripts/__tests__/release.test.js`
Expected: PASS (all `computeNextVersion` cases).

- [ ] **Step 5: Commit**

```bash
git add scripts/release.js scripts/__tests__/release.test.js
git commit -m "feat(release): computeNextVersion semver bump helper"
```

---

### Task 2: `bumpAppJsonVersion`

**Files:**
- Modify: `scripts/release.js`
- Modify: `scripts/__tests__/release.test.js`

- [ ] **Step 1: Write the failing tests**

Change the import line at the top of the test file to:

```js
const { computeNextVersion, bumpAppJsonVersion } = require('../release');
```

Append:

```js
describe('bumpAppJsonVersion', () => {
  const appJson =
    '{\n' +
    '  "expo": {\n' +
    '    "name": "rouxlette",\n' +
    '    "version": "1.0.0",\n' +
    '    "runtimeVersion": {\n' +
    '      "policy": "appVersion"\n' +
    '    },\n' +
    '    "extra": {\n' +
    '      "plugin": { "version": "9.9.9" }\n' +
    '    }\n' +
    '  }\n' +
    '}\n';

  it('replaces expo.version', () => {
    const out = bumpAppJsonVersion(appJson, '1.0.1');
    expect(JSON.parse(out).expo.version).toBe('1.0.1');
  });

  it('changes nothing except the expo.version line', () => {
    const out = bumpAppJsonVersion(appJson, '1.0.1');
    expect(out).toBe(appJson.replace('"version": "1.0.0"', '"version": "1.0.1"'));
  });

  it('preserves the trailing newline', () => {
    expect(bumpAppJsonVersion(appJson, '1.0.1').endsWith('}\n')).toBe(true);
  });

  it('does not touch nested "version" keys', () => {
    const out = bumpAppJsonVersion(appJson, '1.0.1');
    expect(JSON.parse(out).expo.extra.plugin.version).toBe('9.9.9');
  });

  it('throws when expo.version is missing', () => {
    expect(() => bumpAppJsonVersion('{\n  "expo": {}\n}\n', '1.0.1')).toThrow(
      /expo\.version/
    );
  });

  it('throws on invalid JSON input', () => {
    expect(() => bumpAppJsonVersion('', '1.0.1')).toThrow();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `yarn jest --watchAll=false scripts/__tests__/release.test.js`
Expected: FAIL — `bumpAppJsonVersion is not a function`.

- [ ] **Step 3: Implement**

Add to `scripts/release.js` above `module.exports`:

```js
// String-level edit so the rest of app.json keeps its exact formatting.
// Matches only the 4-space-indented "version" directly under "expo"; nested
// "version" keys sit deeper and are left alone.
const EXPO_VERSION_LINE = /^( {4}"version": )"[^"]*"/m;

function bumpAppJsonVersion(appJsonText, nextVersion) {
  const parsed = JSON.parse(appJsonText); // throws on invalid JSON
  if (!parsed.expo || typeof parsed.expo.version !== 'string' || !EXPO_VERSION_LINE.test(appJsonText)) {
    throw new Error('app.json has no expo.version to bump');
  }
  const out = appJsonText.replace(EXPO_VERSION_LINE, `$1"${nextVersion}"`);
  if (JSON.parse(out).expo.version !== nextVersion) {
    throw new Error('Failed to rewrite expo.version in app.json');
  }
  return out;
}
```

Update the export:

```js
module.exports = { computeNextVersion, bumpAppJsonVersion };
```

- [ ] **Step 4: Run to verify it passes**

Run: `yarn jest --watchAll=false scripts/__tests__/release.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/release.js scripts/__tests__/release.test.js
git commit -m "feat(release): bumpAppJsonVersion preserves app.json formatting"
```

---

### Task 3: `filterConventionalCommits`

**Files:**
- Modify: `scripts/release.js`
- Modify: `scripts/__tests__/release.test.js`

Input is `git log --pretty=format:%h %s` output: one `<shortsha> <subject>` per line.

- [ ] **Step 1: Write the failing tests**

Change the import line to:

```js
const {
  computeNextVersion,
  bumpAppJsonVersion,
  filterConventionalCommits,
} = require('../release');
```

Append:

```js
describe('filterConventionalCommits', () => {
  it('keeps each conventional type, with and without scope or !', () => {
    const log = [
      'a1 feat: add spin',
      'a2 fix(storage): flush on unmount',
      'a3 perf: faster filter',
      'a4 refactor(ui)!: rework card',
      'a5 docs: readme',
      'a6 chore(deps): drop unused dep',
      'a7 test: cover edge case',
      'a8 build: tweak babel',
      'a9 ci: cache yarn',
    ].join('\n');
    expect(filterConventionalCommits(log)).toEqual(log.split('\n'));
  });

  it('drops the chore(release) commit', () => {
    expect(filterConventionalCommits('b1 chore(release): v1.0.1\nb2 fix: x')).toEqual([
      'b2 fix: x',
    ]);
  });

  it('drops PR merges already covered by GitHub notes', () => {
    const log = 'c1 chore(deps): bump foo from 1 to 2 (#24)\nc2 feat: direct commit';
    expect(filterConventionalCommits(log)).toEqual(['c2 feat: direct commit']);
  });

  it('drops non-conforming lines', () => {
    const log = [
      'd1 Merge branch main',
      'd2 WIP',
      'd3 feature: not a real type',
      'd4 Fix: wrong case',
      'd5 fix:missing space',
      'd6 fix: ok',
    ].join('\n');
    expect(filterConventionalCommits(log)).toEqual(['d6 fix: ok']);
  });

  it('returns [] for empty, whitespace or nullish input', () => {
    expect(filterConventionalCommits('')).toEqual([]);
    expect(filterConventionalCommits('  \n\n')).toEqual([]);
    expect(filterConventionalCommits(undefined)).toEqual([]);
    expect(filterConventionalCommits(null)).toEqual([]);
  });

  it('handles CRLF line endings', () => {
    expect(filterConventionalCommits('e1 fix: a\r\ne2 feat: b\r\n')).toEqual([
      'e1 fix: a',
      'e2 feat: b',
    ]);
  });

  it('passes markdown/HTML in subjects through unchanged (GitHub sanitizes release bodies)', () => {
    expect(filterConventionalCommits('f1 fix: escape <script> in name')).toEqual([
      'f1 fix: escape <script> in name',
    ]);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `yarn jest --watchAll=false scripts/__tests__/release.test.js`
Expected: FAIL — `filterConventionalCommits is not a function`.

- [ ] **Step 3: Implement**

Add to `scripts/release.js` above `module.exports`:

```js
const CONVENTIONAL = /^\S+ (feat|fix|perf|refactor|docs|chore|test|build|ci)(\([^)]+\))?!?: \S/;
const RELEASE_COMMIT = /^\S+ chore\(release\):/;
const PR_MERGE = /\(#\d+\)$/;

function filterConventionalCommits(rawLog) {
  return String(rawLog ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => CONVENTIONAL.test(line))
    .filter((line) => !RELEASE_COMMIT.test(line))
    .filter((line) => !PR_MERGE.test(line));
}
```

Update the export:

```js
module.exports = { computeNextVersion, bumpAppJsonVersion, filterConventionalCommits };
```

- [ ] **Step 4: Run to verify it passes**

Run: `yarn jest --watchAll=false scripts/__tests__/release.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/release.js scripts/__tests__/release.test.js
git commit -m "feat(release): filterConventionalCommits for direct-to-main commits"
```

---

### Task 4: `buildNotesBody`

**Files:**
- Modify: `scripts/release.js`
- Modify: `scripts/__tests__/release.test.js`

- [ ] **Step 1: Write the failing tests**

Change the import line to:

```js
const {
  computeNextVersion,
  bumpAppJsonVersion,
  filterConventionalCommits,
  buildNotesBody,
} = require('../release');
```

Append:

```js
describe('buildNotesBody', () => {
  const gh = "## What's Changed\n* Bump foo by @dependabot in #24\n";

  it('appends a ### Commits section with one bullet per commit', () => {
    expect(buildNotesBody(gh, ['a1 fix: x', 'a2 feat: y'])).toBe(
      "## What's Changed\n* Bump foo by @dependabot in #24\n\n### Commits\n- a1 fix: x\n- a2 feat: y\n"
    );
  });

  it('returns just the GitHub notes when there are no commits', () => {
    expect(buildNotesBody(gh, [])).toBe(gh);
  });

  it('returns just the commits section when GitHub notes are empty', () => {
    expect(buildNotesBody('', ['a1 fix: x'])).toBe('### Commits\n- a1 fix: x\n');
  });

  it('treats nullish inputs as empty', () => {
    expect(buildNotesBody(undefined, undefined)).toBe('');
    expect(buildNotesBody(null, ['a1 fix: x'])).toBe('### Commits\n- a1 fix: x\n');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `yarn jest --watchAll=false scripts/__tests__/release.test.js`
Expected: FAIL — `buildNotesBody is not a function`.

- [ ] **Step 3: Implement**

Add to `scripts/release.js` above `module.exports`:

```js
function buildNotesBody(githubNotes, commitLines) {
  const notes = String(githubNotes ?? '').trimEnd();
  const commits = commitLines ?? [];
  if (commits.length === 0) {
    return notes ? `${notes}\n` : '';
  }
  const section = `### Commits\n${commits.map((c) => `- ${c}`).join('\n')}\n`;
  return notes ? `${notes}\n\n${section}` : section;
}
```

Update the export:

```js
module.exports = {
  computeNextVersion,
  bumpAppJsonVersion,
  filterConventionalCommits,
  buildNotesBody,
};
```

- [ ] **Step 4: Run to verify it passes**

Run: `yarn jest --watchAll=false scripts/__tests__/release.test.js`
Expected: PASS (all four describe blocks).

- [ ] **Step 5: Commit**

```bash
git add scripts/release.js scripts/__tests__/release.test.js
git commit -m "feat(release): buildNotesBody merges GitHub notes with commit fallback"
```

---

### Task 5: `main()` orchestrator, `.github/release.yml`, `package.json` script

**Files:**
- Modify: `scripts/release.js`
- Create: `.github/release.yml`
- Modify: `package.json` (`scripts` block)

Not unit-tested by design (spec: validated via `--dry-run`, no `git`/`gh` mocks).

- [ ] **Step 1: Add `main()`**

Add the requires at the top of `scripts/release.js`, right after the header comment:

```js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
```

Add above `module.exports`:

```js
const ROOT = path.resolve(__dirname, '..');
const APP_JSON = path.join(ROOT, 'app.json');

// execFileSync with an argv array: no shell, so nothing is interpolated.
function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts }).trim();
}

function fail(message) {
  console.error(`release: ${message}`);
  process.exit(1);
}

function preflight() {
  const branch = run('git', ['branch', '--show-current']);
  if (branch !== 'main') fail(`must be on main (currently on "${branch}")`);

  if (run('git', ['status', '--porcelain'])) fail('working tree is not clean');

  try {
    run('gh', ['auth', 'status'], { stdio: 'pipe' });
  } catch {
    fail('gh is not authenticated — run `gh auth login`');
  }

  run('git', ['fetch', 'origin', 'main'], { stdio: 'pipe' });
  const behind = Number(run('git', ['rev-list', '--count', 'HEAD..origin/main']));
  if (behind > 0) fail(`main is ${behind} commit(s) behind origin/main — pull first`);

  console.log('release: running tests…');
  try {
    execFileSync('yarn', ['jest', '--watchAll=false', '--ci'], { cwd: ROOT, stdio: 'inherit' });
  } catch {
    fail('tests failed');
  }
}

function previousTag() {
  try {
    return run('git', ['describe', '--tags', '--abbrev=0'], { stdio: 'pipe' });
  } catch {
    return ''; // first release: no tags yet
  }
}

function generateNotes(tag, prevTag) {
  const args = ['api', 'repos/{owner}/{repo}/releases/generate-notes', '-f', `tag_name=${tag}`];
  if (prevTag) args.push('-f', `previous_tag_name=${prevTag}`);
  args.push('--jq', '.body');
  const githubNotes = run('gh', args);
  const range = prevTag ? [`${prevTag}..HEAD`] : ['HEAD'];
  const log = run('git', ['log', ...range, '--pretty=format:%h %s']);
  return buildNotesBody(githubNotes, filterConventionalCommits(log));
}

function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const positional = argv.filter((a) => !a.startsWith('--'));
  const bump = positional[0] ?? 'patch';

  // Validate the bump before anything slow or side-effecting.
  const appJsonText = fs.readFileSync(APP_JSON, 'utf8');
  const current = JSON.parse(appJsonText).expo.version;
  const next = computeNextVersion(current, bump);
  const tag = `v${next}`;

  preflight();

  const prevTag = previousTag();

  if (dryRun) {
    const notes = generateNotes(tag, prevTag);
    console.log(`\nrelease (dry run): ${current} -> ${next}`);
    console.log(`tag: ${tag}   previous tag: ${prevTag || '(none — first release)'}\n`);
    console.log('----- notes -----');
    console.log(notes || '(empty)');
    console.log('-----------------\nNothing was committed, tagged, pushed or published.');
    return;
  }

  fs.writeFileSync(APP_JSON, bumpAppJsonVersion(appJsonText, next));
  run('git', ['add', 'app.json']);
  run('git', ['commit', '-m', `chore(release): ${tag}`]);
  run('git', ['tag', tag]);
  run('git', ['push', '--atomic', 'origin', 'main', `refs/tags/${tag}`], { stdio: 'inherit' });

  const notesFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'release-')), 'notes.md');
  fs.writeFileSync(notesFile, generateNotes(tag, prevTag));
  run('gh', ['release', 'create', tag, '--verify-tag', '--title', tag, '--notes-file', notesFile], {
    stdio: 'inherit',
  });
  console.log(`release: published ${tag}`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    fail(err.stderr ? String(err.stderr).trim() : err.message);
  }
}
```

Note: in a real run the commit/tag/push happen before notes are generated, so a `gh` failure there leaves a pushed tag without a release. Per spec, no automatic rollback — rerun the last step by hand: `gh release create vX.Y.Z --generate-notes`.

- [ ] **Step 2: Create `.github/release.yml`**

```yaml
# Categories for GitHub's generated release notes (used by `yarn release`).
changelog:
  categories:
    - title: Features
      labels: [enhancement, feature]
    - title: Fixes
      labels: [bug, fix]
    - title: Dependencies
      labels: [dependencies]
    - title: Other
      labels: ["*"]
```

- [ ] **Step 3: Add the yarn script**

In `package.json` `scripts`, after `"test": "jest --watchAll",` add:

```json
    "release": "node scripts/release.js",
```

- [ ] **Step 4: Run the full suite**

Run: `yarn jest --watchAll=false`
Expected: 55 suites pass (54 existing + `scripts/__tests__/release.test.js`).

- [ ] **Step 5: Check the bad-argument path (no side effects)**

Run: `yarn release banana`
Expected: `release: Invalid bump "banana". Expected one of: patch, minor, major`, exit code 1, `git status` still clean.

- [ ] **Step 6: Commit**

```bash
git add scripts/release.js .github/release.yml package.json
git commit -m "feat(release): yarn release orchestrator with --dry-run"
```

(Commit before the dry run: preflight requires a clean tree.)

- [ ] **Step 7: Dry run**

Run: `yarn release patch --dry-run`
Expected: preflight passes, tests run, then prints `1.0.0 -> 1.0.1`, `tag: v1.0.1`, `previous tag: (none — first release)`, and a notes body with GitHub's PR list followed by `### Commits`. `git status` clean, `git tag` empty afterward.

Check the notes by eye: no `chore(release)` line, no `(#NN)` duplicates in `### Commits`.

---

### Task 6: Review gate and first release (with the user)

- [ ] **Step 1:** Run `/codex review` on the diff. No `[P1]` before continuing.
- [ ] **Step 2:** Push the commits: `git push origin main`.
- [ ] **Step 3:** **Get the user's explicit go-ahead**, then run `yarn release patch`. This publishes a public tag and GitHub Release.
- [ ] **Step 4:** Confirm with `gh release view v1.0.1` and `git tag`.
