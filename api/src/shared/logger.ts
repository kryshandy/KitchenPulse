// Journaux structurés : une ligne JSON par requête, sans dépendance.
// Les champs sensibles sont masqués récursivement ; jamais de jeton, mot de passe ni donnée personnelle.

export type LogLevel = 'info' | 'warn' | 'error';

export const SENSITIVE_FIELDS = [
  'password',
  'token',
  'refreshToken',
  'trackToken',
  'resetCode',
  'currentPassword',
  'newPassword',
  'contactPhone',
  'deliveryAddress',
] as const;

export const SENSITIVE_HEADERS = ['authorization', 'cookie'] as const;

const sensitiveNames = new Set<string>([...SENSITIVE_FIELDS, ...SENSITIVE_HEADERS].map(name => name.toLowerCase()));
const REDACTED = '[REDACTED]';

export function maskSensitive(value: unknown, key?: string, seen = new WeakSet<object>()): unknown {
  if (key && sensitiveNames.has(key.toLowerCase())) return REDACTED;
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map(item => maskSensitive(item, undefined, seen));
  const result: Record<string, unknown> = {};
  for (const [nestedKey, nestedValue] of Object.entries(value as Record<string, unknown>)) {
    result[nestedKey] = maskSensitive(nestedValue, nestedKey, seen);
  }
  return result;
}

export function sanitizePathForLog(originalPath: string): string {
  const path = originalPath.split('?')[0];
  const segments = path.split('/');
  for (let i = 1; i < segments.length - 1; i++) {
    if (segments[i] === 'track' && segments[i - 1] === 'orders') segments[i + 1] = REDACTED;
  }
  return segments.join('/');
}

export function formatLogLine(level: LogLevel, message: string, fields: Record<string, unknown> = {}): string {
  return JSON.stringify(
    maskSensitive({
      level,
      message,
      timestamp: new Date().toISOString(),
      ...fields,
    }),
  );
}

let testOutput: string[] | null = null;

export const logger = {
  info(message: string, fields: Record<string, unknown> = {}): void {
    emit('info', message, fields);
  },
  warn(message: string, fields: Record<string, unknown> = {}): void {
    emit('warn', message, fields);
  },
  error(message: string, fields: Record<string, unknown> = {}): void {
    emit('error', message, fields);
  },
};

function emit(level: LogLevel, message: string, fields: Record<string, unknown>): void {
  const line = formatLogLine(level, message, fields);
  if (process.env.NODE_ENV === 'test') {
    if (testOutput) testOutput.push(line);
    return;
  }
  process.stdout.write(`${line}\n`);
}

export function startLogCaptureForTests(): string[] {
  testOutput = [];
  return testOutput;
}

export function stopLogCaptureForTests(): void {
  testOutput = null;
}

// Middleware Express : journalise méthode, chemin sans paramètres de requête, statut, durée, requestId, userId.
export function requestLogger(req: import('express').Request, res: import('express').Response, next: import('express').NextFunction): void {
  const started = Date.now();
  res.on('finish', () => {
    const status = res.statusCode;
    const level: LogLevel = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
    const originalPath = req.originalUrl || req.url || req.path || '';
    const path = sanitizePathForLog(originalPath);
    const fields: Record<string, unknown> = {
      requestId: req.requestId,
      method: req.method,
      path,
      status,
      durationMs: Date.now() - started,
    };
    if (req.user?.id) fields.userId = req.user.id;
    logger[level]('request', fields);
  });
  next();
}
