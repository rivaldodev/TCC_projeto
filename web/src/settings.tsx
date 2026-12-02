import { useEffect, useState } from 'react';
import { z } from 'zod';
import {
  Api,
  categorySchema,
  errorText,
  preferenceSchema,
  removed,
} from './api';
import type { Category, Preference } from './api';
import {
  Confirm,
  ErrorNotice,
  Modal,
  Skeleton,
  preferenceTypes,
  useAction,
} from './ui';
import { PreferenceEditor } from './preference-editor';
import { minuteTime } from './time';

export function Settings({
  api,
  categories,
  refreshCategories,
}: {
  api: Api;
  categories: Category[];
  refreshCategories: () => Promise<void>;
}) {
  const [preferences, setPreferences] = useState<Preference[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<{ value: Preference | null } | null>(
    null,
  );
  const [categoryEditor, setCategoryEditor] = useState<{
    value: Category | null;
  } | null>(null);
  const [deleting, setDeleting] = useState<{
    kind: 'categories' | 'preferences';
    id: string;
    name: string;
  } | null>(null);
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    async function load() {
      const items: Preference[] = [];
      for (let offset = 0; offset <= 100000; offset += 100) {
        const page = await api.request(
          `/preferences?limit=100&offset=${offset}`,
          z.object({ items: z.array(preferenceSchema) }),
        );
        items.push(...page.items);
        if (page.items.length < 100) return items;
      }
      throw new Error('Há preferências demais para carregar.');
    }
    void load()
      .then((items) => {
        if (current) setPreferences(items);
      })
      .catch((cause: unknown) => {
        if (current) setError(errorText(cause));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [api, revision]);
  const [tab, setTab] = useState<'preferences' | 'categories'>('preferences');
  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Configurações</p>
          <h1>Preferências e categorias</h1>
          <p className="muted">
            Defina as restrições da sua rotina e organize as tarefas.
          </p>
        </div>
      </header>
      <div className="section-head">
        <div className="tabs" role="tablist" aria-label="Seções">
          <button
            role="tab"
            id="tab-preferences"
            aria-selected={tab === 'preferences'}
            aria-controls="panel-preferences"
            onClick={() => setTab('preferences')}
          >
            Preferências
            <span className="count">{loading ? '–' : preferences.length}</span>
          </button>
          <button
            role="tab"
            id="tab-categories"
            aria-selected={tab === 'categories'}
            aria-controls="panel-categories"
            onClick={() => setTab('categories')}
          >
            Categorias
            <span className="count">{categories.length}</span>
          </button>
        </div>
        {tab === 'preferences' ? (
          <div>
            <button disabled={loading} onClick={refresh}>
              Atualizar
            </button>
            <button
              className="primary"
              onClick={() => setEditor({ value: null })}
            >
              Nova preferência
            </button>
          </div>
        ) : (
          <button
            className="primary"
            onClick={() => setCategoryEditor({ value: null })}
          >
            Nova categoria
          </button>
        )}
      </div>
      <section
        className="fit"
        role="tabpanel"
        id="panel-preferences"
        aria-labelledby="tab-preferences"
        hidden={tab !== 'preferences'}
      >
        <p className="hint">
          As preferências são armazenadas. Serão consideradas quando o motor de
          recomendações estiver disponível.
        </p>
        <ErrorNotice message={error} />
        {loading ? (
          <Skeleton label="Carregando preferências…" rows={3} />
        ) : error ? (
          <p>Não foi possível carregar as preferências.</p>
        ) : preferences.length === 0 ? (
          <p className="empty">Nenhuma preferência cadastrada.</p>
        ) : (
          <ul className="settings-list">
            {preferences.map((preference) => (
              <li key={preference.id}>
                <div>
                  <strong>{preferenceTypes[preference.type]}</strong>
                  <p>
                    {preference.categoryId
                      ? (categories.find(
                          (category) => category.id === preference.categoryId,
                        )?.name ?? 'Categoria indisponível')
                      : 'Todas as categorias'}{' '}
                    · {preference.enabled ? 'Ativa' : 'Desativada'}
                  </p>
                  <p className="preserve">{describePreference(preference)}</p>
                </div>
                <div>
                  <button onClick={() => setEditor({ value: preference })}>
                    Editar
                  </button>
                  <button
                    className="danger-text"
                    onClick={() =>
                      setDeleting({
                        kind: 'preferences',
                        id: preference.id,
                        name: preferenceTypes[preference.type],
                      })
                    }
                  >
                    Excluir
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section
        className="fit"
        role="tabpanel"
        id="panel-categories"
        aria-labelledby="tab-categories"
        hidden={tab !== 'categories'}
      >
        {categories.length === 0 ? (
          <p className="empty">Nenhuma categoria cadastrada.</p>
        ) : (
          <ul className="settings-list">
            {categories.map((category) => (
              <li key={category.id}>
                <strong>{category.name}</strong>
                <div>
                  <button
                    onClick={() => setCategoryEditor({ value: category })}
                  >
                    Editar
                  </button>
                  <button
                    className="danger-text"
                    onClick={() =>
                      setDeleting({
                        kind: 'categories',
                        id: category.id,
                        name: category.name,
                      })
                    }
                  >
                    Excluir
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {editor && (
        <PreferenceEditor
          api={api}
          value={editor.value}
          categories={categories}
          close={() => setEditor(null)}
          saved={refresh}
        />
      )}
      {categoryEditor && (
        <CategoryEditor
          api={api}
          value={categoryEditor.value}
          close={() => setCategoryEditor(null)}
          saved={refreshCategories}
        />
      )}{' '}
      {deleting && (
        <Confirm
          title="Excluir registro?"
          description={`Excluir “${deleting.name}”? Categorias em uso não podem ser excluídas.`}
          close={() => setDeleting(null)}
          action={async () => {
            await api.request(
              `/${deleting.kind}/${deleting.id}`,
              removed,
              'DELETE',
            );
            if (deleting.kind === 'categories') await refreshCategories();
            else refresh();
          }}
        />
      )}
    </>
  );
}

function describePreference(value: Preference) {
  if (value.startMinute !== null && value.endMinute !== null)
    return `${value.daysOfWeek.map((day) => ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][day]).join(', ')} · ${minuteTime(value.startMinute)}–${minuteTime(value.endMinute)}`;
  if (value.minimumGapMinutes !== null)
    return `Intervalo mínimo de ${value.minimumGapMinutes} minutos`;
  return value.constraintText ?? '';
}

function CategoryEditor({
  api,
  value,
  close,
  saved,
}: {
  api: Api;
  value: Category | null;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const [name, setName] = useState(value?.name ?? '');
  const action = useAction();
  return (
    <Modal
      title={value ? 'Editar categoria' : 'Nova categoria'}
      close={() => {
        if (!action.busy) close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            await api.request(
              value ? `/categories/${value.id}` : '/categories',
              categorySchema,
              value ? 'PATCH' : 'POST',
              { name },
            );
            await saved();
            close();
          });
        }}
      >
        <label>
          Nome
          <input
            autoFocus
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={action.busy}
          />
        </label>
        <ErrorNotice message={action.error} />
        <footer>
          <button type="button" disabled={action.busy} onClick={close}>
            Cancelar
          </button>
          <button className="primary" disabled={action.busy}>
            {action.busy ? 'Salvando…' : 'Salvar categoria'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
