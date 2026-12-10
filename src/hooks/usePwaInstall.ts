import { useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let installEvent: BeforeInstallPromptEvent | null = null;
let updateReady = false;
let installedFlag = false;
let initialized = false;

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    installedFlag ||
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIosDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) && !(window as Window & { MSStream?: unknown }).MSStream;
}

/**
 * Call once before React mounts so Chrome/Edge `beforeinstallprompt` is never missed,
 * and register the build-versioned service worker with automatic update detection.
 */
export function initPwa(): void {
  if (typeof window === 'undefined' || initialized) return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e as BeforeInstallPromptEvent;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    installEvent = null;
    installedFlag = true;
    notify();
  });

  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) {
    return;
  }

  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    updateReady = true;
    notify();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        const check = () => reg.update().catch(() => undefined);
        setInterval(check, 30 * 60 * 1000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
      })
      .catch(() => undefined);
  });
}

export function usePwaInstall() {
  const canNativeInstall = useSyncExternalStore(
    subscribe,
    () => Boolean(installEvent) && !isStandalone(),
    () => false
  );
  const isInstalled = useSyncExternalStore(subscribe, isStandalone, () => false);
  const hasUpdate = useSyncExternalStore(subscribe, () => updateReady, () => false);

  const triggerInstall = async (): Promise<'accepted' | 'dismissed' | 'ios-guide' | 'manual-guide'> => {
    if (installEvent) {
      const ev = installEvent;
      installEvent = null;
      notify();
      await ev.prompt();
      const choice = await ev.userChoice;
      return choice.outcome;
    }
    return isIosDevice() ? 'ios-guide' : 'manual-guide';
  };

  return {
    canNativeInstall,
    isInstalled,
    hasUpdate,
    triggerInstall,
  };
}
