import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Edit3, KeyRound, RefreshCw, Search, Shield, Trash2, UserPlus, Users, X } from 'lucide-react';
import {
  getGetAdminOverviewQueryKey,
  getListAdminUsersQueryKey,
  useCreateAdminUser,
  useDeleteAdminUser,
  useGetAdminAccess,
  useListAdminUsers,
  useResetAdminUserPassword,
  useUpdateAdminUser,
  type AcademyRole,
  type AdminUser,
} from '@workspace/api-client-react';
import { AdminPage, formatAdminDate } from '@/components/admin-shell';
import { apiErrorMessage, useSession } from '@/lib/auth';

const ROLE_LABELS: Record<AcademyRole, string> = {
  academy_admin: 'Administrador',
  course_staff: 'Equipa de cursos',
  room_staff: 'Equipa de salas',
};
const ROLE_HINTS: Record<AcademyRole, string> = {
  academy_admin: 'Acesso total ao painel',
  course_staff: 'Gere inscrições em cursos',
  room_staff: 'Gere reservas e agenda das salas',
};
const ALL_ROLES = Object.keys(ROLE_LABELS) as AcademyRole[];

function fullName(user: Pick<AdminUser, 'firstName' | 'lastName'>) {
  return [user.firstName, user.lastName].filter(Boolean).join(' ') || '—';
}

function PasswordNotice({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(password); setCopied(true); } catch { setCopied(false); }
  };
  return <div className="admin-alert success" role="status" style={{ alignItems: 'flex-start' }}>
    <KeyRound size={16} />
    <div style={{ flex: 1 }}>
      <strong>Palavra-passe temporária de {email}</strong>
      <p>Entregue-a à pessoa por um canal seguro. Só é mostrada agora; a pessoa pode alterá-la em «Minha conta».</p>
      <p style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
        <code style={{ padding: '6px 10px', background: '#fff', border: '1px solid #cfe5d4', fontSize: 13, letterSpacing: '.04em' }} data-testid="text-temp-password">{password}</code>
        <button type="button" className="admin-icon-button" onClick={copy} aria-label="Copiar palavra-passe" title="Copiar">{copied ? <Check size={14} /> : <Copy size={14} />}</button>
      </p>
    </div>
    <button type="button" className="admin-icon-button" onClick={onClose} aria-label="Fechar aviso"><X size={14} /></button>
  </div>;
}

function RoleChecks({ roles, onChange, canGrantAdmin, disabledRoles = [] }: { roles: AcademyRole[]; onChange: (roles: AcademyRole[]) => void; canGrantAdmin: boolean; disabledRoles?: AcademyRole[] }) {
  return <fieldset className="wide" style={{ border: 0, padding: 0, margin: 0 }}>
    <legend className="admin-field" style={{ marginBottom: 8 }}><span>Papéis</span></legend>
    <div className="admin-checks" style={{ display: 'grid', gap: 8 }}>
      {ALL_ROLES.map(role => {
        const locked = disabledRoles.includes(role) || role === 'academy_admin' && !canGrantAdmin;
        return <label className="admin-check" key={role} title={locked && role === 'academy_admin' ? 'Só o proprietário pode alterar este papel' : undefined}>
          <input type="checkbox" checked={roles.includes(role)} disabled={locked} onChange={e => onChange(e.target.checked ? [...roles, role] : roles.filter(r => r !== role))} />
          {ROLE_LABELS[role]} <small style={{ color: '#8a7e7a' }}>· {ROLE_HINTS[role]}</small>
        </label>;
      })}
    </div>
    <small style={{ color: '#8a7e7a', fontSize: 10 }}>Sem papéis, a conta é de aluno: só acede à área pessoal.</small>
  </fieldset>;
}

