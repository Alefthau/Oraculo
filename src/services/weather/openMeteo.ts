/**
 * Tiempo actual para el saludo de la portada con Open-Meteo.
 *
 * Open-Meteo es gratuito y no pide registro, clave ni tarjeta. Solo se hacen
 * dos llamadas: geocodificación de la ciudad del perfil (si no se usa la
 * ubicación del dispositivo) y el tiempo actual. Si algo falla o no hay
 * conexión, se devuelve null y el saludo sale sin tiempo: nunca se inventa.
 */

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

/** Tiempo máximo de espera de cada llamada (ms). */
export const WEATHER_TIMEOUT_MS = 6000;
/** Cuánto vale un dato del tiempo antes de volver a pedirlo (ms). */
export const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000;
/** Cuánto vale una búsqueda de ciudad (ms). */
export const GEOCODING_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const WEATHER_CACHE_KEY = 'folio.weather.cache.v1';
const GEO_CACHE_KEY = 'folio.weather.geocoding.v1';

export interface GeocodingPlace {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
}

export interface WeatherSnapshot {
  temperature: number;
  weatherCode: number;
  isDay: boolean;
  windSpeed?: number;
  /** Lugar al que corresponde el dato (ciudad del perfil o ubicación). */
  place?: string;
  fetchedAt: number;
}

/** Saludo según la hora del día. */
export function salutationForHour(hour: number): string {
  if (!Number.isFinite(hour)) return 'Hola';
  if (hour >= 6 && hour < 13) return 'Buenos días';
  if (hour >= 13 && hour < 20) return 'Buenas tardes';
  return 'Buenas noches';
}

/** Códigos WMO → descripción en español. */
export function describeWeatherCode(code: number, isDay = true): string {
  switch (code) {
    case 0:
      return isDay ? 'soleado' : 'despejado';
    case 1:
      return 'mayormente despejado';
    case 2:
      return 'con algunas nubes';
    case 3:
      return 'nublado';
    case 45:
    case 48:
      return 'con niebla';
    case 51:
    case 53:
    case 55:
    case 56:
    case 57:
      return 'con llovizna';
    case 61:
    case 66:
      return 'con lluvia fina';
    case 63:
    case 67:
      return 'con lluvia';
    case 65:
      return 'con lluvia fuerte';
    case 71:
    case 77:
      return 'con nieve fina';
    case 73:
      return 'con nieve';
    case 75:
      return 'con nevada';
    case 80:
    case 81:
      return 'con chubascos';
    case 82:
      return 'con chubascos fuertes';
    case 85:
    case 86:
      return 'con chubascos de nieve';
    case 95:
      return 'con tormenta';
    case 96:
    case 99:
      return 'con tormenta y granizo';
    default:
      return '';
  }
}

/** Nombre del perfil limpio para el saludo (sin espacios sobrantes). */
export function greetingName(name: string | undefined | null): string {
  const clean = String(name ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean || 'lector';
}

/**
 * Construye el saludo de la portada. Con tiempo: «Buenas tardes, Pedro. Hace
 * un día soleado, perfecto para leer un rato». Sin tiempo (o si falla la red):
 * «Buenas tardes, Pedro. ¿Te apetece un rato de lectura?».
 */
export function buildGreeting(options: { name?: string | null; now?: Date; weather?: WeatherSnapshot | null }): string {
  const now = options.now ?? new Date();
  const salutation = salutationForHour(now.getHours());
  const name = greetingName(options.name);
  const weather = options.weather;
  const description = weather ? describeWeatherCode(weather.weatherCode, weather.isDay) : '';
  if (description) {
    return `${salutation}, ${name}. Hace un día ${description}, perfecto para leer un rato.`;
  }
  return `${salutation}, ${name}. ¿Te apetece un rato de lectura?`;
}

function readCache<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeCache(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sin localStorage: se vuelve a pedir la próxima vez.
  }
}

