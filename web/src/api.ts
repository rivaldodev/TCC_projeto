import { z } from 'zod';
const date = z.iso.datetime({ offset: true });
export const userSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  timezone: z.string(),
  username: z.string().nullable(),
  hobbies: z.array(z.string()),
});
export const sessionSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: date,
  user: userSchema,
});
export type SessionGrant = z.infer<typeof sessionSchema>;
export type User = z.infer<typeof userSchema>;
export const categorySchema = z.object({ id: z.uuid(), name: z.string() });
export type Category = z.infer<typeof categorySchema>;
export const taskSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string(),
  notes: z.string(),
  categoryId: z.uuid().nullable(),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  scheduledAt: date.nullable(),
  endsAt: date.nullable(),
  deadline: date.nullable(),
  durationMinutes: z.number().int().positive(),
  flexibility: z.enum(['FLEXIBLE', 'FIXED']),
  canReschedule: z.boolean(),
  version: z.number().int().positive(),
});
export type Task = z.infer<typeof taskSchema>;
export const preferenceSchema = z.object({
  id: z.uuid(),
  type: z.enum([
    'PREFERRED_WINDOW',
    'AVOID_WINDOW',
    'MINIMUM_GAP',
    'PRIORITY_CATEGORY',
    'KEEP_ORIGINAL_TIME',
    'ADDITIONAL_CONSTRAINT',
  ]),
  categoryId: z.uuid().nullable(),
  daysOfWeek: z.array(z.number().int().min(0).max(6)),
  startMinute: z.number().nullable(),
  endMinute: z.number().nullable(),
  minimumGapMinutes: z.number().nullable(),
  enabled: z.boolean(),
  constraintText: z.string().nullable(),
});
export type Preference = z.infer<typeof preferenceSchema>;
const messages: Record<string, string> = {
  UNAUTHORIZED: 'Sessão inválida ou encerrada. Entre novamente.',
  INVALID_CREDENTIALS: 'Usuário ou senha incorretos.',
  USERNAME_TAKEN: 'Esse nome de usuário já está em uso. Escolha outro.',
  AUTH_RATE_LIMIT:
    'Muitas tentativas de acesso. Aguarde alguns minutos antes de tentar novamente.',
  AUTH_RATE_UNAVAILABLE:
    'Não foi possível verificar o limite de tentativas. Tente novamente mais tarde.',
  TASK_CONFLICT:
    'Esse horário se sobrepõe a outra tarefa. Escolha outro intervalo.',
  STALE_VERSION:
    'A tarefa mudou desde que foi aberta. Feche e atualize a lista antes de editar novamente.',
  DEADLINE_EXCEEDED: 'O término da tarefa ultrapassa o prazo.',
  CATEGORY_NAME_TAKEN: 'Já existe uma categoria com esse nome.',
  CATEGORY_IN_USE: 'Essa categoria está em uso e não pode ser excluída.',
  INVALID_INPUT: 'Confira os campos informados.',
  INVALID_CATEGORY: 'A categoria não está mais disponível.',
  PLAN_ITEMS_REQUIRED: 'Selecione ao menos uma sugestão para criar.',
  PLAN_INVALID_SELECTION: 'A seleção não corresponde às sugestões do plano.',
  PLAN_ITEM_STALE:
    'Uma sugestão selecionada não cabe mais na agenda atual. Nada foi criado; gere um novo plano.',
  TASK_NOT_FOUND: 'A tarefa não está mais disponível.',
  CONCURRENT_CHANGE:
    'Houve uma alteração simultânea. Atualize os dados e tente novamente.',
  CATEGORY_CHANGED: 'A categoria mudou. Atualize os dados.',
  RECOMMENDATION_RATE_LIMIT:
    'O limite de solicitações foi atingido. Aguarde antes de tentar novamente.',
  RATE_LIMITED:
    'O limite de solicitações foi atingido. Aguarde antes de tentar novamente.',
  RATE_LIMIT_UNAVAILABLE:
    'Não foi possível verificar o limite de solicitações. Tente novamente mais tarde.',
  RECOMMENDATION_RATE_UNAVAILABLE:
    'Não foi possível verificar o limite de solicitações. Tente novamente mais tarde.',
  RECOMMENDATION_NOT_FOUND: 'A recomendação não está mais disponível.',
  RECOMMENDATION_REQUEST_NOT_FOUND: 'A solicitação não está mais disponível.',
  IDEMPOTENCY_CONFLICT:
    'Esta solicitação já foi enviada com outros dados. Abra uma nova solicitação.',
  RECOMMENDATION_DECISION_CONFLICT:
    'Esta recomendação já recebeu outra decisão. Atualize o estado.',
  RECOMMENDATION_CONFIRMATION_REQUIRED:
    'Confirme explicitamente as alterações antes de aplicar a recomendação.',
  EXPLICIT_CONFIRMATION_REQUIRED:
    'Confirme explicitamente as alterações antes de aplicar a recomendação.',
  DECISION_CONFLICT:
    'Esta recomendação já recebeu outra decisão. Atualize o estado.',
  RECOMMENDATION_NOT_COMPLETED:
    'A recomendação ainda não está concluída. Atualize o estado.',
  RECOMMENDATION_INVALID_STORED_DATA:
    'Não foi possível validar os dados desta recomendação. Nenhuma alteração foi aplicada.',
  RECOMMENDATION_STALE_TASK:
    'Uma tarefa mudou após a geração. Nenhuma alteração foi aplicada. Solicite uma nova recomendação.',
  RECOMMENDATION_STALE_TIMEZONE:
    'O fuso do usuário mudou. Solicite uma nova recomendação.',
  RECOMMENDATION_CONFLICT:
    'A agenda atual conflita com a proposta. Nenhuma alteração foi aplicada.',
  RECOMMENDATION_UNVERIFIED_TEXT:
    'O texto livre não pode ser verificado. Use indisponibilidades estruturadas para solicitar alterações.',
  RECOMMENDATION_OUTSIDE_HORIZON:
    'O horário proposto está no passado ou fora do período solicitado. Solicite uma nova recomendação.',
  RECOMMENDATION_MINIMUM_GAP:
    'A proposta não respeita o intervalo mínimo entre tarefas. Nenhuma alteração foi aplicada.',
  RECOMMENDATION_AVOID_WINDOW:
    'A proposta coincide com um horário a evitar. Nenhuma alteração foi aplicada.',
  RECOMMENDATION_KEEP_ORIGINAL:
    'Uma preferência exige manter o horário original da tarefa.',
  RECOMMENDATION_INCOMPLETE_AGENDA:
    'A agenda excede os limites para uma verificação completa.',
  RECOMMENDATION_AGENDA_LIMIT:
    'Há tarefas demais para verificar a proposta com segurança.',
  RECOMMENDATION_PREFERENCE_LIMIT:
    'Há preferências demais para verificar a proposta com segurança.',
  RECOMMENDATION_DEADLINE:
    'A proposta ultrapassa o prazo de uma tarefa. Nenhuma alteração foi aplicada.',
  RECOMMENDATION_UNAVAILABLE:
    'A proposta coincide com uma indisponibilidade informada.',
};
export class Api {
  constructor(
    private token: string,
    private onUnauthorized: () => void,
  ) {}
  async request<T>(
    path: string,
    schema: z.ZodType<T>,
    method = 'GET',
    body?: unknown,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`/api${path}`, {
        method,
        headers: {
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15000),
        cache: 'no-store',
      });
    } catch {
      throw new Error(
        method === 'GET'
          ? 'Não foi possível carregar os dados. Verifique a conexão.'
          : 'Não foi possível confirmar a operação. Atualize a lista antes de tentar novamente.',
      );
    }
    if (response.status === 401) this.onUnauthorized();
    if (!response.ok) {
      const retryAfter = Number(response.headers.get('Retry-After'));
      if (
        response.status === 429 &&
        Number.isSafeInteger(retryAfter) &&
        retryAfter > 0
      )
        throw new Error(
          `O limite de solicitações foi atingido. Aguarde ${retryAfter} segundos antes de tentar novamente.`,
        );
      const parsed = z
        .object({ error: z.string() })
        .safeParse(await response.json().catch(() => null));
      throw new Error(
        (parsed.success && messages[parsed.data.error]) ||
          'Não foi possível concluir a operação. Atualize os dados e tente novamente.',
      );
    }
    const parsed = schema.safeParse(
      response.status === 204 ? undefined : await response.json(),
    );
    if (!parsed.success)
      throw new Error('A resposta recebida é inválida. Atualize os dados.');
    return parsed.data;
  }
  async categories() {
    const result: Category[] = [];
    for (let offset = 0; offset <= 100000; offset += 100) {
      const page = await this.request(
        `/categories?limit=100&offset=${offset}`,
        z.object({ items: z.array(categorySchema) }),
      );
      result.push(...page.items);
      if (page.items.length < 100) return result;
    }
    throw new Error('Há categorias demais para carregar.');
  }
}
export const removed = z.undefined();
/** Calls the public account routes, which take no token (DEC-060). */
export function authenticate(
  path: '/auth/login' | '/auth/register',
  body: Record<string, unknown>,
): Promise<SessionGrant> {
  return new Api('', () => undefined).request(
    path,
    sessionSchema,
    'POST',
    body,
  );
}
/** One interest per line, trimmed and without duplicates or empty lines. */
export function parseHobbies(text: string): string[] {
  return [
    ...new Set(
      text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}
export function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Não foi possível concluir a operação.';
}
