import { FC, useState, useEffect, RefObject, MouseEvent } from 'react';

interface Tab {
  id: string;
  label: string;
}

interface TabsProps {
  /** Onglets disponibles */
  tabs: Tab[];
  /** Onglet initial */
  defaultValue?: string;
  /** Valeur contrôlée */
  value?: string;
  /** Gestionnaire de changement d'onglet */
  onValueChange: (value: string) => void;
  /** Indique si les onglets sont désactivés */
  disabled?: boolean;
}

/** Onglets avec indicateur glissant */
export const Tabs: FC<TabsProps> = ({
  tabs,
  defaultValue,
  value,
  onValueChange,
  disabled = false,
}) => {
  const [activeKey, setActiveKey] = useState<string>(defaultValue ?? tabs[0]?.id ?? '');

  useEffect(() => {
    if (value) {
      setActiveKey(value);
    }
  }, [value]);

  const handleClick = (id: string) => {
    if (!disabled) {
      onValueChange(id);
    }
  };

  const activeTab = tabs.find((tab) => tab.id === activeKey);

  return (
    <div className="space-y-1">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={[
            'inline-flex items-center rounded-md px-3 py-1.5 text-sm font-medium',
            disabled ? 'opacity-50 cursor-not-allowed' : '',
            value === tab.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-primary hover:bg-primary/10',
            'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
          ].filter(Boolean).join(' ')}
          onClick={() => handleClick(tab.id)}
          aria-controls={`tab-panel-${tab.id}`}
          aria-selected={activeKey === tab.id}
          disabled={disabled}
        >
          {tab.label}
        </button>
      ))}
      {/* Indicateur glissant */}
      <div className="h-0.5 rounded-md bg-primary overflow-hidden">
        <div
          className="h-full transition-all duration-200 ease-out"
          style={{ width: activeTab ? `${(100 / tabs.length)}%` : '0%' }}
        />
      </div>
    </div>
  );
};