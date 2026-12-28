import { googleDriveProvider } from './googleDriveProvider';
import { boxProvider } from './boxProvider';
import type { CloudProvider, CloudProviderId } from './types';

export * from './types';
export { googleDriveProvider, boxProvider };

export const CLOUD_PROVIDERS: Record<CloudProviderId, CloudProvider> = {
  googleDrive: googleDriveProvider,
  box: boxProvider,
};

export function getCloudProvider(id: CloudProviderId): CloudProvider {
  return CLOUD_PROVIDERS[id];
}
