import type { ReactNode } from 'react';
import { AuthProvider, useAuth } from '@/lib/auth';
import { getGetAdminAccessQueryKey, useGetAdminAccess } from '@workspace/api-client-react';
import {
  Redirect as WouterRedirect,
  Route,
  Router as WouterRouter,
  Switch,
} from 'wouter';
import { SiteLayout } from '@/components/site-layout';
import HomePage from '@/pages/home';
import CoursesPage from '@/pages/cursos';
import CourseEnrollmentPage from '@/pages/inscricao';
import RoomsPage from '@/pages/salas';
import EventsPage from '@/pages/eventos';
import ContactsPage from '@/pages/contactos';
import AboutPage from '@/pages/sobre-nos';
import { AccountPage } from '@/pages/conta';
import StaffReservationsPage from '@/pages/equipa-reservas';
import StaffRoomSettingsPage from '@/pages/equipa-salas';
import StaffCourseEnrollmentsPage from '@/pages/equipa-inscricoes';
import StaffAdminHome from '@/pages/equipa';
import StaffCoursesPage from '@/pages/equipa-cursos';
import StaffMediaPage from '@/pages/equipa-midias';
import StaffCustomersPage from '@/pages/equipa-clientes';
import StaffAgendaPage from '@/pages/equipa-agenda';
import StaffUsersPage from '@/pages/equipa-utilizadores';
import StaffSubscribersPage from '@/pages/equipa-subscritores';
import { PasswordPage, SignInPage, SignUpPage } from '@/pages/auth';
import NewsletterUnsubscribePage from '@/pages/newsletter-unsubscribe';
import NotFound from '@/pages/not-found';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
function PublicHome() {
  const { isLoaded, isSignedIn } = useAuth();
  const adminAccess = useGetAdminAccess({
    query: {
      queryKey: getGetAdminAccessQueryKey(),
      enabled: Boolean(isLoaded && isSignedIn),
      retry: false,
    },
  });

  // Enquanto a sessão carrega mostra o site público (sem ecrã de espera).
  if (isSignedIn && adminAccess.isLoading) {
    return (
      <main className="admin-access-screen" aria-busy="true">
        <section className="admin-gate-card">
          <p className="admin-kicker">A VALIDAR ACESSO</p>
          <h1>A preparar a sua área Academia</h1>
          <p>Estamos a confirmar as permissões da sua conta.</p>
        </section>
      </main>
    );
  }

  if (isSignedIn) {
    return <WouterRedirect to={adminAccess.data?.isAdmin ? "/equipa" : "/conta"} />;
  }

  return <SiteLayout><HomePage /></SiteLayout>;
}

function PublicPage({ children }: { children: ReactNode }) {
  return <SiteLayout>{children}</SiteLayout>;
}

function AppRoutes() {
  return (
    <AuthProvider>
      <Switch>
        <Route path="/sign-in/*?" component={SignInPage} />
        <Route path="/sign-up/*?" component={SignUpPage} />
        <Route path="/conta/palavra-passe" component={PasswordPage} />
        <Route path="/unsubscribe"><PublicPage><NewsletterUnsubscribePage /></PublicPage></Route>
        <Route path="/equipa" component={StaffAdminHome} />
        <Route path="/equipa/cursos" component={StaffCoursesPage} />
        <Route path="/equipa/midias" component={StaffMediaPage} />
        <Route path="/equipa/clientes" component={StaffCustomersPage} />
        <Route path="/equipa/agenda" component={StaffAgendaPage} />
        <Route path="/equipa/acessos"><WouterRedirect to="/equipa/utilizadores" /></Route>
        <Route path="/equipa/utilizadores" component={StaffUsersPage} />
        <Route path="/equipa/subscritores" component={StaffSubscribersPage} />
        <Route path="/equipa/reservas" component={StaffReservationsPage} />
        <Route path="/equipa/salas" component={StaffRoomSettingsPage} />
        <Route path="/equipa/inscricoes" component={StaffCourseEnrollmentsPage} />
        <Route path="/conta" component={AccountPage} />
        <Route path="/" component={PublicHome} />
        <Route path="/cursos"><PublicPage><CoursesPage /></PublicPage></Route>
        <Route path="/inscricao/:courseId"><PublicPage><CourseEnrollmentPage /></PublicPage></Route>
        <Route path="/salas"><PublicPage><RoomsPage /></PublicPage></Route>
        <Route path="/eventos"><PublicPage><EventsPage /></PublicPage></Route>
        <Route path="/contactos"><PublicPage><ContactsPage /></PublicPage></Route>
        <Route path="/sobre-nos"><PublicPage><AboutPage /></PublicPage></Route>
        <Route><PublicPage><NotFound /></PublicPage></Route>
      </Switch>
    </AuthProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <AppRoutes />
    </WouterRouter>
  );
}

export default App;
