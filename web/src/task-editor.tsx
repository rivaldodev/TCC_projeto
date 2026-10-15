import { useState } from 'react';
import { Api, taskSchema } from './api';
import type { Category, Task } from './api';
import { localInput, toInstant } from './time';
import {
  ErrorNotice,
  Modal,
  Options,
  priorities,
  statuses,
  useAction,
} from './ui';

export function TaskEditor({
  api,
  task,
  categories,
  zone,
  close,
  saved,
}: {
  api: Api;
  task: Task | null;
  categories: Category[];
  zone: string;
  close: () => void;
  saved: () => void;
}) {
  const [values, setValues] = useState({
    title: task?.title ?? '',
    description: task?.description ?? '',
    notes: task?.notes ?? '',
    categoryId: task?.categoryId ?? '',
    status: task?.status ?? 'PENDING',
    priority: task?.priority ?? 'MEDIUM',
    scheduledAt: localInput(task?.scheduledAt ?? null, zone),
    durationMinutes: String(task?.durationMinutes ?? 30),
    deadline: localInput(task?.deadline ?? null, zone),
    flexibility: task?.flexibility ?? 'FLEXIBLE',
    canReschedule: task?.canReschedule ?? true,
  });
  const action = useAction();
  function field(key: keyof typeof values, value: string | boolean) {
    setValues((current) => ({ ...current, [key]: value }));
  }
  return (
    <Modal
      title={task ? 'Editar tarefa' : 'Nova tarefa'}
      close={() => {
        if (!action.busy) close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const payload = {
              ...values,
              categoryId: values.categoryId || null,
              durationMinutes: Number(values.durationMinutes),
              scheduledAt: toInstant(
                values.scheduledAt,
                zone,
                task?.scheduledAt,
              ),
              deadline: toInstant(values.deadline, zone, task?.deadline),
              ...(task ? { version: task.version } : {}),
            };
            await api.request(
              task ? `/tasks/${task.id}` : '/tasks',
              taskSchema,
              task ? 'PATCH' : 'POST',
              payload,
            );
            saved();
            close();
          });
        }}
      >
        <fieldset disabled={action.busy} className="form-fields">
          <label>
            Título
            <input
              required
              maxLength={200}
              value={values.title}
              onChange={(e) => field('title', e.target.value)}
              autoFocus
            />
          </label>
          <label>
            Descrição
            <textarea
              maxLength={5000}
              rows={3}
              value={values.description}
              onChange={(e) => field('description', e.target.value)}
            />
          </label>
          <div className="form-row">
            <label>
              Categoria
              <select
                value={values.categoryId}
                onChange={(e) => field('categoryId', e.target.value)}
              >
                <option value="">Sem categoria</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Prioridade
              <select
                value={values.priority}
                onChange={(e) => field('priority', e.target.value)}
              >
                <Options values={priorities} />
              </select>
            </label>
          </div>
          <div className="form-row">
            <label>
              Status
              <select
                value={values.status}
                onChange={(e) => field('status', e.target.value)}
              >
                <Options values={statuses} />
              </select>
            </label>
            <label>
              Duração (minutos)
              <input
                type="number"
                min={1}
                max={1440}
                required
                value={values.durationMinutes}
                onChange={(e) => field('durationMinutes', e.target.value)}
              />
            </label>
          </div>
          <p className="hint">
            Horários em {zone}. Deixe em branco para não definir.
          </p>
          <div className="form-row">
            <label>
              Início
              <input
                type="datetime-local"
                value={values.scheduledAt}
                onChange={(e) => field('scheduledAt', e.target.value)}
              />
            </label>
            <label>
              Prazo
              <input
                type="datetime-local"
                value={values.deadline}
                onChange={(e) => field('deadline', e.target.value)}
              />
            </label>
          </div>
          <label>
            Flexibilidade
            <select
              value={values.flexibility}
              onChange={(e) => field('flexibility', e.target.value)}
            >
              <option value="FLEXIBLE">Flexível</option>
              <option value="FIXED">Horário fixo</option>
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={values.canReschedule}
              onChange={(e) => field('canReschedule', e.target.checked)}
            />
            Permitir sugestões de reagendamento
          </label>
          <label>
            Observações
            <textarea
              rows={2}
              maxLength={2000}
              value={values.notes}
              onChange={(e) => field('notes', e.target.value)}
            />
          </label>
        </fieldset>
        <ErrorNotice message={action.error} />
        <footer>
          <button type="button" disabled={action.busy} onClick={close}>
            Cancelar
          </button>
          <button className="primary" disabled={action.busy}>
            {action.busy ? 'Salvando…' : 'Salvar tarefa'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
