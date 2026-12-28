import { Component, type ErrorInfo, type ReactNode } from 'react';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

/**
 * Red de seguridad de la interfaz: si un componente falla al dibujarse,
 * muestra una pantalla clara en lugar de dejar la app en blanco.
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Pliego] Error inesperado de la interfaz.', error, info);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="crash" role="alert">
        <p className="crash__code" aria-hidden="true">
          Ups
        </p>
        <h1 className="crash__title">Algo se ha torcido</h1>
        <p className="crash__text">
          Pliego ha encontrado un error inesperado al dibujar esta pantalla. Tus libros y ajustes siguen guardados en este dispositivo.
        </p>
        <div className="crash__actions">
          <button type="button" className="btn btn--primary btn--md" onClick={() => this.setState({ hasError: false })}>
            <span className="btn__label">Reintentar</span>
          </button>
          <button type="button" className="btn btn--secondary btn--md" onClick={() => window.location.reload()}>
            <span className="btn__label">Recargar la app</span>
          </button>
        </div>
      </div>
    );
  }
}
