import { FC } from 'react';

interface EmptyStateProps {
  /** Titre de l'état vide */
  title: string;
  /** Description de l'état vide */
  description: string;
  /** Texte du bouton d'action */
  actionLabel?: string;
  /** Chemin vers l'icône SVG (optionnel) */
  icon?: string;
  /** OnClick du bouton d'action */
  onAction?: () => void;
  /** Classes CSS supplémentaires */
  className?: string;
}

/** État vide avec illustration SVG et bouton d'action */
export const EmptyState: FC<EmptyStateProps> = ({
  title,
  description,
  actionLabel = 'Réessayer',
  icon: iconPath,
  onAction,
  className,
}) => (
  <div className={[
    'text-center py-16',
    className,
  ].filter(Boolean).join(' ')} role="status" aria-live="polite">
    {iconPath ? (
      <svg
        className="w-12 h-12 mx-auto text-muted-foreground opacity-50"
        viewBox="0 0 24 24"
        fill="currentColor"
      >
        <use href={iconPath} />
      </svg>
    ) : (
      <div className="w-12 h-12 rounded-full bg-muted/50 flex items-center justify-center mx-auto mb-4">
        <svg
          className="h-6 w-6 text-muted-foreground"
          viewBox="0 0 24 24"
          fill="currentColor"
        >
          <path d="M10 20V10M14 20v-8a4 4 0 0 0-8 0v8a4 4 0 0 1-8 0v-8l8 8l8-8v8a4 4 0 0 0 8 0v-8l-8-8z" />
        </svg>
      </div>
    )}
    <h3 className="mt-4 text-lg font-medium">{title}</h3>
    <p className="mt-2 text-sm text-muted-foreground line-clamp-2">{description}</p>
    {actionLabel && onAction ? (
      <button className="mt-4 rounded-md px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2" onClick={onAction}>
        {actionLabel}
      </button>
    ) : null}
  </div>
);