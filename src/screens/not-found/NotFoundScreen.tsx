import { Link } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';
import { ROUTES } from '@/navigation/routes';

/** Página 404: se muestra cuando la ruta no existe. */
export function NotFoundScreen() {
  return (
    <div className="not-found">
      <p className="not-found__code" aria-hidden="true">
        404
      </p>
      <span className="not-found__icon" aria-hidden="true">
        <Compass size={26} strokeWidth={1.6} />
      </span>
      <h1 className="not-found__title">Esta página no está en tu biblioteca</h1>
      <p className="not-found__text">
        El enlace puede estar mal escrito o haber cambiado. Vuelve al estante y sigue leyendo donde lo dejaste.
      </p>
      <div className="not-found__actions">
        <Link to={ROUTES.library} className="btn btn--primary btn--md">
          <span className="btn__icon">
            <ArrowLeft size={17} aria-hidden="true" />
          </span>
          <span className="btn__label">Volver a la biblioteca</span>
        </Link>
        <Link to={ROUTES.search} className="btn btn--secondary btn--md">
          <span className="btn__label">Buscar un libro</span>
        </Link>
      </div>
    </div>
  );
}
