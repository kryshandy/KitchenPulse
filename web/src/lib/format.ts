const xafFormatter = new Intl.NumberFormat('fr-FR');

export function formatXaf(amountXaf: number): string {
  const value = Number.isFinite(amountXaf) ? Math.round(amountXaf) : 0;
  return `${xafFormatter.format(value)} FCFA`;
}

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Douala',
  dateStyle: 'medium',
});

const dateTimeFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Douala',
  dateStyle: 'medium',
  timeStyle: 'short',
});

const timeFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Douala',
  hour: '2-digit',
  minute: '2-digit',
});

function toDate(value: string | number | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(value: string | number | Date): string {
  const date = toDate(value);
  return date ? dateFormatter.format(date) : '';
}

export function formatDateTime(value: string | number | Date): string {
  const date = toDate(value);
  return date ? dateTimeFormatter.format(date) : '';
}

export function formatTime(value: string | number | Date): string {
  const date = toDate(value);
  return date ? timeFormatter.format(date) : '';
}

export function formatRelativeMinutes(value: string | number | Date, nowMs = Date.now()): string {
  const date = toDate(value);
  if (!date) return '';
  const diffMs = Math.max(0, nowMs - date.getTime());
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "à l'instant";
  if (minutes === 1) return 'il y a 1 min';
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 1 && rest === 0) return 'il y a 1 h';
  if (rest === 0) return `il y a ${hours} h`;
  return `il y a ${hours} h ${rest} min`;
}
