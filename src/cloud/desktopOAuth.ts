import { CloudError, type CloudProviderId } from './errors';

/**
 * Puente con la ventana OAuth de la app de Windows (Electron). El proceso
 * principal abre una BrowserWindow aislada, vigila a dónde navega y devuelve la
 * URL de redirección cuando empieza por el prefijo esperado.
 */
export interface DesktopOAuthRequest {
  url: string;
  redirectPrefix: string;
  title: string;
}

export interface DesktopOAuthResult {
  redirectUrl?: string;
  cancelled?: boolean;
  error?: string;
}

export interface PliegoDesktopBridge {
  oauthWindow?: (request: DesktopOAuthRequest) => Promise<DesktopOAuthResult>;
}

export function getDesktopBridge(): PliegoDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { PliegoDesktop?: PliegoDesktopBridge }).PliegoDesktop;
  return bridge && typeof bridge === 'object' ? bridge : null;
}

/** Abre la ventana OAuth de Windows y devuelve la URL de redirección capturada. */
export async function openDesktopOAuthWindow(
  provider: CloudProviderId,
  request: DesktopOAuthRequest,
): Promise<DesktopOAuthResult> {
  const bridge = getDesktopBridge();
  if (!bridge?.oauthWindow) {
    throw new CloudError('unsupported-environment', 'La ventana de inicio de sesión solo está disponible en la app de Windows.', { provider });
  }
  let result: DesktopOAuthResult;
  try {
    result = await bridge.oauthWindow(request);
  } catch (error) {
    throw new CloudError('network', 'No se pudo abrir la ventana de inicio de sesión. Inténtalo de nuevo.', { provider, cause: error });
  }
  if (result.error) {
    throw new CloudError('auth-required', result.error, { provider });
  }
  if (result.cancelled || !result.redirectUrl) {
    throw new CloudError('cancelled', 'Se cerró la ventana de inicio de sesión sin dar permiso.', { provider });
  }
  return result;
}
