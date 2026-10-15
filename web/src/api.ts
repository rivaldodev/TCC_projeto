import { z } from 'zod';
const date = z.iso.datetime({ offset: true });
export const userSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  timezone: z.string(),
});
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
  UNAUTHORIZED: 'Token inválido ou acesso encerrado. Entre novamente.',
  TASK_CONFLICT:
    'Esse horário se sobrepõe a outra tarefa. Escolha outro intervalo.',
  STALE_VERSION:
    'A tarefa mudou desde que foi aberta. Feche e atualize a lista antes de editar novamente.',
  DEADLINE_EXCEEDED: 'O término da tarefa ultrapassa o prazo.',
  CATEGORY_NAME_TAKEN: 'Já existe uma categoria com esse nome.',
  CATEGORY_IN_USE: 'Essa categoria está em uso e não pode ser excluída.',
  INVALID_INPUT: 'Confira os campos informados.',
  INVALID_CATEGORY: 'A categoria não está mais disponível.',
  TASK_NOT_FOUND: 'A tarefa não está mais disponível.',
  CONCURRENT_CHANGE:
    'Houve uma alteração simultânea. Atualize os dados e tente novamente.',
  CATEGORY_CHANGED: 'A categoria mudou. Atualize os dados.',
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
          Authorization: `Bearer ${this.token}`,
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
export function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Não foi possível concluir a operação.';
}
