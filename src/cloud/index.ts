import { googleDriveProvider } from './googleDriveProvider';
import { boxProvider } from './boxProvider';
import type { CloudProvider, CloudProviderId } from './types';

export * from './types';
export * from './errors';
export { detectCloudRuntime, cloudUnavailableMessage, isSecureCryptoAvailable } from './environment';
export { detectBookFormat, formatFromName, formatFromMime, isSupportedCloudBook, isGoogleNativeMime, CLOUD_SUPPORTED_FORMATS } from './formatDetection';
export * from './oauth';
export * from './googleAuth';
export * from './driveClient';
export * from './boxAuth';
export * from './boxClient';
export * from './cloudCredentials';
export { googleDriveProvider, createGoogleDriveProvider } from './googleDriveProvider';
export {
  boxProvider,
  createBoxProvider,
  completeBoxWebConnect,
  isBoxWebConnectAvailable,
  defaultBoxWebRedirectUri,
  BOX_OAUTH_CALLBACK,
  setPendingBoxCallback,
  getPendingBoxCallback,
  clearPendingBoxCallback,
  captureBoxCallbackFromLocation,
  type BoxCallbackParams,
  type BoxWebConnectResult,
} from './boxProvider';

export const CLOUD_PROVIDERS: Record<CloudProviderId, CloudProvider> = {
  googleDrive: googleDriveProvider,
  box: boxProvider,
};

export function getCloudProvider(id: CloudProviderId): CloudProvider {
  return CLOUD_PROVIDERS[id];
}
