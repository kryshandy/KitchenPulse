/**
 * Valide une cible de redirection interne.
 * N'accepte qu'un chemin interne simple (même origine, même application).
 */
export function safePath(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string') return fallback;
  const raw = value.trim();
  if (!raw) return fallback;
  if (raw.length > 512) return fallback;
  if (!raw.startsWith('/')) return fallback;
  if (raw.startsWith('//')) return fallback;
  if (raw.includes('\\')) return fallback;
  if (raw.includes('://')) return fallback;
  // Caractères de contrôle (dont tabulation, retour ligne, etc.)
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return fallback;
  }
  // Refuse les séquences encodées qui pourraient devenir // ou \
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded.startsWith('//')) return fallback;
    if (decoded.includes('\\')) return fallback;
    for (let i = 0; i < decoded.length; i += 1) {
      const code = decoded.charCodeAt(i);
      if (code < 0x20 || code === 0x7f) return fallback;
    }
  } catch {
    // Encodage invalide : on refuse.
    return fallback;
  }
  return raw;
}
