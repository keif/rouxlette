const { computeNextVersion, bumpAppJsonVersion } = require('../release');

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
