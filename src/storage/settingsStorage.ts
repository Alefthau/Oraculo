import { STORES, getOne, putOne, removeOne } from './db';

interface SettingRecord<T> {
  key: string;
  value: T;
}

/** Lee un ajuste genérico de la tabla `settings`. */
export async function getSetting<T>(key: string): Promise<T | undefined> {
  const record = await getOne<SettingRecord<T>>(STORES.settings, key);
  return record?.value;
}

/** Guarda un ajuste genérico en la tabla `settings`. */
export async function setSetting<T>(key: string, value: T): Promise<void> {
  await putOne<SettingRecord<T>>(STORES.settings, { key, value });
}

export async function removeSetting(key: string): Promise<void> {
  await removeOne(STORES.settings, key);
}

export const SETTING_KEYS = {
  preferences: 'preferences',
  deviceId: 'deviceId',
  /** Vista del lector PDF: disposición, zoom y rotación. */
  pdfView: 'pdfView',
  /** Perfil activo en este dispositivo. */
  activeProfileId: 'activeProfileId',
} as const;
