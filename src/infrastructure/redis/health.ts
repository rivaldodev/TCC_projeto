import { Redis } from 'ioredis';
import type { HealthProbe } from '../health/types.js';

export function redisHealthProbe(url: string, timeoutMs: number): HealthProbe {
  return async (signal) => {
    signal.throwIfAborted();
    const client = new Redis(url, {
      lazyConnect: true,
      connectTimeout: timeoutMs,
      commandTimeout: timeoutMs,
      retryStrategy: () => null,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      enableReadyCheck: false,
    });
    let connectionError: Error | undefined;
    client.on('error', (error: Error) => {
      connectionError = error;
    });
    const disconnect = () => client.disconnect();
    signal.addEventListener('abort', disconnect, { once: true });
    try {
      await client.connect();
      if ((await client.ping()) !== 'PONG')
        throw new Error('Unexpected Redis response');
      if (connectionError) throw connectionError;
    } finally {
      signal.removeEventListener('abort', disconnect);
      client.disconnect();
    }
  };
}
