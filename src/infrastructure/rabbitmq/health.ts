import { connect } from 'amqplib';
import type { HealthProbe } from '../health/types.js';

export function rabbitmqHealthProbe(
  url: string,
  timeoutMs: number,
): HealthProbe {
  return async (signal) => {
    signal.throwIfAborted();
    const socketOptions = {
      signal,
      timeout: timeoutMs,
      clientProperties: { connection_name: 'adaptive-task-manager-health' },
    };
    const connection = await connect(url, socketOptions);
    let connectionError: Error | undefined;
    connection.on('error', (error: Error) => {
      connectionError = error;
    });
    await connection.close();
    if (connectionError) throw connectionError;
  };
}
