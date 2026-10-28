import { z } from 'zod';
import { toInstant } from './time.js';

const instant = z.iso.datetime({ offset: true });
export const recommendationActionSchema = z.object({
  taskId: z.uuid(),
  title: z.string(),
  from: instant.nullable(),
  to: instant,
  reason: z.string(),
  expectedVersion: z.number().int().positive(),
  durationMinutes: z.number().int().min(1).max(1440),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  deadline: instant.nullable(),
});
export const recommendationRequestSchema = z.object({
  id: z.uuid(),
  status: z.enum(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']),
  errorCode: z.string().nullable(),
  recommendation: z
    .object({
      id: z.uuid(),
      summary: z.string(),
      justification: z.string(),
      actions: z.array(recommendationActionSchema).max(10),
      decision: z.enum(['ACCEPTED', 'REJECTED']).nullable(),
    })
    .nullable(),
});
export type RecommendationRequest = z.infer<typeof recommendationRequestSchema>;
export type RecommendationAction = z.infer<typeof recommendationActionSchema>;
export interface RecommendationFormValues {
  from: string;
  to: string;
  unavailable: { from: string; to: string }[];
  additionalContext: string;
}

export function buildRecommendationRequest(
  taskId: string,
  idempotencyKey: string,
  zone: string,
  values: RecommendationFormValues,
) {
  const from = toInstant(values.from, zone);
  const to = toInstant(values.to, zone);
  if (
    !from ||
    !to ||
    Date.parse(to) <= Date.parse(from) ||
    Date.parse(to) - Date.parse(from) > 14 * 86400000
  )
    throw new Error('Informe um período de busca positivo de até 14 dias.');
  if (values.unavailable.length > 20)
    throw new Error('Informe no máximo 20 períodos de indisponibilidade.');
  const unavailable = values.unavailable.map((period) => {
    const start = toInstant(period.from, zone);
    const end = toInstant(period.to, zone);
    if (
      !start ||
      !end ||
      Date.parse(end) <= Date.parse(start) ||
      Date.parse(start) < Date.parse(from) ||
      Date.parse(end) > Date.parse(to)
    )
      throw new Error(
        'Cada indisponibilidade deve ter início e fim dentro do período de busca, com término posterior ao início.',
      );
    return { from: start, to: end };
  });
  return {
    taskId,
    idempotencyKey,
    from,
    to,
    unavailable,
    additionalContext: values.additionalContext.trim(),
  };
}

const failures: Record<string, string> = {
  LLM_TIMEOUT:
    'O modelo excedeu o tempo de resposta. Você pode solicitar uma nova recomendação.',
  LLM_UNAVAILABLE:
    'O modelo está indisponível. Tente uma nova solicitação mais tarde.',
  LLM_NOT_CONFIGURED: 'O serviço de recomendações ainda não foi configurado.',
  LLM_INVALID_RESPONSE:
    'O modelo não retornou uma proposta estruturada válida.',
  RECOMMENDATION_INVALID_RESPONSE:
    'A proposta recebida não tem o formato exigido.',
  RECOMMENDATION_UNVERIFIED_TEXT:
    'Não foi possível comprovar o respeito ao texto livre informado ou a uma restrição adicional ativa. Use indisponibilidades estruturadas para solicitar alterações verificáveis.',
  RECOMMENDATION_STALE_TASK:
    'Uma tarefa mudou após a geração. Solicite uma nova recomendação.',
  RECOMMENDATION_STALE_TIMEZONE:
    'O fuso do usuário mudou. Solicite uma nova recomendação.',
  RECOMMENDATION_CONFLICT:
    'A proposta conflita com a agenda atual e não pode ser aplicada.',
  RECOMMENDATION_UNAVAILABLE:
    'A proposta coincide com uma indisponibilidade informada.',
  RECOMMENDATION_DEADLINE: 'A proposta ultrapassa o prazo de uma tarefa.',
  RECOMMENDATION_FIXED_TASK:
    'A proposta tentaria mover uma tarefa fixa ou sem permissão de reagendamento.',
  RECOMMENDATION_OUTSIDE_HORIZON:
    'O horário proposto está no passado ou fora do período solicitado.',
  RECOMMENDATION_INCOMPLETE_AGENDA:
    'A agenda excede os limites para uma verificação completa.',
  RECOMMENDATION_CONTEXT_LIMIT:
    'O período contém tarefas ou preferências demais. Reduza o período de busca.',
  RECOMMENDATION_AGENDA_LIMIT:
    'A agenda excede o limite de tarefas para validação.',
  RECOMMENDATION_PREFERENCE_LIMIT:
    'Há preferências demais para validar a proposta.',
  RECOMMENDATION_MINIMUM_GAP:
    'A proposta não respeita o intervalo mínimo entre tarefas.',
  RECOMMENDATION_AVOID_WINDOW: 'A proposta coincide com um horário a evitar.',
  RECOMMENDATION_KEEP_ORIGINAL:
    'Uma preferência exige manter o horário original da tarefa.',
};
export function recommendationFailure(code: string | null) {
  return (
    (code && failures[code]) ||
    'Não foi possível produzir uma recomendação válida. Nenhuma tarefa foi alterada.'
  );
}
