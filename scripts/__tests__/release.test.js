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
