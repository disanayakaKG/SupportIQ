import {
  buildRefreshCookieOptions,
  generateOpaqueRefreshToken,
  hashRefreshToken,
  parseDurationToMs,
  REFRESH_COOKIE_PATH,
} from './token.utils';

describe('token.utils', () => {
  it('generateOpaqueRefreshToken creates distinct high-entropy non-JWT tokens', () => {
    const tokenA = generateOpaqueRefreshToken();
    const tokenB = generateOpaqueRefreshToken();

    expect(typeof tokenA).toBe('string');
    expect(tokenA.length).toBeGreaterThanOrEqual(64);
    expect(tokenA).not.toContain('.');
    expect(tokenA).not.toBe(tokenB);
  });

  it('hashRefreshToken returns deterministic SHA-256 hex digest', () => {
    const raw = 'sample-opaque-token';
    const hash1 = hashRefreshToken(raw);
    const hash2 = hashRefreshToken(raw);

    expect(hash1).toBe(hash2);
    expect(hash1).toMatch(/^[a-f0-9]{64}$/);
    expect(hash1).not.toBe(raw);
  });

  it('parseDurationToMs parses valid duration strings and rejects invalid ones', () => {
    expect(parseDurationToMs('15m', 'JWT_EXPIRES_IN')).toBe(15 * 60 * 1000);
    expect(parseDurationToMs('7d', 'JWT_REFRESH_EXPIRES_IN')).toBe(
      7 * 24 * 60 * 60 * 1000,
    );
    expect(parseDurationToMs('30s', 'TEST')).toBe(30 * 1000);
    expect(parseDurationToMs('2h', 'TEST')).toBe(2 * 60 * 60 * 1000);

    expect(() => parseDurationToMs('0m', 'TEST')).toThrow();
    expect(() => parseDurationToMs('invalid', 'TEST')).toThrow();
  });

  it('buildRefreshCookieOptions sets secure HttpOnly strict cookie attributes', () => {
    const expiresAt = new Date(Date.now() + 60_000);

    const devOptions = buildRefreshCookieOptions(false, expiresAt);
    expect(devOptions.httpOnly).toBe(true);
    expect(devOptions.secure).toBe(false);
    expect(devOptions.sameSite).toBe('strict');
    expect(devOptions.path).toBe(REFRESH_COOKIE_PATH);
    expect(devOptions.maxAge).toBeGreaterThan(0);

    const prodClearOptions = buildRefreshCookieOptions(true);
    expect(prodClearOptions.httpOnly).toBe(true);
    expect(prodClearOptions.secure).toBe(true);
    expect(prodClearOptions.sameSite).toBe('strict');
    expect(prodClearOptions.path).toBe(REFRESH_COOKIE_PATH);
    expect(prodClearOptions.maxAge).toBeUndefined();
  });
});
