/// <reference types="jest" />
import { launch } from '../test-utils/appMocks';
import { screen, waitFor } from 'expo-router/testing-library';

test('launch: ready', async () => {
  const { fatal } = await launch({ signedIn: true, circles: 1, permsDone: true }, '/');
  await waitFor(() => expect(screen.getByText(/Invite family/)).toBeTruthy(), { timeout: 8000 });
  expect(fatal).toEqual([]);
});
