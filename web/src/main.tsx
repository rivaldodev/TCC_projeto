import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Api, errorText, userSchema } from './api';
import type { Category, User } from './api';
import { Tasks } from './tasks';
import { Settings } from './settings';
import { ErrorNotice, useAction } from './ui';
import './style.css';

function App() {
  const [session, setSession] = useState<{
    token: string;
    user: User;
  } | null>(null);
  const [token, setToken] = useState('');
  const [page, setPage] = useState('tasks');
  const [categories, setCategories] = useState<Category[]>([]);
  const [notice, setNotice] = useState('');
  const action = useAction();
  const api = useMemo(
    () =>
      session
        ? new Api(session.token, () => {
            setSession(null);
            setCategories([]);
            setNotice('Acesso encerrado. Informe seu token novamente.');
          })
        : null,
    [session],
  );
  if (!session || !api)
    return (
      <main className="login">
        <p className="eyebrow">Gerenciamento pessoal</p>
        <h1>Acessar tarefas</h1>
        <p>
          Informe o token individual fornecido no provisionamento do seu
          usuário.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(async () => {
              const value = token.trim();
              const client = new Api(value, () => undefined);
              const user = await client.request('/me', userSchema);
              new Intl.DateTimeFormat('pt-BR', { timeZone: user.timezone });
              const items = await client.categories();
              setCategories(items);
              setSession({ token: value, user });
              setToken('');
              setNotice('');
            });
          }}
        >
          <label>
            Token de acesso
            <input
              type="password"
              autoComplete="off"
              required
              value={token}
              onChange={(event) => setToken(event.target.value)}
              disabled={action.busy}
            />
          </label>
          <ErrorNotice message={action.error || notice} />
          <button className="primary" disabled={action.busy}>
            {action.busy ? 'Verificando…' : 'Entrar'}
          </button>
        </form>
        <p className="hint">
          O token fica apenas na memória desta página. Ao recarregar ou sair,
          será necessário entrar novamente.
        </p>
      </main>
    );
  async function refreshCategories() {
    if (!api) return;
    try {
      setCategories(await api.categories());
      setNotice('');
    } catch (error) {
      setNotice(errorText(error));
      throw error;
    }
  }
  return (
    <div className="app">
      <aside>
        <div className="brand">Tarefas pessoais</div>
        <nav aria-label="Navegação principal">
          <button
            aria-current={page === 'tasks' ? 'page' : undefined}
            onClick={() => setPage('tasks')}
          >
            Tarefas
          </button>
          <button
            aria-current={page === 'settings' ? 'page' : undefined}
            onClick={() => setPage('settings')}
          >
            Preferências e categorias
          </button>
        </nav>
        <div className="identity">
          <strong>{session.user.name}</strong>
          <span>{session.user.timezone}</span>
          <button
            onClick={() => {
              setSession(null);
              setCategories([]);
              setPage('tasks');
            }}
          >
            Sair
          </button>
        </div>
      </aside>
      <main className="content">
        <ErrorNotice message={notice} />
        {page === 'tasks' ? (
          <Tasks
            api={api}
            categories={categories}
            zone={session.user.timezone}
          />
        ) : (
          <Settings
            api={api}
            categories={categories}
            refreshCategories={refreshCategories}
          />
        )}
      </main>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Elemento principal não encontrado.');
createRoot(root).render(<App />);
