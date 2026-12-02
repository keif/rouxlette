const {
  computeNextVersion,
  bumpAppJsonVersion,
  filterConventionalCommits,
  buildNotesBody,
} = require('../release');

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
    expect(() => bumpAppJsonVersion('', '1.0.1')).toThrow(SyntaxError);
  });
});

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
