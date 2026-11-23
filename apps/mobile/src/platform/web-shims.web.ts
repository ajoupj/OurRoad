import { t } from '@modu/copy';
import { AccessibilityInfo, Alert, Linking, Share } from 'react-native';
import { webDialog, type DialogButton } from '../ui/WebDialog.tsx';

type Focusable = {
  focus?: (opts?: { preventScroll?: boolean }) => void;
  hasAttribute?: (name: string) => boolean;
  setAttribute?: (name: string, value: string) => void;
};

let region: { textContent: string | null } | null = null;
let clearTimer: ReturnType<typeof setTimeout> | undefined;

function liveRegion(): { textContent: string | null } | null {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc?.body) return null;
  if (region) return region;
  const el = doc.createElement('div');
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-atomic', 'true');
  el.setAttribute('data-testid', 'web-a11y-live');
  Object.assign(el.style, {
    position: 'absolute',
    width: '1px',
    height: '1px',
    margin: '-1px',
    padding: '0',
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
    border: '0',
  });
  doc.body.appendChild(el);
  region = el;
  return region;
}

function announce(text: string): void {
  const r = liveRegion();
  if (!r) return;
  r.textContent = '';
  setTimeout(() => {
    r.textContent = text;
  }, 50);
  clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    r.textContent = '';
  }, 7_000);
}

let styled = false;
function focusStyle(): void {
  const doc = (globalThis as { document?: Document }).document;
  if (styled || !doc?.head) return;
  styled = true;
  const style = doc.createElement('style');
  style.textContent = '[data-modu-focus-target]:focus{outline:none}';
  doc.head.appendChild(style);
}

function typographyStyle(): void {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc?.head) return;
  const style = doc.createElement('style');
  style.setAttribute('data-modu', 'typography');
  style.textContent = '[dir="auto"]{word-break:keep-all;overflow-wrap:anywhere}';
  doc.head.appendChild(style);
}

function scrollbarStyle(): void {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc?.head) return;
  const style = doc.createElement('style');
  style.setAttribute('data-modu', 'scrollbar');
  style.textContent = '*{scrollbar-width:none}*::-webkit-scrollbar{display:none}';
  doc.head.appendChild(style);
}

let installed = false;

function settingsHint(): void {
  const text = t('web.settings_hint');
  announce(text);
  const alert = (globalThis as { alert?: (m: string) => void }).alert;
  if (typeof alert === 'function') alert(text);
}

export function installWebShims(): void {
  if (installed) return;
  installed = true;
  typographyStyle();
  scrollbarStyle();
  const info = AccessibilityInfo as unknown as Record<string, unknown>;
  info.sendAccessibilityEvent = (node: unknown, type: string) => {
    if (type !== 'focus' || !node || typeof node !== 'object') return;
    const el = node as Focusable;
    if (typeof el.focus !== 'function') return;
    if (el.hasAttribute && el.setAttribute && !el.hasAttribute('tabindex')) {
      el.setAttribute('tabindex', '-1');
      el.setAttribute('data-modu-focus-target', '');
      focusStyle();
    }
    el.focus({ preventScroll: true });
  };
  info.isScreenReaderEnabled = () => Promise.resolve(false);
  info.announceForAccessibility = (text: string) => announce(String(text));
  info.announceForAccessibilityWithOptions = (text: string) => announce(String(text));
  (Linking as unknown as Record<string, unknown>).openSettings = async () => settingsHint();
  (Alert as unknown as Record<string, unknown>).alert = (
    title: string,
    message?: string,
    buttons?: DialogButton[],
  ) => webDialog.show(title, message, buttons);
  (Share as unknown as Record<string, unknown>).share = async (content: {
    message?: string;
    url?: string;
  }) => {
    const text = [content.message, content.url].filter(Boolean).join('\n');
    const nav = (globalThis as { navigator?: WebNavigator }).navigator;
    if (nav?.share) {
      try {
        await nav.share({ text });
        return { action: 'sharedAction' };
      } catch {
        return { action: 'dismissedAction' };
      }
    }
    if (nav?.clipboard?.writeText) {
      try {
        await nav.clipboard.writeText(text);
        announce(t('web.share_copied'));
        webDialog.show(t('web.share_copied'));
        return { action: 'sharedAction' };
      } catch {
        // Offer manual copying if the browser blocks clipboard access.
      }
    }
    webDialog.show(t('web.share_failed'), text, undefined, { selectableMessage: true });
    return { action: 'dismissedAction' };
  };
}

type WebNavigator = {
  share?: (data: { text: string }) => Promise<void>;
  clipboard?: { writeText: (text: string) => Promise<void> };
};
