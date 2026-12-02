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

module.exports = {
  computeNextVersion,
  bumpAppJsonVersion,
  filterConventionalCommits,
  buildNotesBody,
};
