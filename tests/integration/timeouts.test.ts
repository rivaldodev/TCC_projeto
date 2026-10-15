import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { test } from 'node:test';
import { postgresHealthProbe } from '../../src/infrastructure/database/health.js';
import { rabbitmqHealthProbe } from '../../src/infrastructure/rabbitmq/health.js';
import { redisHealthProbe } from '../../src/infrastructure/redis/health.js';
import { runProbe } from '../../src/infrastructure/health/service.js';

void test(
  'stalled protocol handshakes time out and release their sockets',
  { timeout: 5000 },
  async (t) => {
    const sockets = new Set<Socket>();
    const closed: Promise<void>[] = [];
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.resume();
      closed.push(
        new Promise<void>((resolve) =>
          socket.once('close', () => {
            sockets.delete(socket);
            resolve();
          }),
        ),
      );
    });
    t.after(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const probes = [
      postgresHealthProbe(
        `postgresql://test:placeholder@127.0.0.1:${address.port}/test`,
        2000,
      ),
      redisHealthProbe(
        `redis://:placeholder@127.0.0.1:${address.port}/0`,
        2000,
      ),
      rabbitmqHealthProbe(
        `amqp://test:placeholder@127.0.0.1:${address.port}/%2F`,
        2000,
      ),
    ];
    const results = await Promise.all(
      probes.map((probe) => runProbe(probe, 200)),
    );
    for (const result of results) {
      assert.equal(result.status, 'down');
      assert.equal(result.error, 'TIMEOUT');
    }
    assert.equal(closed.length, 3);
    await Promise.all(closed);
    assert.equal(sockets.size, 0);
  },
);
