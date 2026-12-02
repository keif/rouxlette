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
