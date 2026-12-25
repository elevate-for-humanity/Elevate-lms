'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

/**
 * The Download call to action the commercial ends on. Invicta is an
 * installable PWA (manifest-invicta.json): when the browser offers an
 * install prompt, the button fires it; everywhere else it takes the
 * visitor to the get-the-app section with per-platform steps. It
 * never claims a store listing that does not exist yet.
 */
export function InvictaInstallButton({ className }: { className?: string }) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const onClick = async () => {
    if (deferred) {
      await deferred.prompt();
      await deferred.userChoice;
      setDeferred(null);
      return;
    }
    document.getElementById('get-the-app')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className={
        className ??
        'inline-flex items-center gap-2 rounded-xl border-2 border-amber-500/70 bg-black px-6 py-3 font-bold text-amber-300 hover:bg-amber-500/10'
      }
    >
      <Download className="h-4 w-4" /> Download the app
    </button>
  );
}
