interface TelegramWebApp {
  ready: () => void;
  expand: () => void;
  initData: string;
  platform?: string;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  setBottomBarColor?: (color: string) => void;
  disableVerticalSwipes?: () => void;
  viewportStableHeight?: number;
  viewportHeight?: number;
  onEvent?: (event: string, cb: () => void) => void;
  HapticFeedback?: {
    impactOccurred: (style: string) => void;
    notificationOccurred: (type: string) => void;
    selectionChanged: () => void;
  };
}

declare global {
  interface Window {
    Telegram?: { WebApp: TelegramWebApp };
  }
}

const BRAND = '#070510';

export function bootTelegram(): void {
  const tg = window.Telegram?.WebApp;
  if (!tg) return;
  tg.ready();
  tg.expand();
  tg.setHeaderColor?.(BRAND);
  tg.setBackgroundColor?.(BRAND);
  tg.setBottomBarColor?.(BRAND);
  tg.disableVerticalSwipes?.();
  const apply = () => {
    const height = tg.viewportStableHeight || tg.viewportHeight;
    if (height) document.documentElement.style.setProperty('--app-h', `${height}px`);
  };
  tg.onEvent?.('viewportChanged', apply);
  apply();
}

/** initData from the Telegram SDK, or straight from the launch URL (#tgWebAppData=…) if the SDK failed to load. */
export function telegramInitData(): string {
  const fromSdk = window.Telegram?.WebApp?.initData;
  if (fromSdk) return fromSdk;
  try {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const raw = hash.get('tgWebAppData');
    if (raw) return raw;
    const search = new URLSearchParams(window.location.search).get('tgWebAppData');
    if (search) return search;
  } catch {
    /* ignore */
  }
  return '';
}

export function hapticImpact(style: 'light' | 'medium' | 'heavy' = 'light'): void {
  try {
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred(style);
  } catch {
    /* outside Telegram */
  }
}

export function hapticNote(type: 'error' | 'success' | 'warning'): void {
  try {
    window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred(type);
  } catch {
    /* outside Telegram */
  }
}

export function telegramPlatform(): string {
  return window.Telegram?.WebApp?.platform || 'web';
}
