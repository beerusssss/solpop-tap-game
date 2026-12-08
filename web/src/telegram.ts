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

export function telegramInitData(): string {
  return window.Telegram?.WebApp?.initData || '';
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
