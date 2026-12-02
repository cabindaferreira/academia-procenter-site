import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Download, Mail, MailPlus, RefreshCw, RotateCcw, Search, Trash2, UserMinus, X } from 'lucide-react';
import {
  getGetAdminOverviewQueryKey,
  getListAdminSubscribersQueryKey,
  useCreateAdminSubscriber,
  useDeleteAdminSubscriber,
  useListAdminSubscribers,
  useUpdateAdminSubscriber,
  type AdminSubscriber,
  type ListAdminSubscribersStatus,
} from '@workspace/api-client-react';
import { AdminPage, formatAdminDate } from '@/components/admin-shell';
import { apiErrorMessage } from '@/lib/auth';

function csvCell(value: string) {
  return /[",\n;]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function exportCsv(rows: AdminSubscriber[]) {
  const header = ['email', 'estado', 'subscrito_em', 'anulado_em'];
  const lines = rows.map(row => [row.email, row.active ? 'activo' : 'anulado', row.createdAt, row.unsubscribedAt ?? ''].map(csvCell).join(','));
  const blob = new Blob(['﻿' + [header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `subscritores-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function SubscribersContent() {
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<ListAdminSubscribersStatus>('active');
  const params = useMemo(() => ({ status, ...(search.trim() ? { search: search.trim() } : {}) }), [search, status]);
  const query = useListAdminSubscribers(params, { query: { queryKey: getListAdminSubscribersQueryKey(params), retry: 1 } });
  const create = useCreateAdminSubscriber();
  const update = useUpdateAdminSubscriber();
  const remove = useDeleteAdminSubscriber();
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const rows = query.data ?? [];

  const refresh = () => {
    client.invalidateQueries({ queryKey: getListAdminSubscribersQueryKey() });
    client.invalidateQueries({ queryKey: getGetAdminOverviewQueryKey() });
  };
  const add = (event: FormEvent) => {
    event.preventDefault(); setError(''); setNotice('');
    create.mutate({ data: { email: email.trim() } }, {
      onSuccess: () => { setEmail(''); refresh(); setNotice('Subscritor adicionado.'); },
      onError: e => setError(apiErrorMessage(e, 'Não foi possível adicionar o subscritor.')),
    });
  };
  const setActive = (row: AdminSubscriber, active: boolean) => {
    setError(''); setNotice('');
    update.mutate({ id: row.id, data: { active } }, {
      onSuccess: () => { refresh(); setNotice(active ? 'Subscrição reactivada.' : 'Subscrição anulada.'); },
      onError: e => setError(apiErrorMessage(e, 'Não foi possível actualizar.')),
    });
  };
  const deleteRow = (row: AdminSubscriber) => {
    if (!window.confirm(`Apagar ${row.email} da lista? O registo é eliminado por completo.`)) return;
    setError(''); setNotice('');
    remove.mutate({ id: row.id }, {
      onSuccess: () => { refresh(); setNotice('Registo apagado.'); },
      onError: e => setError(apiErrorMessage(e, 'Não foi possível apagar.')),
    });
  };

  return <AdminPage title="Subscritores">
    <div className="admin-heading"><div><p className="admin-kicker">COMUNICAÇÃO · NEWSLETTER</p><h1>Subscritores da newsletter</h1><p>Pessoas que pediram para receber novidades da Academia. Envie campanhas apenas para os subscritores activos.</p></div><button className="admin-button secondary" type="button" onClick={() => exportCsv(rows)} disabled={!rows.length} data-testid="button-export-subscribers"><Download size={15} /> Exportar CSV</button></div>
    {notice && <div className="admin-alert success" role="status"><Check size={16} />{notice}</div>}
    {error && <div className="admin-alert" role="alert"><X size={16} />{error}</div>}
    <section className="admin-section"><div className="admin-section-head"><div><h2>Adicionar manualmente</h2><p>Use apenas com o consentimento da pessoa.</p></div></div>
      <div className="admin-section-body"><form onSubmit={add} style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', maxWidth: 680 }}>
        <label className="admin-field" style={{ flex: 1, minWidth: 220 }}><span>E-mail</span><input type="email" required maxLength={320} value={email} onChange={e => setEmail(e.target.value)} placeholder="nome@exemplo.co.ao" /></label>
        <button className="admin-button" type="submit" disabled={create.isPending}><MailPlus size={15} /> {create.isPending ? 'A adicionar…' : 'Adicionar'}</button>
      </form></div>
    </section>
    <div className="admin-toolbar">
      <label className="admin-search"><Search size={16} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Pesquisar e-mail" aria-label="Pesquisar subscritores" /></label>
      <div className="admin-row-actions" role="group" aria-label="Filtrar por estado">
        {([['active', 'Activos'], ['unsubscribed', 'Anulados'], ['all', 'Todos']] as const).map(([key, label]) =>
          <button key={key} type="button" className={`admin-badge ${status === key ? 'good' : ''}`} aria-pressed={status === key} onClick={() => setStatus(key)}>{label}</button>)}
      </div>
      <span className="admin-badge">{query.isLoading ? 'A carregar…' : `${rows.length} registos`}</span>
    </div>
    <section className="admin-section"><div className="admin-section-head"><div><h2>Lista</h2><p>Anular mantém o registo para que a pessoa não volte a receber e-mails; apagar elimina-o.</p></div>{query.isError && <button type="button" className="admin-button secondary" onClick={() => query.refetch()}><RefreshCw size={14} /> Tentar novamente</button>}</div>
      {query.isLoading ? <div className="admin-section-body"><div className="admin-skeleton" /><div className="admin-skeleton" /></div>
      : query.isError ? <div className="admin-state" role="alert"><X size={20} /><strong>Não foi possível carregar os subscritores.</strong></div>
      : rows.length === 0 ? <div className="admin-empty"><Mail size={23} /><strong>{search ? 'Sem resultados.' : 'Ainda não há subscritores neste filtro.'}</strong><p>As subscrições feitas no site aparecem aqui.</p></div>
      : <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>E-mail</th><th>Estado</th><th>Subscrito em</th><th>Confirmação enviada</th><th>Acções</th></tr></thead><tbody>
        {rows.map(row => <tr key={row.id} data-testid={`row-subscriber-${row.email}`}>
          <td><strong>{row.email}</strong></td>
          <td>{row.active ? <span className="admin-badge good">Activo</span> : <span className="admin-badge red">Anulado {row.unsubscribedAt ? `· ${formatAdminDate(row.unsubscribedAt)}` : ''}</span>}</td>
          <td>{formatAdminDate(row.createdAt)}</td>
          <td>{row.confirmationSentAt ? formatAdminDate(row.confirmationSentAt) : '—'}</td>
          <td><div className="admin-row-actions">
            {row.active
              ? <button type="button" className="admin-icon-button" title="Anular subscrição" aria-label={`Anular ${row.email}`} onClick={() => setActive(row, false)} disabled={update.isPending}><UserMinus size={14} /></button>
              : <button type="button" className="admin-icon-button" title="Reactivar" aria-label={`Reactivar ${row.email}`} onClick={() => setActive(row, true)} disabled={update.isPending}><RotateCcw size={14} /></button>}
            <button type="button" className="admin-icon-button" title="Apagar" aria-label={`Apagar ${row.email}`} onClick={() => deleteRow(row)} disabled={remove.isPending}><Trash2 size={14} /></button>
          </div></td>
        </tr>)}
      </tbody></table></div>}
    </section>
  </AdminPage>;
}

export default function StaffSubscribersPage() { return <SubscribersContent />; }
