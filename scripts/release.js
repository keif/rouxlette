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
 * Recovery: there is no automatic rollback. If `gh release create` fails after
 * the push, finish by hand with `gh release create vX.Y.Z --generate-notes`.
 *
 * Spec: docs/superpowers/specs/2026-08-01-yarn-release-notes-design.md
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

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

// Direct-to-main commits that GitHub's generated notes will not list. Input is
// `git log --pretty=format:%h %s`, one `<shortsha> <subject>` per line.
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

// Final GitHub Release body: GitHub's generated notes followed by a Commits
// section for direct-to-main commits they omit. Nullish inputs count as empty.
function buildNotesBody(githubNotes, commitLines) {
  const notes = String(githubNotes ?? '').trimEnd();
  const commits = commitLines ?? [];
  if (commits.length === 0) {
    return notes ? `${notes}\n` : '';
  }
  const section = `### Commits\n${commits.map((c) => `- ${c}`).join('\n')}\n`;
  return notes ? `${notes}\n\n${section}` : section;
}

const ROOT = path.resolve(__dirname, '..');
const APP_JSON = path.join(ROOT, 'app.json');

// execFileSync with an argv array: no shell, so nothing is interpolated.
function run(cmd, args, opts = {}) {
  const out = execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });
  return (out ?? '').trim(); // null when stdio is 'inherit'
}

function fail(message) {
  console.error(`release: ${message}`);
  process.exit(1);
}

function preflight(tag) {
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

  if (run('git', ['tag', '--list', tag])) fail(`tag ${tag} already exists locally`);
  if (run('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`])) {
    fail(`tag ${tag} already exists on origin`);
  }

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
  const args = ['api', 'repos/{owner}/{repo}/releases/generate-notes', '-f', `tag_name=${tag}`, '-f', 'target_commitish=main'];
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
  const unknown = argv.filter((a) => a.startsWith('-') && a !== '--dry-run');
  if (unknown.length) throw new Error(`Unknown option(s): ${unknown.join(' ')}`);

  // Validate the bump before anything slow or side-effecting.
  const appJsonText = fs.readFileSync(APP_JSON, 'utf8');
  const current = JSON.parse(appJsonText).expo.version;
  const next = computeNextVersion(current, bump);
  const tag = `v${next}`;

  preflight(tag);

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
  // Explicit refspec: --follow-tags skips lightweight tags.
  run('git', ['push', '--atomic', 'origin', 'main', `refs/tags/${tag}`], { stdio: 'inherit' });

  try {
    const notesFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'release-')), 'notes.md');
    fs.writeFileSync(notesFile, generateNotes(tag, prevTag));
    run(
      'gh',
      ['release', 'create', tag, '--verify-tag', '--title', tag, '--notes-file', notesFile],
      { stdio: 'inherit' },
    );
  } catch (err) {
    const detail = err.stderr ? String(err.stderr).trim() : err.message;
    fail(
      `${tag} was pushed but not published (${detail})\nfinish with: gh release create ${tag} --generate-notes`,
    );
  }
  console.log(`release: published ${tag}`);
}

module.exports = {
  computeNextVersion,
  bumpAppJsonVersion,
  filterConventionalCommits,
  buildNotesBody,
};

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    fail(err.stderr ? String(err.stderr).trim() : err.message);
  }
}
