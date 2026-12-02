import { useState, type FormEvent } from 'react';
import { Link, Redirect, useLocation } from 'wouter';
import { AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { apiErrorMessage, useSession } from '@/lib/auth';
import './auth.css';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function safeRedirect(): string | null {
  const target = new URLSearchParams(window.location.search).get('redirect');
  return target && target.startsWith('/') && !target.startsWith('//') ? target : null;
}

function PasswordInput({ id, value, onChange, autoComplete, minLength }: { id: string; value: string; onChange: (value: string) => void; autoComplete: string; minLength?: number }) {
  const [visible, setVisible] = useState(false);
  return <div className="auth-password">
    <input id={id} type={visible ? 'text' : 'password'} required minLength={minLength} maxLength={200} autoComplete={autoComplete} value={value} onChange={e => onChange(e.target.value)} />
    <button type="button" onClick={() => setVisible(v => !v)} aria-label={visible ? 'Esconder palavra-passe' : 'Mostrar palavra-passe'}>{visible ? <EyeOff size={15} /> : <Eye size={15} />}</button>
  </div>;
}

function SignInForm() {
  const { signIn } = useSession();
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true);
    try {
      await signIn({ email: email.trim(), password });
      setLocation(safeRedirect() ?? '/');
    } catch (e) {
      setError(apiErrorMessage(e, 'Não foi possível iniciar sessão. Tente novamente.'));
    } finally { setBusy(false); }
  };
  return <form className="auth-form" onSubmit={submit} data-testid="form-sign-in">
    <label className="auth-field" htmlFor="signin-email"><span>E-mail</span><input id="signin-email" type="email" required maxLength={320} autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
    <label className="auth-field" htmlFor="signin-password"><span>Palavra-passe</span><PasswordInput id="signin-password" value={password} onChange={setPassword} autoComplete="current-password" /></label>
    {error && <p className="auth-error" role="alert"><AlertCircle size={15} /> {error}</p>}
    <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'A entrar…' : 'Iniciar sessão'}</button>
    <p className="auth-switch">Ainda não tem conta? <Link href="/sign-up">Criar conta</Link></p>
    <p className="auth-hint">Esqueceu a palavra-passe? Contacte a Academia Procenter para a redefinir.</p>
  </form>;
}

function SignUpForm() {
  const { signUp } = useSession();
  const [, setLocation] = useLocation();
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const change = (key: keyof typeof form) => (value: string) => setForm(current => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    if (form.password !== form.confirm) { setError('As palavras-passe não coincidem.'); return; }
    setBusy(true);
    try {
      await signUp({ firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim(), password: form.password });
      setLocation(safeRedirect() ?? '/conta');
    } catch (e) {
      setError(apiErrorMessage(e, 'Não foi possível criar a conta. Tente novamente.'));
    } finally { setBusy(false); }
  };
  return <form className="auth-form" onSubmit={submit} data-testid="form-sign-up">
    <div className="auth-row">
      <label className="auth-field" htmlFor="signup-first"><span>Nome</span><input id="signup-first" required maxLength={100} autoComplete="given-name" value={form.firstName} onChange={e => change('firstName')(e.target.value)} /></label>
      <label className="auth-field" htmlFor="signup-last"><span>Apelido</span><input id="signup-last" required maxLength={100} autoComplete="family-name" value={form.lastName} onChange={e => change('lastName')(e.target.value)} /></label>
    </div>
    <label className="auth-field" htmlFor="signup-email"><span>E-mail</span><input id="signup-email" type="email" required maxLength={320} autoComplete="email" value={form.email} onChange={e => change('email')(e.target.value)} /></label>
    <label className="auth-field" htmlFor="signup-password"><span>Palavra-passe <small>(mínimo 8 caracteres)</small></span><PasswordInput id="signup-password" value={form.password} onChange={change('password')} autoComplete="new-password" minLength={8} /></label>
    <label className="auth-field" htmlFor="signup-confirm"><span>Confirmar palavra-passe</span><PasswordInput id="signup-confirm" value={form.confirm} onChange={change('confirm')} autoComplete="new-password" minLength={8} /></label>
    {error && <p className="auth-error" role="alert"><AlertCircle size={15} /> {error}</p>}
    <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'A criar conta…' : 'Criar conta'}</button>
    <p className="auth-switch">Já tem conta? <Link href="/sign-in">Iniciar sessão</Link></p>
  </form>;
}

