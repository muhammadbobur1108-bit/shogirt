import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface DesktopBridgeInfo {
  isElectron?: boolean;
  platform?: string;
  getDesktopInfo?: () => Promise<{
    isElectron: boolean;
    appVersion: string;
    platform: string;
    port: number;
  }>;
  openExternal?: (url: string) => Promise<boolean>;
}

declare global {
  interface Window {
    shogirtDesktop?: DesktopBridgeInfo;
  }
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(false);
  const [isElectron, setIsElectron] = useState<boolean>(false);
  const [isIOS, setIsIOS] = useState<boolean>(false);
  const [needRefresh, setNeedRefresh] = useState<boolean>(false);
  const [offlineReady, setOfflineReady] = useState<boolean>(false);
  const updateSwFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(
    null
  );
  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    const desktopBridge = window.shogirtDesktop;
    const runningElectron = Boolean(desktopBridge?.isElectron);
    setIsElectron(runningElectron);

    const isStandalone =
      runningElectron ||
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    // Register service worker with update hooks
    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          setNeedRefresh(true);
        },
        onOfflineReady() {
          setOfflineReady(true);
        },
        onRegisteredSW(_swUrl, registration) {
          if (registration) {
            swRegRef.current = registration;
          }
        },
      });
      updateSwFnRef.current = updateSW;
    } catch (err) {
      console.warn('Service worker registration skipped:', err);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  const checkForSwUpdate = useCallback(async () => {
    if (swRegRef.current) {
      try {
        await swRegRef.current.update();
      } catch (err) {
        console.warn('SW update check failed:', err);
      }
    }
    return needRefresh;
  }, [needRefresh]);

  const applyUpdate = useCallback(async () => {
    if (updateSwFnRef.current) {
      await updateSwFnRef.current(true);
      return true;
    }
    window.location.reload();
    return true;
  }, []);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isElectron,
    isIOS,
    needRefresh,
    offlineReady,
    install,
    checkForSwUpdate,
    applyUpdate,
  };
}
