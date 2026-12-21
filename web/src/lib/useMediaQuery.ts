import { useEffect, useState } from 'react';

/**
 * Hook sans dépendance externe pour réagir aux requêtes média.
 * Retourne true quand le média correspond (ex. mobile).
 * Sécurisé en dehors du navigateur (SSR, tests jsdom sans matchMedia).
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(query);
    setMatches(mq.matches);
    const handler = () => setMatches(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [query]);

  return matches;
}
