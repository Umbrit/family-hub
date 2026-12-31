import { useAuth } from '@/state/auth';
import { getAndReportNow, startSharing, stopSharing } from './location';
import { errorMessage } from './supabase';
import { ui } from './ui';

/** Turn location sharing on or off for yourself. */
export function useToggleSharing() {
  const { updateProfile } = useAuth();
  return async (on: boolean) => {
    try {
      await updateProfile({ sharing_paused: !on });
      if (on) {
        await startSharing();
        await getAndReportNow();
        ui.toast('Location sharing is on');
      } else {
        await stopSharing();
        ui.toast('Location sharing paused', 'info');
      }
    } catch (e) {
      ui.error('Could not update', errorMessage(e));
    }
  };
}
