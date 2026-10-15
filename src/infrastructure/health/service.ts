import { performance } from 'node:perf_hooks';
import {
  dependencyNames,
  type HealthProbe,
  type HealthProbes,
  type HealthReport,
  type ProbeResult,
} from './types.js';

export async function runProbe(
  probe: HealthProbe,
  timeoutMs: number,
): Promise<ProbeResult> {
  const startedAt = performance.now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Health check timeout'));
    }, timeoutMs);
  });
  try {
    await Promise.race([
      Promise.resolve().then(() => probe(controller.signal)),
      deadline,
    ]);
    return {
      status: 'up',
      latencyMs: Math.round(performance.now() - startedAt),
    };
  } catch {
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - startedAt),
      error: controller.signal.aborted ? 'TIMEOUT' : 'UNAVAILABLE',
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export function createHealthService(
  probes: HealthProbes,
  timeoutMs: number,
  cacheTtlMs: number,
) {
  let active: Promise<HealthReport> | undefined;
  let cached: HealthReport | undefined;
  let expiresAt = 0;

  async function collect(): Promise<HealthReport> {
    const results = await Promise.all(
      dependencyNames.map((name) => runProbe(probes[name], timeoutMs)),
    );
    const dependencies = Object.fromEntries(
      dependencyNames.map((name, index) => [name, results[index]]),
    ) as HealthReport['dependencies'];
    const report: HealthReport = {
      status: results.every((result) => result.status === 'up')
        ? 'ready'
        : 'not_ready',
      checkedAt: new Date().toISOString(),
      dependencies,
    };
    cached = report;
    expiresAt = performance.now() + cacheTtlMs;
    return report;
  }

  return {
    check(): Promise<HealthReport> {
      if (active) return active;
      if (cached && performance.now() < expiresAt)
        return Promise.resolve(cached);
      active = collect().finally(() => {
        active = undefined;
      });
      return active;
    },
  };
}
