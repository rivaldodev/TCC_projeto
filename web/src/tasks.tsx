import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Api, errorText, removed, taskSchema } from './api';
import type { Category, Task } from './api';
import { dayBoundary, showTime } from './time';
import {
  Confirm,
  ErrorNotice,
  Modal,
  Options,
  priorities,
  statuses,
  useAction,
} from './ui';
import { TaskEditor } from './task-editor';

export function Tasks({
  api,
  categories,
  zone,
}: {
  api: Api;
  categories: Category[];
  zone: string;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [offset, setOffset] = useState(0);
  const [filters, setFilters] = useState({
    status: '',
    priority: '',
    categoryId: '',
    from: '',
    to: '',
  });
  const [editor, setEditor] = useState<{ task: Task | null } | null>(null);
  const [detail, setDetail] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [reorganize, setReorganize] = useState<Task | null>(null);
  const action = useAction();
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    async function load() {
      const params = new URLSearchParams({
        limit: '50',
        offset: String(offset),
      });
      for (const key of ['status', 'priority', 'categoryId'] as const)
        if (filters[key]) params.set(key, filters[key]);
      if (filters.from) params.set('from', dayBoundary(filters.from, zone));
      if (filters.to) params.set('to', dayBoundary(filters.to, zone, true));
      if (filters.from && filters.to && filters.from > filters.to)
        throw new Error('A data final deve ser igual ou posterior à inicial.');
      return api.request(
        `/tasks?${params.toString()}`,
        z.object({ items: z.array(taskSchema) }),
      );
    }
    void load()
      .then((result) => {
        if (current) setTasks(result.items);
      })
      .catch((e: unknown) => {
        if (current) setError(errorText(e));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [api, filters, offset, revision, zone]);
  function filter(key: keyof typeof filters, value: string) {
    setOffset(0);
    setFilters((previous) => ({ ...previous, [key]: value }));
  }
  function category(id: string | null) {
    return categories.find((c) => c.id === id)?.name ?? 'Sem categoria';
  }
  async function complete(task: Task) {
    await api.request(`/tasks/${task.id}`, taskSchema, 'PATCH', {
      version: task.version,
      status: task.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED',
    });
    setDetail(null);
    refresh();
  }
  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Agenda pessoal</p>
          <h1>Tarefas</h1>
          <p className="muted">Organize o que precisa ser feito.</p>
        </div>
        <button className="primary" onClick={() => setEditor({ task: null })}>
          + Nova tarefa
        </button>
      </header>
      <section aria-label="Filtros" className="filters">
        <label>
          Status
          <select
            value={filters.status}
            onChange={(e) => filter('status', e.target.value)}
          >
            <option value="">Todos</option>
            <Options values={statuses} />
          </select>
        </label>
        <label>
          Prioridade
          <select
            value={filters.priority}
            onChange={(e) => filter('priority', e.target.value)}
          >
            <option value="">Todas</option>
            <Options values={priorities} />
          </select>
        </label>
        <label>
          Categoria
          <select
            value={filters.categoryId}
            onChange={(e) => filter('categoryId', e.target.value)}
          >
            <option value="">Todas</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          De
          <input
            type="date"
            value={filters.from}
            onChange={(e) => filter('from', e.target.value)}
          />
        </label>
        <label>
          Até
          <input
            type="date"
            value={filters.to}
            onChange={(e) => filter('to', e.target.value)}
          />
        </label>
      </section>
      <div className="list-meta">
        <span>
          {zone}
          {filters.from || filters.to
            ? ' · Apenas tarefas agendadas no período'
            : ''}
        </span>
        <button className="quiet" disabled={loading} onClick={refresh}>
          Atualizar
        </button>
      </div>
      <ErrorNotice message={error || action.error} />
      <section
        className="table-wrap"
        aria-label="Lista de tarefas"
        aria-busy={loading}
      >
        {loading ? (
          <p className="empty" role="status">
            Carregando tarefas…
          </p>
        ) : error ? (
          <p className="empty">Não foi possível exibir a lista.</p>
        ) : tasks.length === 0 ? (
          <div className="empty">
            <h2>Nenhuma tarefa encontrada</h2>
            <p>Crie uma tarefa ou ajuste os filtros.</p>
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Tarefa</th>
                <th>Status</th>
                <th>Prioridade</th>
                <th>Início</th>
                <th>Duração</th>
                <th>
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.id}>
                  <td>
                    <button
                      className="task-title"
                      onClick={() => setDetail(task)}
                    >
                      {task.title}
                    </button>
                    <span className="subtext">{category(task.categoryId)}</span>
                  </td>
                  <td>
                    <span className={`status ${task.status.toLowerCase()}`}>
                      {statuses[task.status]}
                    </span>
                  </td>
                  <td>{priorities[task.priority]}</td>
                  <td>{showTime(task.scheduledAt, zone)}</td>
                  <td>{task.durationMinutes} min</td>
                  <td>
                    <button
                      className="quiet"
                      disabled={action.busy}
                      aria-label={`${task.status === 'COMPLETED' ? 'Reabrir' : 'Concluir'} ${task.title}`}
                      onClick={() => void action.run(() => complete(task))}
                    >
                      {task.status === 'COMPLETED' ? 'Reabrir' : 'Concluir'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <div className="pagination">
        <span>
          {tasks.length && !loading
            ? `${offset + 1}–${offset + tasks.length}`
            : '0'}{' '}
          tarefas nesta página
        </span>
        <div>
          <button
            disabled={loading || offset === 0}
            onClick={() => setOffset((n) => Math.max(0, n - 50))}
          >
            Anterior
          </button>
          <button
            disabled={loading || !!error || tasks.length < 50}
            onClick={() => setOffset((n) => n + 50)}
          >
            Próxima
          </button>
        </div>
      </div>
      {editor && (
        <TaskEditor
          api={api}
          task={editor.task}
          categories={categories}
          zone={zone}
          saved={refresh}
          close={() => setEditor(null)}
        />
      )}
      {detail && (
        <Modal title="Detalhes da tarefa" close={() => setDetail(null)}>
          <h3 className="detail-title">{detail.title}</h3>
          <p className="preserve">{detail.description || 'Sem descrição.'}</p>
          <dl>
            <dt>Status</dt>
            <dd>{statuses[detail.status]}</dd>
            <dt>Prioridade</dt>
            <dd>{priorities[detail.priority]}</dd>
            <dt>Categoria</dt>
            <dd>{category(detail.categoryId)}</dd>
            <dt>Início</dt>
            <dd>{showTime(detail.scheduledAt, zone)}</dd>
            <dt>Término</dt>
            <dd>{showTime(detail.endsAt, zone)}</dd>
            <dt>Prazo</dt>
            <dd>{showTime(detail.deadline, zone)}</dd>
            <dt>Duração</dt>
            <dd>{detail.durationMinutes} minutos</dd>
            <dt>Flexibilidade</dt>
            <dd>
              {detail.flexibility === 'FIXED' ? 'Horário fixo' : 'Flexível'}
            </dd>
            <dt>Reagendamento</dt>
            <dd>
              {detail.canReschedule
                ? 'Sugestões permitidas'
                : 'Sugestões não permitidas'}
            </dd>
            <dt>Observações</dt>
            <dd className="preserve">{detail.notes || 'Nenhuma'}</dd>
          </dl>
          <p className="hint">Horários em {zone}</p>
          <button
            className="wide"
            onClick={() => {
              setReorganize(detail);
              setDetail(null);
            }}
          >
            Não consigo realizar esta tarefa
          </button>
          <footer>
            <button
              className="danger-text"
              onClick={() => {
                setDeleting(detail);
                setDetail(null);
              }}
            >
              Excluir
            </button>
            <button
              onClick={() => {
                setEditor({ task: detail });
                setDetail(null);
              }}
            >
              Editar tarefa
            </button>
          </footer>
        </Modal>
      )}
      {deleting && (
        <Confirm
          title="Excluir tarefa?"
          description={`“${deleting.title}” será removida da sua lista.`}
          close={() => setDeleting(null)}
          action={async () => {
            await api.request(
              `/tasks/${deleting.id}?version=${deleting.version}`,
              removed,
              'DELETE',
            );
            refresh();
          }}
        />
      )}
      {reorganize && (
        <Modal title="Reorganizar tarefa" close={() => setReorganize(null)}>
          <h3>{reorganize.title}</h3>
          <label>
            O que impede a realização?
            <textarea
              rows={4}
              maxLength={2000}
              placeholder="Descreva o impedimento e os horários disponíveis."
            />
          </label>
          <div className="notice">
            <strong>Reorganização ainda indisponível</strong>
            <p>
              A geração de recomendações estará disponível em uma próxima etapa.
              Este texto não será enviado nem salvo.
            </p>
            <p>Qualquer alteração sugerida dependerá da sua confirmação.</p>
          </div>
          <footer>
            <button
              onClick={() => {
                setEditor({ task: reorganize });
                setReorganize(null);
              }}
            >
              Editar tarefa manualmente
            </button>
            <button className="primary" disabled>
              Solicitar recomendação
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
