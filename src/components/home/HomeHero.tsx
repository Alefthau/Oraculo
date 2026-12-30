import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Quote as QuoteIcon } from 'lucide-react';
import { PROFILE_COLOR_HEX } from '@/models';
import { useLibrary } from '@/library/LibraryContext';
import { getAuthorLine } from '@/library/selectors';
import { useProfiles } from '@/profiles/ProfilesContext';
import { pickHomeQuote, type HomeQuote } from '@/services/quotes/quoteService';
import { buildGreeting, resolveWeather, type WeatherSnapshot } from '@/services/weather/openMeteo';
import { ROUTES } from '@/navigation/routes';

/**
 * Bloque de portada: saludo con el nombre del perfil activo y el tiempo real
 * (Open-Meteo) y, debajo, la cita del día en cursiva y entre comillas con el
 * título y el autor del libro del que sale. Si no hay tiempo o no hay libros,
 * cada parte se omite sin romper nada.
 */
export function HomeHero() {
  const { activeProfile, activeProfileId } = useProfiles();
  const { status, books, quotes, authorsById, tagsById } = useLibrary();
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  const [quote, setQuote] = useState<HomeQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(true);
  const lastSignatureRef = useRef<string>('');

  const city = activeProfile.city;
  const useDeviceLocation = Boolean(activeProfile.useDeviceLocation);

  useEffect(() => {
    let cancelled = false;
    setWeather(null);
    if (!city && !useDeviceLocation) return undefined;
    void resolveWeather({ city, useDeviceLocation }).then((snapshot) => {
      if (!cancelled) setWeather(snapshot);
    });
    return () => {
      cancelled = true;
    };
  }, [city, useDeviceLocation]);

  // Solo se vuelve a elegir cita cuando cambia el perfil o el conjunto de
  // libros/citas, no cada vez que se actualiza el progreso o una valoración.
  const signature = `${activeProfileId}|${books.map((book) => book.id).join(',')}|${quotes
    .map((item) => `${item.id}:${item.text}`)
    .join('|')}`;

  useEffect(() => {
    if (status !== 'ready') return undefined;
    if (lastSignatureRef.current === signature) return undefined;
    lastSignatureRef.current = signature;
    let cancelled = false;
    setQuoteLoading(true);
    void pickHomeQuote({ books, quotes, profileId: activeProfileId })
      .then((picked) => {
        if (cancelled) return;
        setQuote(picked);
        setQuoteLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setQuote(null);
        setQuoteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status, signature, books, quotes, activeProfileId]);

  const lookup = useMemo(() => ({ authorsById, tagsById }), [authorsById, tagsById]);
  const greeting = buildGreeting({ name: activeProfile.name, now: new Date(), weather });
  const initial = (activeProfile.name.trim().charAt(0) || 'L').toUpperCase();
  const avatarColor = PROFILE_COLOR_HEX[activeProfile.color] ?? 'var(--accent)';
  const authorLine = quote ? getAuthorLine(quote.book, lookup) : '';

  return (
    <section className="home-hero" aria-label="Saludo y cita del día" data-testid="home-hero">
      <div className="home-hero__head">
        <span className="home-hero__avatar" style={{ backgroundColor: avatarColor }} aria-hidden="true">
          {initial}
        </span>
        <div className="home-hero__hello">
          <p className="home-hero__greeting" data-testid="home-greeting">
            {greeting}
          </p>
          {weather && (
            <p className="home-hero__weather" data-testid="home-weather">
              {Math.round(weather.temperature)} °C
              {weather.place ? ` · ${weather.place}` : ''}
            </p>
          )}
        </div>
      </div>

      {quote ? (
        <figure className="home-quote" data-testid="home-quote">
          <QuoteIcon className="home-quote__mark" size={22} aria-hidden="true" />
          <blockquote className="home-quote__text" data-testid="home-quote-text">
            «{quote.choice.text}»
          </blockquote>
          <figcaption className="home-quote__source">
            <Link to={ROUTES.book(quote.book.id)} className="home-quote__title" data-testid="home-quote-title">
              {quote.book.title}
            </Link>
            <span className="home-quote__author" data-testid="home-quote-author">
              {authorLine}
            </span>
          </figcaption>
        </figure>
      ) : quoteLoading && status === 'ready' && books.length > 0 ? (
        <div className="home-quote home-quote--loading" aria-hidden="true">
          <span className="home-quote__skeleton home-quote__skeleton--text" />
          <span className="home-quote__skeleton home-quote__skeleton--source" />
        </div>
      ) : null}
    </section>
  );
}
