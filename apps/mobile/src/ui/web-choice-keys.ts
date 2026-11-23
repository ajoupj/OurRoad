import { Platform, type ViewProps } from 'react-native';

type ChoiceKeyEvent = Pick<
  KeyboardEvent,
  | 'key'
  | 'repeat'
  | 'target'
  | 'currentTarget'
  | 'altKey'
  | 'ctrlKey'
  | 'metaKey'
  | 'preventDefault'
  | 'stopPropagation'
>;

function activateOnSpace(event: ChoiceKeyEvent, target: HTMLElement): void {
  if (event.key !== ' ' || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) target.click();
}

function choiceKeyDown(event: ChoiceKeyEvent, role: 'radio' | 'tab'): void {
  const group = event.currentTarget;
  const target = event.target;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (!(group instanceof HTMLElement) || !(target instanceof HTMLElement)) return;
  const selector = `[role="${role}"]`;
  const active = target.closest<HTMLElement>(selector);
  const groupRole = role === 'radio' ? 'radiogroup' : 'tablist';
  if (!active || active.closest(`[role="${groupRole}"]`) !== group) return;

  if (event.key === ' ') {
    activateOnSpace(event, active);
    return;
  }

  const items = Array.from(
    group.querySelectorAll<HTMLElement>(`${selector}:not([aria-disabled="true"])`),
  );
  const current = items.indexOf(active);
  if (current === -1) return;
  let next: number;
  switch (event.key) {
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = items.length - 1;
      break;
    case 'ArrowLeft':
    case 'ArrowUp':
      if (role === 'tab' && event.key === 'ArrowUp') return;
      next = (current + items.length - 1) % items.length;
      break;
    case 'ArrowRight':
    case 'ArrowDown':
      if (role === 'tab' && event.key === 'ArrowDown') return;
      next = (current + 1) % items.length;
      break;
    default:
      return;
  }
  event.preventDefault();
  event.stopPropagation();
  const nextItem = items[next]!;
  nextItem.focus({ preventScroll: true });
  if (role === 'radio') nextItem.click();
}

const web = Platform.OS === 'web';
function webKeys(handler: (event: ChoiceKeyEvent) => void): Pick<ViewProps, 'onKeyDown'> {
  return web ? { onKeyDown: (event) => handler(event as unknown as ChoiceKeyEvent) } : {};
}

export const tablistKeys = webKeys((event) => choiceKeyDown(event, 'tab'));
export const radioGroupKeys = webKeys((event) => choiceKeyDown(event, 'radio'));
export const spaceActivationKeys = webKeys((event) => {
  if (event.currentTarget instanceof HTMLElement) activateOnSpace(event, event.currentTarget);
});

export const choiceTabIndex = (selected: boolean): { tabIndex?: 0 | -1 } =>
  web ? { tabIndex: selected ? 0 : -1 } : {};
