/**
 * The site as an app: the service worker and its updates, installing to the home
 * screen, and whether the device is online. One shared state for the whole page.
 *
 * - Updates. The worker is registered with "prompt": a new version downloads in the
 *   background and waits. UpdateToast.vue lets it in at once when nothing is under
 *   way, and asks first otherwise. The server is asked for a new version every hour
 *   and whenever the app comes back to the front, because an installed app can stay
 *   open for days.
 * - Installing. Chromium offers `beforeinstallprompt`; the event is kept so a button
 *   can show the browser's own dialog. Everywhere else InstallSheet.vue explains
 *   the taps (lib/install-guide.ts).
 */
import { computed, type ComputedRef, type Ref, ref } from 'vue';
import {
  detectInstallDevice,
  type InstallDevice,
  type InstallGuide,
  installGuideFor,
} from '../lib/install-guide';

/** The event Chromium fires when the page can be installed. Not in lib.dom. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISSED_KEY = 'aq.install.dismissed';
const VISITS_KEY = 'aq.visits';
const UPDATE_CHECK_MS = 60 * 60 * 1000;

const needRefresh = ref(false);
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine);
const installed = ref(false);
const device = ref<InstallDevice | null>(null);
const promptEvent = ref<BeforeInstallPromptEvent | null>(null);
const sheetOpen = ref(false);
const dismissed = ref(false);
const visits = ref(1);

let applyUpdate: ((reload?: boolean) => Promise<void>) | null = null;
let started = false;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage blocked (private mode, embedded view)
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; it still applies for this visit.
  }
}

async function registerWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const { registerSW } = await import('virtual:pwa-register');
  applyUpdate = registerSW({
    immediate: true,
    onNeedRefresh() {
      needRefresh.value = true;
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      const check = (): void => {
        if (navigator.onLine) void registration.update().catch(() => undefined);
      };
      setInterval(check, UPDATE_CHECK_MS);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) check();
      });
    },
  });
}

/** Called once, from main.ts. */
export function installPwa(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  installed.value =
    window.matchMedia('(display-mode: standalone)').matches ||
    // Safari's own word for it, and the only one an older iOS gives.
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  device.value = detectInstallDevice(navigator.userAgent, navigator.maxTouchPoints);
  dismissed.value = read(DISMISSED_KEY) === '1';
  visits.value = (Number(read(VISITS_KEY)) || 0) + 1;
  write(VISITS_KEY, String(visits.value));

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // keep it for our own button instead of the browser's banner
    promptEvent.value = event as BeforeInstallPromptEvent;
  });
  window.addEventListener('appinstalled', () => {
    installed.value = true;
    promptEvent.value = null;
    sheetOpen.value = false;
  });
  window.addEventListener('online', () => (online.value = true));
  window.addEventListener('offline', () => (online.value = false));

  void registerWorker();
}

export function usePwa(): {
  needRefresh: Ref<boolean>;
  online: Ref<boolean>;
  installed: Ref<boolean>;
  visits: Ref<number>;
  sheetOpen: Ref<boolean>;
  /** The browser can show its own install dialog. */
  canPrompt: ComputedRef<boolean>;
  /** Steps for this browser, when it cannot install by itself. */
  guide: ComputedRef<InstallGuide | null>;
  /** There is something to offer: not installed yet, and a way to install. */
  canInstall: ComputedRef<boolean>;
  /** The reader closed the suggestion; it is not shown again. */
  dismissed: Ref<boolean>;
  install: () => Promise<void>;
  dismissInstall: () => void;
  update: () => Promise<void>;
  postpone: () => void;
} {
  const canPrompt = computed(() => promptEvent.value !== null);
  const guide = computed(() => (device.value ? installGuideFor(device.value) : null));
  const canInstall = computed(() => !installed.value && (canPrompt.value || guide.value !== null));

  return {
    needRefresh,
    online,
    installed,
    visits,
    sheetOpen,
    canPrompt,
    guide,
    canInstall,
    dismissed,
    async install() {
      const event = promptEvent.value;
      if (!event) {
        sheetOpen.value = true;
        return;
      }
      await event.prompt();
      const { outcome } = await event.userChoice;
      // The event can be used once. Either way the suggestion has had its answer.
      promptEvent.value = null;
      if (outcome === 'dismissed') {
        dismissed.value = true;
        write(DISMISSED_KEY, '1');
      }
    },
    dismissInstall() {
      dismissed.value = true;
      write(DISMISSED_KEY, '1');
    },
    async update() {
      needRefresh.value = false;
      await applyUpdate?.(true);
    },
    postpone() {
      needRefresh.value = false;
    },
  };
}
