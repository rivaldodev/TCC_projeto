export const dependencyNames = ['postgres', 'redis', 'rabbitmq'] as const;
export type DependencyName = (typeof dependencyNames)[number];
export type HealthProbe = (signal: AbortSignal) => Promise<void>;
export type HealthProbes = Record<DependencyName, HealthProbe>;

export interface ProbeResult {
  status: 'up' | 'down';
  latencyMs: number;
  error?: 'TIMEOUT' | 'UNAVAILABLE';
}

export interface HealthReport {
  status: 'ready' | 'not_ready';
  checkedAt: string;
  dependencies: Record<DependencyName, ProbeResult>;
}
