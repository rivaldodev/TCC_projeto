import type { ScenarioDefinition } from '../../src/modules/evaluation/domain/scenario.js';

export const scenarioTaskIds = {
  affected: '0e000000-0000-4000-8000-000000000001',
  work: '0e000000-0000-4000-8000-000000000002',
};

/** Artificial scenario used only by tests; it is not part of the experimental set (passo 8.3). */
export function testScenario(
  overrides: Partial<ScenarioDefinition> = {},
): ScenarioDefinition {
  return {
    code: 'TEST-CONFLICT',
    version: 1,
    category: 'SIMPLE_CONFLICT',
    title: 'Conflito simples de teste',
    fixture: {
      timezone: 'America/Fortaleza',
      now: '2026-12-01T09:00:00.000Z',
      horizon: {
        from: '2026-12-01T10:00:00.000Z',
        to: '2026-12-02T02:00:00.000Z',
      },
      affectedTaskId: scenarioTaskIds.affected,
      tasks: [
        {
          id: scenarioTaskIds.work,
          title: 'Trabalho',
          categoryId: null,
          status: 'PENDING',
          priority: 'HIGH',
          scheduledAt: '2026-12-01T12:00:00.000Z',
          endsAt: '2026-12-01T23:00:00.000Z',
          durationMinutes: 660,
          deadline: null,
          flexibility: 'FIXED',
          canReschedule: false,
          version: 1,
        },
        {
          id: scenarioTaskIds.affected,
          title: 'Academia',
          categoryId: null,
          status: 'PENDING',
          priority: 'MEDIUM',
          scheduledAt: '2026-12-01T21:30:00.000Z',
          endsAt: '2026-12-01T22:30:00.000Z',
          durationMinutes: 60,
          deadline: null,
          flexibility: 'FLEXIBLE',
          canReschedule: true,
          version: 1,
        },
      ],
      preferences: [],
      unavailable: [
        { from: '2026-12-01T21:00:00.000Z', to: '2026-12-01T23:00:00.000Z' },
      ],
      additionalContext: '',
    },
    expected: {
      outcome: 'RESCHEDULE',
      movableTaskIds: [scenarioTaskIds.affected],
      rationale:
        'O horário da academia ficou indisponível; ela pode ir para depois do trabalho.',
    },
    ...overrides,
  };
}
