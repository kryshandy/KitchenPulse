import { FC, useState, useEffect } from 'react';

interface SonButtonProps {
  /** Désactiver le bouton */
  disabled?: boolean;
  /** Classe CSS supplémentaire */
  className?: string;
  /** Callback quand le son est joué */
  onPlay?: () => void;
}

/** Bouton de notification sonore - cuisine */
export const SonButton: FC<SonButtonProps> = ({
  disabled = false,
  className,
  onPlay,
}) => {
  const [vibrationSupported, setVibrationSupported] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  useEffect(() => {
    // Vérifier si la vibration est supportée
    if (typeof navigator !== 'undefined' && navigator.vibrate !== undefined) {
      setVibrationSupported(true);
    }
  }, []);

  const playBip = () => {
    if (!soundEnabled) return;
    // Son bip court
    const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    const oscillator = audioContext.createOscillator();
    oscillator.connect(audioContext.destination);
    oscillator.frequency.value = 800;
    oscillator.start();
    oscillator.stop(audioContext.currentTime + 0.1);
    setSoundEnabled(true);
  };

  const handleVibrate = () => {
    if (!vibrationSupported || !soundEnabled) return;
    navigator.vibrate(100);
  };

  const toggleSound = () => {
    setSoundEnabled(!soundEnabled);
  };

  return (
    <div className={[
      'son-button',
      'p-2',
      'rounded-md',
      'bg-muted',
      'hover:bg-accent/10',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
      disabled ? 'pointer-events-none cursor-not-allowed opacity-50' : '',
      className,
    ].filter(Boolean).join(' ')} onClick={!disabled ? toggleSound : undefined}>
      <svg
        className="h-5 w-5"
        viewBox="0 0 20 20"
        fill="currentColor"
        aria-label={soundEnabled ? 'Son activé' : 'Son désactivé'}
      >
        {soundEnabled ? (
          <path d="M11.05 3.95a.75.75 0 011.08.63l-1.95 1.95a.75.75 0 01-.66 0l-.99-.99a.75.75 0 01-.08-.63l1.95-1.95a.75.75 0 01.63.08l1.94 1.94Zm-4.3 0a.75.75 0 011.08.63l1.95 1.95a.75.75 0 01-.66 0l-.99-.99a.75.75 0 01-.08-.63l-1.95 1.95a.75.75 0 01.63-.08l1.94-1.94ZM9.05 1.05a.75.75 0 011.08.63l1.95 1.95a.75.75 0 01-.66 0l-.99-.99a.75.75 0 01-.08-.63l1.95-1.95a.75.75 0 01.63.08l1.94 1.94Zm-4.3 0a.75.75 0 011.08.63l1.95 1.95a.75.75 0 01-.66 0l-.99-.99a.75.75 0 01-.08-.63l-1.95 1.95a.75.75 0 01.63-.08l1.94-1.94Zm4.46 14.56a.75.75 0 01-.08-.63l-1.94-1.94a.75.75 0 01.63-.08l1.94 1.94a.75.75 0 01.08.63l1.95 1.95Zm-4.3-4.3a.75.75 0 011.08.63l1.95 1.95a.75.75 0 01-.66 0l-.99-.99a.75.75 0 01-.08-.63l-1.95-1.95a.75.75 0 01.63-.08l1.94 1.94ZM6.95 16.05a.75.75 0 011.08.63l1.95 1.95a.75.75 0 01-.66 0l-.99-.99a.75.75 0 01-.08-.63l1.95-1.95a.75.75 0 01.63.08l1.94 1.94Zm4.3-4.3a.75.75 0 011.08.63l1.95 1.95a.75.75 0 01-.66 0l-.99-.99a.75.75 0 01-.08-.63l-1.95-1.95a.75.75 0 01.63-.08l1.94 1.94Z" />
        ) : (
          <path d="M4 4a4 4 0 000 8h12a4 4 0 000-8H4Zm12 4a2 2 0 01-2 2H4a2 2 0 01-2-2v8a2 2 0 012 2h12a2 2 0 012-2v-8Z" />
        )}
      </svg>
      <span className="sr-only">{soundEnabled ? 'Son activé' : 'Son désactivé'}</span>
    </div>
  );
};