async function fetchJson(url: string, timeoutMs = WEATHER_TIMEOUT_MS): Promise<unknown | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!response.ok) return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Busca las coordenadas de una ciudad con la geocodificación gratuita de Open-Meteo. */
export async function geocodeCity(city: string): Promise<GeocodingPlace | null> {
  const query = city.replace(/\s+/g, ' ').trim();
  if (!query) return null;
  const cacheKey = query.toLowerCase();
  const cached = readCache<Record<string, { at: number; place: GeocodingPlace }>>(GEO_CACHE_KEY) ?? {};
  const hit = cached[cacheKey];
  if (hit && Date.now() - hit.at < GEOCODING_CACHE_TTL_MS) return hit.place;

  const params = new URLSearchParams({ name: query, count: '1', language: 'es', format: 'json' });
  const data = (await fetchJson(`${GEOCODING_URL}?${params.toString()}`)) as
    | { results?: Array<Record<string, unknown>> }
    | null;
  const first = data?.results?.[0];
  if (!first || typeof first.latitude !== 'number' || typeof first.longitude !== 'number') return null;
  const place: GeocodingPlace = {
    name: typeof first.name === 'string' ? first.name : query,
    latitude: first.latitude,
    longitude: first.longitude,
    country: typeof first.country === 'string' ? first.country : undefined,
    admin1: typeof first.admin1 === 'string' ? first.admin1 : undefined,
  };
  cached[cacheKey] = { at: Date.now(), place };
  writeCache(GEO_CACHE_KEY, cached);
  return place;
}

/** Interpreta la respuesta del tiempo actual de Open-Meteo. */
export function parseCurrentWeather(payload: unknown, place?: string): WeatherSnapshot | null {
  const current = (payload as { current?: Record<string, unknown> } | null)?.current;
  if (!current) return null;
  const temperature = typeof current.temperature_2m === 'number' ? current.temperature_2m : NaN;
  const weatherCode = typeof current.weather_code === 'number' ? current.weather_code : NaN;
  if (!Number.isFinite(temperature) || !Number.isFinite(weatherCode)) return null;
  return {
    temperature,
    weatherCode,
    isDay: current.is_day !== 0,
    windSpeed: typeof current.wind_speed_10m === 'number' ? current.wind_speed_10m : undefined,
    place,
    fetchedAt: Date.now(),
  };
}

/** Pide el tiempo actual para unas coordenadas. */
export async function fetchWeatherByCoords(latitude: number, longitude: number, place?: string): Promise<WeatherSnapshot | null> {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'temperature_2m,weather_code,is_day,wind_speed_10m',
    timezone: 'auto',
  });
  const data = await fetchJson(`${FORECAST_URL}?${params.toString()}`);
  return parseCurrentWeather(data, place);
}

export interface WeatherOptions {
  city?: string;
  useDeviceLocation?: boolean;
  /** Inyectable para las pruebas. */
  getDeviceCoords?: () => Promise<{ latitude: number; longitude: number } | null>;
  /** Inyectable para las pruebas. */
  now?: () => number;
}

function getBrowserCoords(): Promise<{ latitude: number; longitude: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { latitude: number; longitude: number } | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), WEATHER_TIMEOUT_MS);
    try {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          clearTimeout(timer);
          finish({ latitude: position.coords.latitude, longitude: position.coords.longitude });
        },
        () => {
          clearTimeout(timer);
          finish(null);
        },
        { maximumAge: 10 * 60 * 1000, timeout: WEATHER_TIMEOUT_MS },
      );
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

interface WeatherCacheEntry {
  key: string;
  at: number;
  snapshot: WeatherSnapshot;
}

/**
 * Devuelve el tiempo actual del perfil: primero la ubicación del dispositivo
 * (solo si el perfil lo permite y el navegador la concede) y, si no, la ciudad
 * del perfil. Devuelve null si no se puede obtener; nunca lanza.
 */
export async function resolveWeather(options: WeatherOptions): Promise<WeatherSnapshot | null> {
  const now = options.now ?? (() => Date.now());
  const city = String(options.city ?? '').trim();
  try {
    let coords: { latitude: number; longitude: number } | null = null;
    let place: string | undefined = city || undefined;
    if (options.useDeviceLocation) {
      coords = await (options.getDeviceCoords ?? getBrowserCoords)();
    }
    if (!coords && city) {
      const found = await geocodeCity(city);
      if (found) {
        coords = { latitude: found.latitude, longitude: found.longitude };
        place = found.name;
      }
    }
    if (!coords) return null;
    const cacheKey = `${coords.latitude.toFixed(2)},${coords.longitude.toFixed(2)}`;
    const cached = readCache<WeatherCacheEntry>(WEATHER_CACHE_KEY);
    if (cached && cached.key === cacheKey && now() - cached.at < WEATHER_CACHE_TTL_MS) {
      return cached.snapshot;
    }
    const snapshot = await fetchWeatherByCoords(coords.latitude, coords.longitude, place);
    if (!snapshot) return null;
    writeCache(WEATHER_CACHE_KEY, { key: cacheKey, at: now(), snapshot } satisfies WeatherCacheEntry);
    return snapshot;
  } catch {
    return null;
  }
}
