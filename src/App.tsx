import { useEffect, useState } from 'react';
import { HomePage } from './pages/Home';
import { PlatformPage } from './pages/Platform';
import { Icon } from './ui/components/Icon';
import { Logo } from './ui/components/Logo';
import { HeaderSlotContext } from './ui/headerSlot';
import { Link, useRoute } from './ui/router';

const NAV = [
  { to: '/', label: 'Início' },
  { to: '/plataforma', label: 'Plataforma' },
];

export function App() {
  const route = useRoute();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const path = NAV.some((n) => n.to === route.path) ? route.path : '/';
  const presentation = path === '/plataforma' && route.query.get('apresentacao') === '1';

  useEffect(() => {
    document.documentElement.classList.toggle('presentation', presentation);
  }, [presentation]);

  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }, [path]);

  const page =
    path === '/plataforma' ? <PlatformPage route={route} /> : <HomePage />;

  return (
    <HeaderSlotContext.Provider value={slot}>
      <button
        type="button"
        className="skip-link"
        onClick={() => {
          const m = document.getElementById('conteudo');
          m?.focus();
          m?.scrollIntoView();
        }}
      >
        Pular para o conteúdo
      </button>
      <header className="site-header">
        <div className={`${path === '/plataforma' ? 'container-wide' : 'container'} bar`}>
          <Link to="/" className="brand-link" aria-label="Akribe — início">
            <Logo height={28} />
          </Link>
          <nav className={`site-nav${menuOpen ? ' open' : ''}`} aria-label="Principal">
            {NAV.map((n) => (
              <Link key={n.to} to={n.to} aria-current={path === n.to ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="header-right">
            <div className="header-slot" ref={setSlot} />
            {path !== '/plataforma' ? (
              <Link to="/plataforma" className="btn btn-primary btn-sm hide-sm">
                Abrir a plataforma
              </Link>
            ) : null}
            <button type="button" className="btn btn-ghost btn-sm menu-toggle" aria-label="Menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
              <Icon name="menu" size={20} />
            </button>
          </div>
        </div>
      </header>
      <main id="conteudo" tabIndex={-1}>
        {page}
      </main>
      {presentation ? null : <Footer />}
    </HeaderSlotContext.Provider>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-bottom">
          <span>© 2026 Akribe · Licença MIT</span>
          <span>Roda no navegador: sem servidor, sem coleta de dados.</span>
        </div>
      </div>
    </footer>
  );
}
