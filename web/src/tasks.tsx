import { useEffect, useState } from 'react';
import type { DragEvent } from 'react';
import { z } from 'zod';
import { Api, errorText, removed, taskSchema } from './api';
import type { Category, Task } from './api';
import { dayBoundary, showShortTime, showTime } from './time';
import {
  Confirm,
  ErrorNotice,
  Modal,
  Skeleton,
  Options,
  priorities,
  statuses,
  useAction,
  useFitRows,
} from './ui';

type Status = Task['status'];
const columns: Status[] = ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
/** Tarefas buscadas por vez; o quadro as distribui pelas colunas. */
const batch = 100;
import { TaskEditor } from './task-editor';
import { Reorganization } from './reorganization';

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
    priority: '',
    categoryId: '',
    from: '',
    to: '',
  });
  const [editor, setEditor] = useState<{ task: Task | null } | null>(null);
  const [detail, setDetail] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [reorganize, setReorganize] = useState<Task | null>(null);
  const [pages, setPages] = useState<Partial<Record<Status, number>>>({});
  const [dragging, setDragging] = useState<Task | null>(null);
  const [target, setTarget] = useState<Status | null>(null);
  const action = useAction();
  const fit = useFitRows(112, 104);
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    async function load() {
      const params = new URLSearchParams({
        limit: String(batch),
        offset: String(offset),
      });
      for (const key of ['priority', 'categoryId'] as const)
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
  async function move(task: Task, status: Status) {
    if (task.status === status) return;
    await api.request(`/tasks/${task.id}`, taskSchema, 'PATCH', {
      version: task.version,
      status,
    });
    refresh();
  }
  function drop(event: DragEvent, status: Status) {
    event.preventDefault();
    const task = dragging;
    setDragging(null);
    setTarget(null);
    if (task) void action.run(() => move(task, status));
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
      <div className="board" ref={fit.area} aria-busy={loading}>
        {columns.map((status) => {
          const cards = tasks.filter((task) => task.status === status);
          const size = fit.rows || cards.length || 1;
          const last = Math.max(0, Math.ceil(cards.length / size) - 1);
          const page = Math.min(pages[status] ?? 0, last);
          const turn = (to: number) =>
            setPages((current) => ({ ...current, [status]: to }));
          return (
            <section
              key={status}
              className={target === status ? 'column target' : 'column'}
              aria-label={statuses[status]}
              onDragOver={(event) => {
                if (!dragging) return;
                event.preventDefault();
                setTarget(status);
              }}
              onDrop={(event) => drop(event, status)}
            >
              <header>
                <span className={`status ${status.toLowerCase()}`}>
                  {statuses[status]}
                </span>
                <span className="count">{loading ? '–' : cards.length}</span>
              </header>
              {loading ? (
                <Skeleton label="Carregando tarefas…" rows={2} />
              ) : cards.length === 0 ? (
                <p className="column-empty">
                  {error ? 'Não foi possível exibir.' : 'Nenhuma tarefa.'}
                </p>
              ) : (
                <ul>
                  {cards.slice(page * size, page * size + size).map((task) => (
                    <li
                      key={task.id}
                      className="card"
                      draggable={!action.busy}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', task.id);
                        setDragging(task);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setTarget(null);
                      }}
                    >
                      <button
                        className="task-title"
                        onClick={() => setDetail(task)}
                      >
                        {task.title}
                      </button>
                      <span className="subtext">
                        {category(task.categoryId)} ·{' '}
                        {priorities[task.priority]}
                      </span>
                      <div className="card-foot">
                        <span>
                          {showShortTime(task.scheduledAt, zone)} ·{' '}
                          {task.durationMinutes} min
                        </span>
                        {status !== 'CANCELLED' && (
                          <button
                            className="quiet"
                            disabled={action.busy}
                            aria-label={`${status === 'COMPLETED' ? 'Reabrir' : 'Concluir'} ${task.title}`}
                            onClick={() =>
                              void action.run(() => complete(task))
                            }
                          >
                            {status === 'COMPLETED' ? 'Reabrir' : 'Concluir'}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {last > 0 && (
                <footer className="column-pages">
                  <button
                    className="quiet"
                    aria-label={`Página anterior de ${statuses[status]}`}
                    disabled={page === 0}
                    onClick={() => turn(page - 1)}
                  >
                    ‹
                  </button>
                  <span>
                    {page + 1} / {last + 1}
                  </span>
                  <button
                    className="quiet"
                    aria-label={`Próxima página de ${statuses[status]}`}
                    disabled={page === last}
                    onClick={() => turn(page + 1)}
                  >
                    ›
                  </button>
                </footer>
              )}
            </section>
          );
        })}
      </div>
      {(offset > 0 || tasks.length === batch) && (
        <div className="pagination">
          <span>
            Tarefas {offset + 1}–{offset + tasks.length}
          </span>
          <div>
            <button
              disabled={loading || offset === 0}
              onClick={() => setOffset((n) => Math.max(0, n - batch))}
            >
              Anteriores
            </button>
            <button
              disabled={loading || !!error || tasks.length < batch}
              onClick={() => setOffset((n) => n + batch)}
            >
              Próximas
            </button>
          </div>
        </div>
      )}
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
        <Reorganization
          api={api}
          task={reorganize}
          zone={zone}
          close={() => setReorganize(null)}
          saved={refresh}
        />
      )}
    </>
  );
}
