import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, setAccessToken } from './api';

describe('shared API request handling', () => {
  beforeEach(() => { setAccessToken(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('parses successful JSON and includes the in-memory bearer token and cookies', async () => {
    setAccessToken('memory-token');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"unreadCount":2}', { status: 200 })));
    await expect(api.unreadNotificationCount()).resolves.toEqual({ unreadCount: 2 });
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/notifications/unread-count'), expect.objectContaining({ credentials: 'include', headers: expect.objectContaining({}) }));
    expect(new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer memory-token');
  });

  it('normalizes non-JSON errors and consumes their body once', async () => {
    const response = new Response('upstream failed', { status: 502, statusText: 'Bad Gateway' });
    const text = vi.spyOn(response, 'text');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    await expect(api.unreadNotificationCount()).rejects.toMatchObject({ name: 'ApiError', status: 502, message: 'Bad Gateway' });
    expect(text).toHaveBeenCalledTimes(1);
  });

  it('refreshes once and retries an unauthorized request with the new token', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{"message":"expired"}', { status: 401 }))
      .mockResolvedValueOnce(new Response('{"accessToken":"fresh"}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{"unreadCount":3}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.unreadNotificationCount()).resolves.toEqual({ unreadCount: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(new Headers(fetchMock.mock.calls[2][1]?.headers).get('authorization')).toBe('Bearer fresh');
  });

  it('does not refresh or retry a repeated unauthorized response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"message":"expired"}', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.unreadNotificationCount()).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
