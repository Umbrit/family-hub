/// <reference types="jest" />
import { launch } from '../test-utils/appMocks';
import { screen, waitFor } from 'expo-router/testing-library';

test('launch: joinLinkNoCircle', async () => {
  const { fatal } = await launch({ signedIn: true, circles: 0, permsDone: false }, '/join?c=123456');
  await waitFor(() => expect(screen.getByText(/Hi Amrit/)).toBeTruthy(), { timeout: 8000 });
  expect(fatal).toEqual([]);
});
