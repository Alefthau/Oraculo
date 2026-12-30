import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Plus, Search, Settings, Wrench } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { Logo } from '@/components/ui/Logo';
import { AddBooksDialog } from '@/components/feedback/AddBooksDialog';
import { ThemeSwitcher } from '@/components/layout/ThemeSwitcher';
import { ProfileSwitcher } from '@/components/profiles/ProfileSwitcher';
import { PRIMARY_NAV, SETTINGS_NAV, SIDEBAR_NAV } from '@/navigation/navItems';
import { ROUTES } from '@/navigation/routes';
import { copy } from '@/translations';
import { cn } from '@/utils/cn';

/**
 * Estructura común de la aplicación: barra lateral en escritorio, cabecera
 * con búsqueda y acciones, y navegación inferior en móvil.
 */
export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const [addOpen, setAddOpen] = useState(false);

  // Al cambiar de pantalla, volver arriba.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname]);

  // Atajo de teclado: «/» o Ctrl/⌘+K llevan al buscador.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      const isSlash = event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey;
      const isCmdK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k';
      if (isSlash || isCmdK) {
        event.preventDefault();
        navigate(ROUTES.search);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [navigate]);

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Saltar al contenido
      </a>

      <aside className="sidebar">
        <Link to={ROUTES.library} className="sidebar__brand" aria-label="Pliego · ir a la biblioteca">
          <Logo />
        </Link>

        <nav className="side-nav" aria-label="Navegación principal">
          <ul>
            {SIDEBAR_NAV.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => cn('side-nav__link', isActive && 'is-active')}
                  >
                    <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="sidebar__foot">
          <nav aria-label="Ajustes">
            <NavLink
              to={SETTINGS_NAV.to}
              className={({ isActive }) => cn('side-nav__link', isActive && 'is-active')}
            >
              <Settings size={19} strokeWidth={1.8} aria-hidden="true" />
              <span>{SETTINGS_NAV.label}</span>
            </NavLink>
          </nav>
          <p className="sidebar__version">
            Pliego {copy.meta.version}
          </p>
        </div>
      </aside>

      <div className="main">
        <header className="app-header">
          <Link to={ROUTES.library} className="app-header__brand" aria-label="Pliego · ir a la biblioteca">
            <Logo size={30} />
          </Link>

          <button
            type="button"
            className="header-search"
            onClick={() => navigate(ROUTES.search)}
            aria-label="Buscar en tu biblioteca"
          >
            <Search size={18} strokeWidth={1.9} aria-hidden="true" />
            <span className="header-search__text">{copy.library.searchPlaceholder}…</span>
            <kbd className="header-search__kbd" aria-hidden="true">
              /
            </kbd>
          </button>

          <div className="app-header__actions">
            <IconButton
              label="Buscar"
              className="app-header__search-mobile"
              onClick={() => navigate(ROUTES.search)}
            >
              <Search size={20} strokeWidth={1.9} />
            </IconButton>

            <Button
              variant="primary"
              size="sm"
              className="app-header__add"
              icon={<Plus size={17} strokeWidth={2.1} />}
              onClick={() => setAddOpen(true)}
            >
              Añadir libros
            </Button>
            <IconButton
              label="Añadir libros"
              variant="soft"
              className="app-header__add-mobile"
              onClick={() => setAddOpen(true)}
            >
              <Plus size={20} strokeWidth={2.1} />
            </IconButton>
            <IconButton
              label="Herramientas"
              className="app-header__tools"
              onClick={() => navigate(ROUTES.tools)}
            >
              <Wrench size={20} strokeWidth={1.9} />
            </IconButton>

            <ProfileSwitcher className="app-header__profile" />
            <ThemeSwitcher className="app-header__theme" />

            <IconButton
              label="Ajustes"
              className="app-header__settings"
              onClick={() => navigate(ROUTES.settings)}
            >
              <Settings size={20} strokeWidth={1.9} />
            </IconButton>
          </div>
        </header>

        <main id="main-content" className="page" tabIndex={-1}>
          <div className="route" key={location.pathname}>
            <Outlet />
          </div>
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Navegación principal">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => cn('bottom-nav__link', isActive && 'is-active')}
            >
              <Icon size={21} strokeWidth={1.8} aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <AddBooksDialog open={addOpen} onClose={() => setAddOpen(false)} />
    </div>
  );
}