function CreateUserDialog({ isOwner, onClose, onCreated }: { isOwner: boolean; onClose: () => void; onCreated: (email: string, password: string) => void }) {
  const client = useQueryClient();
  const create = useCreateAdminUser();
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '' });
  const [roles, setRoles] = useState<AcademyRole[]>([]);
  const [error, setError] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault(); setError('');
    create.mutate({ data: { firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim(), roles } }, {
      onSuccess: (result) => {
        client.invalidateQueries({ queryKey: getListAdminUsersQueryKey() });
        client.invalidateQueries({ queryKey: getGetAdminOverviewQueryKey() });
        onCreated(result.user.email, result.temporaryPassword);
      },
      onError: e => setError(apiErrorMessage(e, 'Não foi possível criar a conta.')),
    });
  };
  return <div className="admin-dialog-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><section className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="create-user-title">
    <header className="admin-dialog-head"><div><h2 id="create-user-title">Nova conta</h2><p>É gerada uma palavra-passe temporária para entregar à pessoa.</p></div><button type="button" className="admin-icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button></header>
    <form className="admin-dialog-body" onSubmit={submit}><div className="admin-form-grid">
      <label className="admin-field"><span>Nome</span><input required maxLength={100} value={form.firstName} onChange={e => setForm(f => ({ ...f, firstName: e.target.value }))} /></label>
      <label className="admin-field"><span>Apelido</span><input required maxLength={100} value={form.lastName} onChange={e => setForm(f => ({ ...f, lastName: e.target.value }))} /></label>
      <label className="admin-field wide"><span>E-mail</span><input type="email" required maxLength={320} value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="nome@exemplo.co.ao" /></label>
      <RoleChecks roles={roles} onChange={setRoles} canGrantAdmin={isOwner} />
    </div>{error && <div className="admin-alert" role="alert"><X size={15} />{error}</div>}
    <div className="admin-form-actions"><button type="button" className="admin-button ghost" onClick={onClose}>Cancelar</button><button type="submit" className="admin-button" disabled={create.isPending}>{create.isPending ? 'A criar…' : 'Criar conta'}</button></div></form>
  </section></div>;
}

function EditUserDialog({ user, isOwner, isSelf, onClose, onSaved }: { user: AdminUser; isOwner: boolean; isSelf: boolean; onClose: () => void; onSaved: () => void }) {
  const client = useQueryClient();
  const update = useUpdateAdminUser();
  const [form, setForm] = useState({ firstName: user.firstName ?? '', lastName: user.lastName ?? '', emailVerified: user.emailVerified, disabled: user.disabled });
  const [roles, setRoles] = useState<AcademyRole[]>(user.roles);
  const [error, setError] = useState('');
  const lockAdmin = !isOwner || isSelf || user.isOwner;
  const submit = (event: FormEvent) => {
    event.preventDefault(); setError('');
    update.mutate({ userId: user.id, data: { firstName: form.firstName.trim(), lastName: form.lastName.trim(), roles, emailVerified: form.emailVerified, disabled: form.disabled } }, {
      onSuccess: () => { client.invalidateQueries({ queryKey: getListAdminUsersQueryKey() }); onSaved(); },
      onError: e => setError(apiErrorMessage(e, 'Não foi possível guardar.')),
    });
  };
  return <div className="admin-dialog-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><section className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-user-title">
    <header className="admin-dialog-head"><div><h2 id="edit-user-title">Editar conta</h2><p>{user.email}</p></div><button type="button" className="admin-icon-button" onClick={onClose} aria-label="Fechar"><X size={16} /></button></header>
    <form className="admin-dialog-body" onSubmit={submit}><div className="admin-form-grid">
      <label className="admin-field"><span>Nome</span><input required maxLength={100} value={form.firstName} onChange={e => setForm(f => ({ ...f, firstName: e.target.value }))} /></label>
      <label className="admin-field"><span>Apelido</span><input required maxLength={100} value={form.lastName} onChange={e => setForm(f => ({ ...f, lastName: e.target.value }))} /></label>
      <RoleChecks roles={roles} onChange={setRoles} canGrantAdmin={!lockAdmin} />
      <div className="wide admin-checks">
        <label className="admin-check"><input type="checkbox" checked={form.emailVerified} onChange={e => setForm(f => ({ ...f, emailVerified: e.target.checked }))} /> E-mail confirmado</label>
        <label className="admin-check"><input type="checkbox" checked={form.disabled} disabled={isSelf || user.isOwner} onChange={e => setForm(f => ({ ...f, disabled: e.target.checked }))} /> Conta desactivada (não consegue entrar)</label>
      </div>
    </div>{error && <div className="admin-alert" role="alert"><X size={15} />{error}</div>}
    <div className="admin-form-actions"><button type="button" className="admin-button ghost" onClick={onClose}>Cancelar</button><button type="submit" className="admin-button" disabled={update.isPending}>{update.isPending ? 'A guardar…' : 'Guardar alterações'}</button></div></form>
  </section></div>;
}

