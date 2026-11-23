export function guardClickAfterDrag(element: HTMLElement, state: { dragged: boolean }) {
  const reset = () => {
    state.dragged = false;
  };
  const captureClick = (event: MouseEvent) => {
    if (!state.dragged || event.detail === 0) return;
    reset();
    event.preventDefault();
    event.stopPropagation();
  };
  element.addEventListener('pointerdown', reset, true);
  element.addEventListener('click', captureClick, true);
  return () => {
    element.removeEventListener('pointerdown', reset, true);
    element.removeEventListener('click', captureClick, true);
  };
}
