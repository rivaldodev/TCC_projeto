import { Socket } from 'node:net';
import { Client } from 'pg';
import type { HealthProbe } from '../health/types.js';

export function postgresHealthProbe(
  url: string,
  timeoutMs: number,
): HealthProbe {
  return async (signal) => {
    signal.throwIfAborted();
    const client = new Client({
      connectionString: url,
      stream: () => new Socket({ signal }),
      connectionTimeoutMillis: timeoutMs,
      query_timeout: timeoutMs,
      statement_timeout: timeoutMs,
      application_name: 'adaptive-task-manager-health',
    });
    let connectionError: Error | undefined;
    client.on('error', (error: Error) => {
      connectionError = error;
    });
    try {
      await client.connect();
      await client.query('SELECT 1');
      if (connectionError) throw connectionError;
    } finally {
      await client.end();
    }
  };
}
