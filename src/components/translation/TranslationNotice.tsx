import { useEffect, useRef } from 'react';
import { useToast } from '@/components/ui/Toast';
import { translationQueue } from '@/services/translations/book/queue';
import { useTranslationQueue } from '@/services/translations/book/useTranslationQueue';

/**
 * Muestra una sola vez cada aviso de la cola de traducción (pausa automática
 * por 429, 402, 401 o red, o fin de un trabajo) como toast, esté la pantalla
 * que esté abierta. No guarda nada ni pinta interfaz propia.
 */
export function TranslationNotice() {
  const snapshot = useTranslationQueue();
  const { toast } = useToast();
  const shown = useRef<number>(0);

  useEffect(() => {
    const notice = snapshot.notice;
    if (!notice || notice.at === shown.current) return;
    shown.current = notice.at;
    toast(notice.message, { tone: 'info', duration: 6000 });
    translationQueue.clearNotice();
  }, [snapshot.notice, toast]);

  return null;
}
