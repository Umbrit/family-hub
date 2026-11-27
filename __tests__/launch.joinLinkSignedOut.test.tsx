/// <reference types="jest" />
import { launch } from '../test-utils/appMocks';
import { screen, waitFor } from 'expo-router/testing-library';

test('launch: joinLinkSignedOut', async () => {
  const { fatal } = await launch({ signedIn: false, circles: 0, permsDone: false }, '/join?c=123456');
  await waitFor(() => expect(screen.getByText(/Get started/)).toBeTruthy(), { timeout: 8000 });
  expect(fatal).toEqual([]);
});
