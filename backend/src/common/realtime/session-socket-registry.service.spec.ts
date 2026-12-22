import { SessionSocketRegistry } from './session-socket-registry.service';

describe('SessionSocketRegistry', () => {
  it('disconnects sockets for one revoked session and cleans them after disconnect', () => {
    const registry = new SessionSocketRegistry();
    const a = { id: 'a', disconnect: jest.fn() } as any;
    const b = { id: 'b', disconnect: jest.fn() } as any;
    registry.register(a, 'session-1', 'user-1');
    registry.register(b, 'session-2', 'user-1');
    registry.disconnectSession('session-1');
    expect(a.disconnect).toHaveBeenCalledWith(true);
    expect(b.disconnect).not.toHaveBeenCalled();
    registry.unregister(a);
    expect(registry.sockets()).toEqual([b]);
  });

  it('disconnects all active sessions for a user without affecting another user', () => {
    const registry = new SessionSocketRegistry();
    const first = { id: 'a', disconnect: jest.fn() } as any;
    const second = { id: 'b', disconnect: jest.fn() } as any;
    const other = { id: 'c', disconnect: jest.fn() } as any;
    registry.register(first, 'session-1', 'user-1');
    registry.register(second, 'session-2', 'user-1');
    registry.register(other, 'session-3', 'user-2');
    registry.disconnectUserSessions('user-1');
    expect(first.disconnect).toHaveBeenCalledWith(true);
    expect(second.disconnect).toHaveBeenCalledWith(true);
    expect(other.disconnect).not.toHaveBeenCalled();
  });
});