function UsersContent() {
  const client = useQueryClient();
  const { user: me } = useSession();
  const access = useGetAdminAccess();
  const isOwner = Boolean(access.data?.isOwner);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'team' | 'students' | 'disabled'>('all');
  const params = useMemo(() => search.trim() ? { search: search.trim() } : {}, [search]);
  const query = useListAdminUsers(params, { query: { queryKey: getListAdminUsersQueryKey(params), retry: 1 } });
  const reset = useResetAdminUserPassword();
  const remove = useDeleteAdminUser();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [password, setPassword] = useState<{ email: string; password: string } | null>(null);

  const rows = (query.data ?? []).filter(user =>
    filter === 'all' ? true
    : filter === 'team' ? user.isOwner || user.roles.length > 0
    : filter === 'students' ? !user.isOwner && user.roles.length === 0
    : user.disabled);
  const counts = {
    all: query.data?.length ?? 0,
    team: query.data?.filter(u => u.isOwner || u.roles.length > 0).length ?? 0,
    students: query.data?.filter(u => !u.isOwner && u.roles.length === 0).length ?? 0,
    disabled: query.data?.filter(u => u.disabled).length ?? 0,
  };
  const canManage = (user: AdminUser) => isOwner || user.id === me?.id || !(user.isOwner || user.roles.includes('academy_admin'));

  const resetPassword = (user: AdminUser) => {
    if (!window.confirm(`Gerar uma nova palavra-passe para ${user.email}? A actual deixa de funcionar e as sessões abertas são terminadas.`)) return;
    setError(''); setNotice('');
    reset.mutate({ userId: user.id }, {
      onSuccess: result => setPassword({ email: result.user.email, password: result.temporaryPassword }),
      onError: e => setError(apiErrorMessage(e, 'Não foi possível redefinir a palavra-passe.')),
    });
  };
  const deleteUser = (user: AdminUser) => {
    if (!window.confirm(`Apagar a conta ${user.email}? Esta acção não pode ser desfeita. As inscrições e reservas já feitas mantêm-se.`)) return;
    setError(''); setNotice('');
    remove.mutate({ userId: user.id }, {
      onSuccess: () => { client.invalidateQueries({ queryKey: getListAdminUsersQueryKey() }); client.invalidateQueries({ queryKey: getGetAdminOverviewQueryKey() }); setNotice('Conta apagada.'); },
      onError: e => setError(apiErrorMessage(e, 'Não foi possível apagar a conta.')),
    });
  };

  return <AdminPage title="Utilizadores e acessos">
    <div className="admin-heading"><div><p className="admin-kicker">SEGURANÇA · CONTAS</p><h1>Utilizadores e acessos</h1><p>Contas de alunos e da equipa. Crie contas, atribua papéis, desactive acessos e redefina palavras-passe.</p></div><button className="admin-button" type="button" onClick={() => setCreating(true)} data-testid="button-new-user"><UserPlus size={15} /> Nova conta</button></div>
    {password && <PasswordNotice email={password.email} password={password.password} onClose={() => setPassword(null)} />}
    {notice && <div className="admin-alert success" role="status"><Check size={16} />{notice}</div>}
    {error && <div className="admin-alert" role="alert"><X size={16} />{error}</div>}
    <div className="admin-toolbar">
      <label className="admin-search"><Search size={16} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Pesquisar por nome ou e-mail" aria-label="Pesquisar utilizadores" /></label>
      <div className="admin-row-actions" role="group" aria-label="Filtrar contas">
        {([['all', 'Todas'], ['team', 'Equipa'], ['students', 'Alunos'], ['disabled', 'Desactivadas']] as const).map(([key, label]) =>
          <button key={key} type="button" className={`admin-badge ${filter === key ? 'good' : ''}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} · {counts[key]}</button>)}
      </div>
    </div>
    <section className="admin-section"><div className="admin-section-head"><div><h2>Contas</h2><p>O proprietário é o único que pode conceder ou retirar o papel de administrador.</p></div>{query.isError && <button type="button" className="admin-button secondary" onClick={() => query.refetch()}><RefreshCw size={14} /> Tentar novamente</button>}</div>
      {query.isLoading ? <div className="admin-section-body"><div className="admin-skeleton" /><div className="admin-skeleton" /></div>
      : query.isError ? <div className="admin-state" role="alert"><X size={20} /><strong>Não foi possível carregar as contas.</strong><p>Verifique a ligação e tente novamente.</p></div>
      : rows.length === 0 ? <div className="admin-empty"><Users size={23} /><strong>{search ? 'Sem resultados para esta pesquisa.' : 'Nenhuma conta neste filtro.'}</strong><p>Crie uma conta com o botão «Nova conta».</p></div>
      : <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Pessoa</th><th>Papéis</th><th>Estado</th><th>Último acesso</th><th>Criada</th><th>Acções</th></tr></thead><tbody>
        {rows.map(user => <tr key={user.id} data-testid={`row-user-${user.email}`}>
          <td><span><strong>{fullName(user)}{user.id === me?.id ? ' (você)' : ''}</strong><small>{user.email}</small></span></td>
          <td><div className="admin-row-actions">{user.isOwner && <span className="admin-badge red"><Shield size={11} /> Proprietário</span>}{user.roles.filter(r => !(user.isOwner && r === 'academy_admin')).map(r => <span className="admin-badge" key={r}>{ROLE_LABELS[r]}</span>)}{!user.isOwner && user.roles.length === 0 && <span className="admin-badge">Aluno</span>}</div></td>
          <td><div className="admin-row-actions">{user.disabled ? <span className="admin-badge red">Desactivada</span> : <span className="admin-badge good">Activa</span>}{!user.emailVerified && <span className="admin-badge warn">E-mail por confirmar</span>}</div></td>
          <td>{user.lastSignInAt ? formatAdminDate(user.lastSignInAt) : 'Nunca'}</td>
          <td>{formatAdminDate(user.createdAt)}</td>
          <td>{canManage(user) ? <div className="admin-row-actions">
            <button type="button" className="admin-icon-button" title="Editar" aria-label={`Editar ${user.email}`} onClick={() => { setNotice(''); setEditing(user); }}><Edit3 size={14} /></button>
            <button type="button" className="admin-icon-button" title="Nova palavra-passe" aria-label={`Redefinir palavra-passe de ${user.email}`} onClick={() => resetPassword(user)} disabled={reset.isPending}><KeyRound size={14} /></button>
            {!user.isOwner && user.id !== me?.id && <button type="button" className="admin-icon-button" title="Apagar conta" aria-label={`Apagar ${user.email}`} onClick={() => deleteUser(user)} disabled={remove.isPending}><Trash2 size={14} /></button>}
          </div> : <small style={{ color: '#8a7e7a' }}>Só o proprietário</small>}</td>
        </tr>)}
      </tbody></table></div>}
    </section>
    {creating && <CreateUserDialog isOwner={isOwner} onClose={() => setCreating(false)} onCreated={(email, pw) => { setCreating(false); setPassword({ email, password: pw }); }} />}
    {editing && <EditUserDialog user={editing} isOwner={isOwner} isSelf={editing.id === me?.id} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setNotice('Conta actualizada.'); }} />}
  </AdminPage>;
}

export default function StaffUsersPage() { return <UsersContent />; }
