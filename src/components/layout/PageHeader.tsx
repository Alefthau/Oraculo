import type { ReactNode } from 'react';

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}

/** Cabecera de pantalla: título serif grande, subtítulo y acciones opcionales. */
export function PageHeader({ eyebrow, title, subtitle, actions }: PageHeaderProps) {
  return (
    <header className="page-head">
      <div className="page-head__text">
        {eyebrow && <p className="page-head__eyebrow">{eyebrow}</p>}
        <h1 className="page-head__title">{title}</h1>
        {subtitle && <p className="page-head__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-head__actions">{actions}</div>}
    </header>
  );
}

interface SectionHeaderProps {
  title: string;
  count?: number | string;
  action?: ReactNode;
  id?: string;
}

/** Cabecera de sección dentro de una pantalla. */
export function SectionHeader({ title, count, action, id }: SectionHeaderProps) {
  return (
    <div className="section-head">
      <div className="section-head__text">
        <h2 className="section-head__title" id={id}>
          {title}
        </h2>
        {count != null && <span className="section-head__count">{count}</span>}
      </div>
      {action && <div className="section-head__action">{action}</div>}
    </div>
  );
}
