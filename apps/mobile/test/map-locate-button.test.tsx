import { fireEvent, render } from '@testing-library/react-native';
import { MapLocateButton } from '../src/features/map/MapLocateButton.tsx';

test('the location button visibly waits for a fix while keeping its accessible control', async () => {
  const onPress = jest.fn();
  const renderButton = (busy: boolean) => (
    <MapLocateButton sheetHeight={120} testID="locate" busy={busy} onPress={onPress} />
  );
  const view = await render(renderButton(false));
  const button = view.getByRole('button');
  expect(view.queryByTestId('locate-busy', { includeHiddenElements: true })).toBeNull();
  await fireEvent.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);

  await view.rerender(renderButton(true));
  expect(view.getByRole('button')).toBeDisabled();
  expect(view.getByTestId('locate-busy', { includeHiddenElements: true })).toBeOnTheScreen();
  await fireEvent.press(view.getByRole('button'));
  expect(onPress).toHaveBeenCalledTimes(1);

  await view.rerender(renderButton(false));
  expect(view.getByRole('button')).toBeEnabled();
  expect(view.queryByTestId('locate-busy', { includeHiddenElements: true })).toBeNull();
});
