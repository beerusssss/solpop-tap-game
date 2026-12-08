interface AdController {
  show: () => Promise<unknown>;
}

declare global {
  interface Window {
    Adsgram?: {
      init: (options: { blockId: string }) => AdController;
    };
  }
}

const cache = new Map<string, AdController>();
let loading: Promise<void> | null = null;

function loadSdk(): Promise<void> {
  if (window.Adsgram) return Promise.resolve();
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://sad.adsgram.ai/js/sad.min.js';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        loading = null;
        reject(new Error('ads_sdk'));
      };
      document.head.appendChild(script);
    });
  }
  return loading;
}

/** Shows a rewarded or interstitial block. Resolves when Adsgram's show() promise resolves. */
export async function showAd(blockId: string): Promise<void> {
  await loadSdk();
  if (!window.Adsgram) throw new Error('ads_sdk');
  let controller = cache.get(blockId);
  if (!controller) {
    controller = window.Adsgram.init({ blockId });
    cache.set(blockId, controller);
  }
  await controller.show();
}
