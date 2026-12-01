import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Api, errorText, removed } from './api';
import type { Category, User } from './api';
import { Tasks } from './tasks';
import { Settings } from './settings';
import { ErrorNotice } from './ui';
import { Login } from './login';
import { Profile } from './profile';
import { Planning } from './planning';
import './style.css';

function App() {
  const [session, setSession] = useState<{
    token: string;
    user: User;
  } | null>(null);
  const [page, setPage] = useState('tasks');
  const [categories, setCategories] = useState<Category[]>([]);
  const [notice, setNotice] = useState('');
  const api = useMemo(
    () =>
      session
        ? new Api(session.token, () => {
            setSession(null);
            setCategories([]);
            setNotice('Sessão encerrada. Entre novamente.');
          })
        : null,
    [session],
  );
  if (!session || !api)
    return (
      <Login
        notice={notice}
        onSession={async (grant) => {
          new Intl.DateTimeFormat('pt-BR', { timeZone: grant.user.timezone });
          const client = new Api(grant.token, () => undefined);
          setCategories(await client.categories());
          setSession({ token: grant.token, user: grant.user });
          setNotice('');
        }}
      />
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
            aria-current={page === 'plan' ? 'page' : undefined}
            onClick={() => setPage('plan')}
          >
            Planejar
          </button>
          <button
            aria-current={page === 'settings' ? 'page' : undefined}
            onClick={() => setPage('settings')}
          >
            Preferências e categorias
          </button>
          <button
            aria-current={page === 'profile' ? 'page' : undefined}
            onClick={() => setPage('profile')}
          >
            Perfil
          </button>
        </nav>
        <div className="identity">
          <strong>{session.user.name}</strong>
          <span>{session.user.username ?? session.user.timezone}</span>
          <button
            onClick={() => {
              // The server forgets the session; leaving works even if that call fails.
              void api
                .request('/auth/logout', removed, 'POST')
                .catch(() => undefined);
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
        ) : page === 'plan' ? (
          <Planning
            api={api}
            categories={categories}
            zone={session.user.timezone}
          />
        ) : page === 'profile' ? (
          <Profile
            api={api}
            user={session.user}
            onSaved={(user) => setSession({ token: session.token, user })}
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
