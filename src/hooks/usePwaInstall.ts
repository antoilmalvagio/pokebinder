import { useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let installEvent: BeforeInstallPromptEvent | null = null;
let updateReady = false;
let installedFlag = false;
let initialized = false;
let activeReg: ServiceWorkerRegistration | null = null;

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const CURRENT_BUILD_VERSION =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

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

export async function checkForAppUpdate(): Promise<boolean> {
  if (!import.meta.env.PROD) return false;
  try {
    await activeReg?.update().catch(() => undefined);
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { version?: string };
      if (data.version && data.version !== CURRENT_BUILD_VERSION) {
        updateReady = true;
        notify();
        return true;
      }
    }
  } catch {
    // Offline or transient error
  }
  return updateReady;
}

export async function applyAppUpdate(): Promise<void> {
  try {
    await activeReg?.update();
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith('pokebinder-shell-')).map((k) => caches.delete(k))
      );
    }
  } catch {
    // Ignore cleanup error
  }
  window.location.reload();
}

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

  // Mutable flag so that after the initial install claims the page, future updates in the SAME session DO notify!
  let hasController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hasController) {
      hasController = true;
      return;
    }
    updateReady = true;
    notify();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        activeReg = reg;
        checkForAppUpdate();
        setInterval(checkForAppUpdate, 5 * 60 * 1000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') checkForAppUpdate();
        });
        window.addEventListener('focus', () => checkForAppUpdate());
        window.addEventListener('pageshow', () => checkForAppUpdate());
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
