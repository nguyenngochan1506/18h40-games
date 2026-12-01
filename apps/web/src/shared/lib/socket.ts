import { publicOrigin } from './publicOrigin';

export function connectSocket(): WebSocket {
  const url = new URL('/ws', publicOrigin());
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return new WebSocket(url);
}