function PasswordForm() {
  const { changePassword } = useSession();
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const change = (key: keyof typeof form) => (value: string) => setForm(current => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setDone(false);
    if (form.next !== form.confirm) { setError('As palavras-passe novas não coincidem.'); return; }
    setBusy(true);
    try {
      await changePassword(form.current, form.next);
      setForm({ current: '', next: '', confirm: '' }); setDone(true);
    } catch (e) {
      setError(apiErrorMessage(e, 'Não foi possível alterar a palavra-passe.'));
    } finally { setBusy(false); }
  };
  return <form className="auth-form" onSubmit={submit} data-testid="form-password">
    <label className="auth-field" htmlFor="pw-current"><span>Palavra-passe actual</span><PasswordInput id="pw-current" value={form.current} onChange={change('current')} autoComplete="current-password" /></label>
    <label className="auth-field" htmlFor="pw-next"><span>Nova palavra-passe <small>(mínimo 8 caracteres)</small></span><PasswordInput id="pw-next" value={form.next} onChange={change('next')} autoComplete="new-password" minLength={8} /></label>
    <label className="auth-field" htmlFor="pw-confirm"><span>Confirmar nova palavra-passe</span><PasswordInput id="pw-confirm" value={form.confirm} onChange={change('confirm')} autoComplete="new-password" minLength={8} /></label>
    {error && <p className="auth-error" role="alert"><AlertCircle size={15} /> {error}</p>}
    {done && <p className="auth-success" role="status"><CheckCircle2 size={15} /> Palavra-passe alterada. As outras sessões foram terminadas.</p>}
    <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'A guardar…' : 'Alterar palavra-passe'}</button>
    <p className="auth-switch"><Link href="/conta">Voltar à minha conta</Link></p>
  </form>;
}

function AuthFrame({
  mode,
}: {
  mode: 'entrar' | 'criar' | 'palavra-passe';
}) {
  const isSignUp = mode === 'criar';
  const isPassword = mode === 'palavra-passe';

  return (
    <main className="auth-page" data-testid={`page-auth-${mode}`}>
      <section className="auth-story" aria-label="Academia Procenter">
        <Link className="auth-brand" href="/" aria-label="Voltar à página inicial" data-testid="link-home-brand">
          <img src={`${basePath}/favicon.svg`} alt="" />
          <span>ACADEMIA<small>PROCENTER · ANGOLA</small></span>
        </Link>

        <div className="auth-story-copy">
          <p className="auth-overline">APRENDER ABRE CAMINHOS</p>
          <h1>{isSignUp ? <>O próximo passo<br />começa aqui.</> : <>O seu percurso<br />continua aqui.</>}</h1>
          <p className="auth-story-description">
            {isSignUp
              ? 'Crie a sua conta e aproxime-se de novas competências, bons encontros e espaços para aprender.'
              : 'Entre na sua área Academia para acompanhar o seu percurso de aprendizagem e as suas reservas.'}
          </p>
        </div>

        <div className="auth-story-foot">
          <span className="auth-rule" />
          <p>Formação prática. Pessoas preparadas.<br />Um futuro construído em Angola.</p>
        </div>
        <span className="auth-story-index" aria-hidden="true">01 / APRENDER</span>
      </section>

      <section className="auth-form-panel">
        <div className="auth-mobile-brand">
          <Link className="auth-brand auth-brand-dark" href="/" aria-label="Voltar à página inicial" data-testid="link-home-mobile">
            <img src={`${basePath}/favicon.svg`} alt="" />
            <span>ACADEMIA<small>PROCENTER · ANGOLA</small></span>
          </Link>
        </div>
        <div className="auth-form-topline">
          <span>{isSignUp ? 'COMECE AQUI' : 'BEM-VINDO DE VOLTA'}</span>
          <Link href="/" data-testid="link-auth-home">Página inicial</Link>
        </div>
        <div className="auth-form-content">
          <div className="auth-heading">
            <p className="auth-overline">{isSignUp ? 'A SUA CONTA ACADEMIA' : isPassword ? 'SEGURANÇA' : 'ÁREA DO ALUNO'}</p>
            <h2>{isSignUp ? 'Criar conta' : isPassword ? 'Alterar palavra-passe' : 'Iniciar sessão'}</h2>
            <p>{isSignUp
              ? 'Um espaço para acompanhar as suas formações e estar mais perto da Academia.'
              : isPassword ? 'Escolha uma palavra-passe nova e guarde-a num local seguro.'
              : 'Aceda à sua conta para continuar de onde ficou.'}</p>
          </div>
          {isSignUp ? <SignUpForm /> : isPassword ? <PasswordForm /> : <SignInForm />}
          <p className="auth-home-note">
            {isSignUp ? 'Quer conhecer a Academia primeiro?' : 'Ainda não tem uma conta?'}{' '}
            <Link href="/" data-testid="link-auth-discover">Explore a Academia</Link>
          </p>
        </div>
        <footer className="auth-footer">
          <span>© Academia Procenter</span>
          <span>Luanda, Angola</span>
        </footer>
      </section>
    </main>
  );
}

export function SignInPage() {
  const { isLoaded, isSignedIn } = useSession();
  if (isLoaded && isSignedIn) return <Redirect to={safeRedirect() ?? '/'} />;
  return <AuthFrame mode="entrar" />;
}

export function SignUpPage() {
  const { isLoaded, isSignedIn } = useSession();
  if (isLoaded && isSignedIn) return <Redirect to="/conta" />;
  return <AuthFrame mode="criar" />;
}

export function PasswordPage() {
  const { isLoaded, isSignedIn } = useSession();
  if (isLoaded && !isSignedIn) return <Redirect to="/sign-in?redirect=/conta/palavra-passe" />;
  return <AuthFrame mode="palavra-passe" />;
}

