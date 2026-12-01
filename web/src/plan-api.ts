import { z } from 'zod';
import { dayBoundary } from './time.js';

const instant = z.iso.datetime({ offset: true });
export const planItemSchema = z.object({
  index: z.number().int().min(0).max(9),
  title: z.string(),
  categoryId: z.uuid().nullable(),
  categoryName: z.string().nullable(),
  scheduledAt: instant,
  endsAt: instant,
  durationMinutes: z.number().int().min(1).max(1440),
  reason: z.string().nullable(),
});
export const planRequestSchema = z.object({
  id: z.uuid(),
  status: z.enum(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']),
  errorCode: z.string().nullable(),
  recommendation: z
    .object({
      id: z.uuid(),
      summary: z.string(),
      justification: z.string(),
      items: z.array(planItemSchema).max(10),
      discardedItems: z.number().int().min(0),
      decision: z.enum(['ACCEPTED', 'REJECTED']).nullable(),
      selectedItems: z.array(z.number().int()),
    })
    .nullable(),
});
export type PlanRequest = z.infer<typeof planRequestSchema>;
export type PlanPeriod = 'TODAY' | 'TOMORROW' | 'WEEK';

/** The period starts now for today; otherwise at local midnight of the first day. */
export function buildPlanRequest(
  period: PlanPeriod,
  zone: string,
  additionalContext: string,
  idempotencyKey: string,
  now = new Date(),
) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(
    now,
  );
  const startOfDay = dayBoundary(today, zone);
  const tomorrow = dayBoundary(today, zone, true);
  const from = period === 'TOMORROW' ? tomorrow : new Date(now).toISOString();
  const to =
    period === 'TODAY'
      ? tomorrow
      : period === 'TOMORROW'
        ? new Date(Date.parse(tomorrow) + 86400000).toISOString()
        : new Date(Date.parse(startOfDay) + 7 * 86400000).toISOString();
  return {
    from,
    to,
    unavailable: [],
    additionalContext: additionalContext.trim(),
    idempotencyKey,
  };
}

const failures: Record<string, string> = {
  LLM_TIMEOUT:
    'O modelo excedeu o tempo de resposta. Você pode solicitar um novo plano.',
  LLM_UNAVAILABLE:
    'O modelo está indisponível. Tente uma nova solicitação mais tarde.',
  LLM_NOT_CONFIGURED: 'O serviço de recomendações ainda não foi configurado.',
  LLM_INVALID_RESPONSE:
    'O modelo não retornou uma proposta estruturada válida.',
  RECOMMENDATION_INVALID_RESPONSE:
    'A proposta recebida não tem o formato exigido.',
  RECOMMENDATION_STALE_TIMEZONE:
    'O fuso do usuário mudou. Solicite um novo plano.',
  RECOMMENDATION_AGENDA_LIMIT:
    'A agenda excede o limite de tarefas para validação.',
  RECOMMENDATION_PREFERENCE_LIMIT:
    'Há preferências demais para validar a proposta.',
};
export function planFailure(code: string | null) {
  return (
    (code && failures[code]) ||
    'Não foi possível produzir um plano válido. Nenhuma tarefa foi criada.'
  );
}
