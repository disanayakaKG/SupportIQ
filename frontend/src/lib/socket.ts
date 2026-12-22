'use client';
import { io, type Socket } from 'socket.io-client';

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3000';
let realtimeSocket: Socket | null = null;
let currentToken: string | null = null;

const announceSocket = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('supportiq:socket-ready'));
};

export function connectRealtimeSocket(token: string): Socket {
  if (realtimeSocket && currentToken === token) return realtimeSocket;
  realtimeSocket?.removeAllListeners();
  realtimeSocket?.disconnect();
  currentToken = token;
  realtimeSocket = io(SOCKET_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
    withCredentials: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 10_000,
    timeout: 10_000,
  });
  announceSocket();
  return realtimeSocket;
}

export function disconnectRealtimeSocket(): void {
  realtimeSocket?.removeAllListeners();
  realtimeSocket?.disconnect();
  realtimeSocket = null;
  currentToken = null;
  announceSocket();
}

export function getRealtimeSocket(): Socket | null {
  return realtimeSocket;
}
