import { supabase } from './supabase';

/**
 * A realtime channel with a name of its own. Supabase hands back the *same*
 * channel when a name is reused, and adding listeners to one that's already
 * subscribed throws: that was the "Something went wrong" when screens were
 * opened again quickly (e.g. tapping Message on a profile).
 */
export const liveChannel = (name: string) => supabase.channel(`${name}:${Math.random().toString(36).slice(2, 10)}`);
