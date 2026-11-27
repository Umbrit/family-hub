/// <reference types="jest" />
import { launch } from '../test-utils/appMocks';
import { screen, waitFor } from 'expo-router/testing-library';

test('launch: needsPerms', async () => {
  const { fatal } = await launch({ signedIn: true, circles: 1, permsDone: false }, '/');
  await waitFor(() => expect(screen.getByText(/Set up sharing/)).toBeTruthy(), { timeout: 8000 });
  expect(fatal).toEqual([]);
});
