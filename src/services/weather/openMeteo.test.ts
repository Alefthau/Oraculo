import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildGreeting,
  describeWeatherCode,
  fetchWeatherByCoords,
  geocodeCity,
  greetingName,
  parseCurrentWeather,
  resolveWeather,
  salutationForHour,
  type WeatherSnapshot,
} from './openMeteo';
function jsonResponse(payload: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => payload } as unknown as Response;
}
const geocodingPayload = {
  results: [{ name: 'Madrid', latitude: 40.4168, longitude: -3.7038, country: 'España', admin1: 'Madrid' }],
};
const forecastPayload = {
  current: { temperature_2m: 21.4, weather_code: 0, is_day: 1, wind_speed_10m: 8.2 },
};
function mockFetch(handler: (url: string) => Response | Promise<Response>) {
  const fn = vi.fn((input: RequestInfo | URL) => Promise.resolve(handler(String(input))));
  vi.stubGlobal('fetch', fn);
  return fn;
}
beforeEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
});
describe('saludo de la portada', () => {
  it('elige el saludo según la hora del día', () => {
    expect(salutationForHour(5)).toBe('Buenas noches');
    expect(salutationForHour(6)).toBe('Buenos días');
    expect(salutationForHour(12)).toBe('Buenos días');
    expect(salutationForHour(13)).toBe('Buenas tardes');
    expect(salutationForHour(19)).toBe('Buenas tardes');
    expect(salutationForHour(20)).toBe('Buenas noches');
    expect(salutationForHour(23)).toBe('Buenas noches');
    expect(salutationForHour(NaN)).toBe('Hola');
  });
  it('traduce los códigos del tiempo a español', () => {
    expect(describeWeatherCode(0, true)).toBe('soleado');
    expect(describeWeatherCode(0, false)).toBe('despejado');
    expect(describeWeatherCode(1)).toBe('mayormente despejado');
    expect(describeWeatherCode(2)).toBe('con algunas nubes');
    expect(describeWeatherCode(3)).toBe('nublado');
    expect(describeWeatherCode(45)).toBe('con niebla');
    expect(describeWeatherCode(51)).toBe('con llovizna');
    expect(describeWeatherCode(61)).toBe('con lluvia fina');
    expect(describeWeatherCode(63)).toBe('con lluvia');
    expect(describeWeatherCode(65)).toBe('con lluvia fuerte');
    expect(describeWeatherCode(73)).toBe('con nieve');
    expect(describeWeatherCode(80)).toBe('con chubascos');
    expect(describeWeatherCode(95)).toBe('con tormenta');
    expect(describeWeatherCode(99)).toBe('con tormenta y granizo');
    expect(describeWeatherCode(1234)).toBe('');
  });
  it('limpia el nombre del perfil para el saludo', () => {
    expect(greetingName('  Pedro   Ruiz ')).toBe('Pedro Ruiz');
    expect(greetingName('')).toBe('lector');
    expect(greetingName(null)).toBe('lector');
  });
  it('construye el saludo con tiempo, sin tiempo o sin datos', () => {
    const tarde = new Date('2026-12-30T16:30:00');
    const weather: WeatherSnapshot = { temperature: 21, weatherCode: 0, isDay: true, fetchedAt: 0 };
    expect(buildGreeting({ name: 'Pedro', now: tarde, weather })).toBe(
      'Buenas tardes, Pedro. Hace un día soleado, perfecto para leer un rato.',
    );
    expect(buildGreeting({ name: 'Pedro', now: tarde, weather: null })).toBe(
      'Buenas tardes, Pedro. ¿Te apetece un rato de lectura?',
    );
    expect(buildGreeting({ name: '', now: new Date('2026-12-30T08:00:00'), weather: { ...weather, weatherCode: 3 } })).toBe(
      'Buenos días, lector. Hace un día nublado, perfecto para leer un rato.',
    );
    // Un código desconocido no inventa tiempo: el saludo sale sin tiempo.
    expect(buildGreeting({ name: 'Pedro', now: tarde, weather: { ...weather, weatherCode: 999 } })).toBe(
      'Buenas tardes, Pedro. ¿Te apetece un rato de lectura?',
    );
  });
});
describe('cliente de Open-Meteo', () => {
  it('interpreta la respuesta del tiempo actual', () => {
    const snapshot = parseCurrentWeather(forecastPayload, 'Madrid');
    expect(snapshot).toMatchObject({ temperature: 21.4, weatherCode: 0, isDay: true, windSpeed: 8.2, place: 'Madrid' });
    expect(typeof snapshot?.fetchedAt).toBe('number');
    expect(parseCurrentWeather({ current: { temperature_2m: 10, weather_code: 1, is_day: 0 } })?.isDay).toBe(false);
    expect(parseCurrentWeather({})).toBeNull();
    expect(parseCurrentWeather(null)).toBeNull();
    expect(parseCurrentWeather({ current: { temperature_2m: 'calor', weather_code: 0 } })).toBeNull();
  });
  it('geocodifica una ciudad con la API gratuita y cachea el resultado', async () => {
    const fetchMock = mockFetch(() => jsonResponse(geocodingPayload));
    const place = await geocodeCity('  Madrid ');
    expect(place).toEqual({
      name: 'Madrid',
      latitude: 40.4168,
      longitude: -3.7038,
      country: 'España',
      admin1: 'Madrid',
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain('https://geocoding-api.open-meteo.com/v1/search');
    expect(String(fetchMock.mock.calls[0][0])).toContain('name=Madrid');
    // La segunda vez sale de la caché local sin llamar a la red.
    expect(await geocodeCity('madrid')).toEqual(place);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('devuelve null si la ciudad está vacía, no existe o falla la red', async () => {
    expect(await geocodeCity('   ')).toBeNull();
    mockFetch(() => jsonResponse({ results: [] }));
    expect(await geocodeCity('Lugar inexistente')).toBeNull();
    mockFetch(() => jsonResponse({}, false));
    expect(await geocodeCity('Sevilla')).toBeNull();
    mockFetch(() => Promise.reject(new Error('sin red')));
    expect(await geocodeCity('Toledo')).toBeNull();
  });
  it('pide el tiempo actual por coordenadas con los parámetros esperados', async () => {
    const fetchMock = mockFetch(() => jsonResponse(forecastPayload));
    const snapshot = await fetchWeatherByCoords(40.4168, -3.7038, 'Madrid');
    expect(snapshot?.temperature).toBe(21.4);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('https://api.open-meteo.com/v1/forecast');
    expect(url).toContain('latitude=40.4168');
    expect(url).toContain('longitude=-3.7038');
    expect(url).toContain('current=temperature_2m%2Cweather_code%2Cis_day%2Cwind_speed_10m');
    expect(url).toContain('timezone=auto');
  });
  it('resolveWeather usa la ciudad del perfil y cachea el tiempo', async () => {
    const fetchMock = mockFetch((url) => jsonResponse(url.includes('geocoding') ? geocodingPayload : forecastPayload));
    const now = () => 1_000_000;
    const first = await resolveWeather({ city: 'Madrid', now });
    expect(first).toMatchObject({ temperature: 21.4, weatherCode: 0, place: 'Madrid' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = await resolveWeather({ city: 'Madrid', now: () => 1_000_000 + 10 * 60 * 1000 });
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Pasado el tiempo de caché, se vuelve a pedir el tiempo (la ciudad sigue en caché).
    await resolveWeather({ city: 'Madrid', now: () => 1_000_000 + 60 * 60 * 1000 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it('resolveWeather prefiere la ubicación del dispositivo si el perfil lo permite', async () => {
    const fetchMock = mockFetch(() => jsonResponse(forecastPayload));
    const snapshot = await resolveWeather({
      city: 'Madrid',
      useDeviceLocation: true,
      getDeviceCoords: async () => ({ latitude: 43.36, longitude: -5.85 }),
      now: () => 5000,
    });
    expect(snapshot?.temperature).toBe(21.4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('latitude=43.36');
    expect(String(fetchMock.mock.calls[0][0])).toContain('longitude=-5.85');
  });
  it('resolveWeather cae a la ciudad si no hay ubicación y devuelve null si no hay ciudad', async () => {
    const fetchMock = mockFetch((url) => jsonResponse(url.includes('geocoding') ? geocodingPayload : forecastPayload));
    const snapshot = await resolveWeather({
      city: 'Madrid',
      useDeviceLocation: true,
      getDeviceCoords: async () => null,
      now: () => 6000,
    });
    expect(snapshot?.place).toBe('Madrid');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockClear();
    expect(await resolveWeather({ useDeviceLocation: true, getDeviceCoords: async () => null })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('resolveWeather nunca lanza: si falla la red o la ubicación devuelve null', async () => {
    mockFetch(() => Promise.reject(new Error('sin conexión')));
    await expect(resolveWeather({ city: 'Madrid' })).resolves.toBeNull();
    mockFetch(() => jsonResponse(forecastPayload));
    await expect(
      resolveWeather({
        city: 'Madrid',
        useDeviceLocation: true,
        getDeviceCoords: async () => {
          throw new Error('permiso denegado');
        },
      }),
    ).resolves.toBeNull();
    await expect(resolveWeather({})).resolves.toBeNull();
  });
});
