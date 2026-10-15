import { readConfig } from '../../src/shared/config.js';

export const environment = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://test:placeholder@127.0.0.1:5432/test',
  REDIS_URL: 'redis://:placeholder@127.0.0.1:6379/0',
  RABBITMQ_URL: 'amqp://test:placeholder@127.0.0.1:5672/%2F',
  LOG_LEVEL: 'silent',
};
export const testConfig = readConfig(environment);
