import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions } from 'express';

export const REFRESH_COOKIE_NAME = 'supportiq_refresh';
export const REFRESH_COOKIE_PATH = '/api/auth';

const DURATION_UNITS_MS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

/**
 * Generates a high-entropy opaque refresh token (512 bits).
 */
export function generateOpaqueRefreshToken(): string {
  return randomBytes(64).toString('base64url');
}

/**
 * Computes the SHA-256 hex digest of a raw refresh token for safe DB storage.
 */
export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Parses a duration string (e.g. '15m', '7d') into positive milliseconds.
 */
export function parseDurationToMs(duration: string, configKey: string): number {
  const trimmed = duration.trim();
  const match = /^(\d+)\s*(ms|s|m|h|d|w)$/i.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid duration format for ${configKey}. Expected values like "15m" or "7d".`,
    );
  }

  const amount = Number.parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  const multiplier = DURATION_UNITS_MS[unit];
  const result = amount * multiplier;

  if (!Number.isFinite(result) || result <= 0) {
    throw new Error(`${configKey} must represent a positive duration.`);
  }

  return result;
}

/**
 * Builds HttpOnly cookie attributes for the refresh token cookie.
 */
export function buildRefreshCookieOptions(
  isProduction: boolean,
  expiresAt?: Date,
): CookieOptions {
  const baseOptions: CookieOptions = {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  };

  if (expiresAt !== undefined) {
    baseOptions.maxAge = Math.max(0, expiresAt.getTime() - Date.now());
  }

  return baseOptions;
}
