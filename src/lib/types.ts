export type Profile = {
  id: string;
  display_name: string;
  avatar_color: string;
  /** when their photo last changed; null = no photo */
  photo_at?: string | null;
  sharing_paused: boolean;
  notify_low_battery: boolean;
  notify_chat: boolean;
  notify_drives: boolean;
};

export type Circle = { id: string; name: string; invite_code: string; created_by: string | null };

export type CircleMember = { circle_id: string; user_id: string; role: 'admin' | 'member'; joined_at: string };

export type MemberLocation = {
  user_id: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  battery: number | null;
  is_charging: boolean | null;
  is_driving: boolean;
  /** live transport mode (server-detected); older rows may not have it */
  activity?: 'still' | 'walking' | 'running' | 'cycling' | 'driving' | 'flying';
  /** in a car or train right now; null = not in one */
  vehicle?: 'car' | 'train' | null;
  /** who was in it with them at this fix */
  riding_with?: string[];
  place_id: string | null;
  updated_at: string;
};

export type Place = {
  id: string;
  circle_id: string;
  name: string;
  icon: string;
  lat: number;
  lng: number;
  radius: number;
  address: string | null;
  created_by: string | null;
};

export type AlertPref = {
  user_id: string;
  place_id: string;
  subject_id: string;
  notify_arrive: boolean;
  notify_leave: boolean;
};

export type Trip = {
  id: string;
  user_id: string;
  status: 'active' | 'done';
  started_at: string;
  ended_at: string | null;
  start_lat: number | null;
  start_lng: number | null;
  end_lat: number | null;
  end_lng: number | null;
  distance_m: number;
  max_speed: number;
  passengers: string[];
  mode?: 'walk' | 'run' | 'cycle' | 'drive' | 'fly';
  /** a 'drive' that followed a railway line */
  rail?: boolean;
};

export type PlaceEvent = {
  id: string;
  place_id: string;
  user_id: string;
  event_type: 'arrive' | 'leave';
  occurred_at: string;
  status: 'pending' | 'sent' | 'suppressed';
  companions: string[];
};

export type Message = {
  id: string;
  circle_id: string;
  user_id: string | null;
  /** set for a private chat: the only other person who can see it */
  to_user?: string | null;
  kind: 'text' | 'checkin' | 'sos' | 'system';
  body: string;
  lat: number | null;
  lng: number | null;
  created_at: string;
};

export type List = { id: string; circle_id: string; title: string; emoji: string; created_at: string };
export type ListItem = {
  id: string;
  list_id: string;
  text: string;
  done: boolean;
  created_by: string | null;
  done_by: string | null;
  created_at: string;
};

export type AppNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  read: boolean;
  created_at: string;
};

export type Member = Profile & { role: 'admin' | 'member'; location: MemberLocation | null; /** their own name (display_name may be your nickname for them) */ real_name: string };
