/**
 * In-memory stand-in for the Supabase client, used ONLY by the browser preview
 * (FH_DEMO=1, see metro.config.js). Never bundled into the app.
 */
type Row = Record<string, any>;

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const ME = 'u-me';


const still = (lat: number, lng: number, from: number, to: number) =>
  Array.from({ length: Math.floor((from - to) / 4) + 1 }, (_, i) => ({ user_id: 'u-dad', lat: lat + ((i % 3) - 1) * 0.00005, lng, recorded_at: ago(from - i * 4) }));
const walk = (la: number, ln: number, lb: number, lm: number, from: number, to: number) =>
  Array.from({ length: 60 }, (_, i) => {
    const f = i / 59;
    return { user_id: 'u-dad', lat: la + (lb - la) * f + Math.sin(f * Math.PI) * 0.0012, lng: ln + (lm - ln) * f, recorded_at: ago(from - f * (from - to)) };
  });

const day = (d: number, h: number, m = 0) => { const x = new Date(now); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x.toISOString(); };
const ev = (id: string, emoji: string, title: string, starts_at: string, more: Row = {}): Row => ({ id, circle_id: 'c-fam', emoji, title, starts_at, ends_at: null, all_day: false, tz: 'Europe/London', place_id: null, place_name: null, lat: null, lng: null, notes: null, repeats: 'never', remind_min: 60, created_by: ME, ...more });
const db: Record<string, Row[]> = {
  profile_photos: [
    { user_id: 'u-mum', data: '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' },
    { user_id: ME, data: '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' },
    { user_id: 'u-dad', data: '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' },
  ],
  events: [
    ev('ev1', '🍽️', 'Dinner at The Bull', new Date(now + 100 * 60_000).toISOString(), { place_name: 'The Bull, Richmond', lat: 51.4572, lng: -0.3065, notes: 'Table booked under Chawla. Mum is bringing the cake!', created_by: 'u-mum' }),
    ev('ev2', '⚽', 'Arjun’s football', day(1, 10, 30), { ends_at: day(1, 12), place_id: 'p-gym', place_name: 'Gym', lat: 51.4712, lng: -0.3189, repeats: 'weekly' }),
    ev('ev3', '🎂', 'Nani’s birthday', day(4, 0), { all_day: true, repeats: 'yearly', remind_min: 1440 }),
    ev('ev4', '✈️', 'Fly to Goa', day(24, 9, 15), { place_name: 'Heathrow T5', lat: 51.472, lng: -0.488 }),
    ev('ev5', '🎬', 'Film night', day(-3, 19)),
  ],
  event_replies: [
    { event_id: 'ev1', user_id: 'u-mum', status: 'yes' }, { event_id: 'ev1', user_id: 'u-dad', status: 'yes' }, { event_id: 'ev1', user_id: ME, status: 'yes' }, { event_id: 'ev1', user_id: 'u-arjun', status: 'maybe' },
    { event_id: 'ev2', user_id: 'u-dad', status: 'yes' }, { event_id: 'ev2', user_id: 'u-priya', status: 'no' }, { event_id: 'ev3', user_id: ME, status: 'yes' }, { event_id: 'ev4', user_id: ME, status: 'yes' }, { event_id: 'ev4', user_id: 'u-mum', status: 'yes' },
  ],
  profiles: [
    { photo_at: '2026-12-31', id: ME, display_name: 'Amrit', avatar_color: '#6C5CE7', sharing_paused: false, notify_low_battery: true, notify_chat: true, notify_drives: false },
    { photo_at: '2026-12-31', id: 'u-mum', display_name: 'Mum', avatar_color: '#E84393', sharing_paused: false, notify_low_battery: true, notify_chat: true, notify_drives: false },
    { photo_at: '2026-12-31', id: 'u-dad', display_name: 'Dad', avatar_color: '#0984E3', sharing_paused: false, notify_low_battery: true, notify_chat: true, notify_drives: false },
    { id: 'u-priya', display_name: 'Priya', avatar_color: '#00B894', sharing_paused: false, notify_low_battery: true, notify_chat: true, notify_drives: false },
    { id: 'u-arjun', display_name: 'Arjun', avatar_color: '#E17055', sharing_paused: false, notify_low_battery: true, notify_chat: true, notify_drives: false },
  ],
  circles: [
    { id: 'c-fam', name: 'Chawla Fam', invite_code: '482916', created_by: ME },
    { id: 'c-gp', name: 'Grandparents', invite_code: '730251', created_by: 'u-mum' },
  ],
  circle_members: [
    ...[ME, 'u-mum', 'u-dad', 'u-priya', 'u-arjun'].map((u, i) => ({ circle_id: 'c-fam', user_id: u, role: i === 0 ? 'admin' : 'member', joined_at: ago(10000 - i) })),
    { circle_id: 'c-gp', user_id: ME, role: 'member', joined_at: ago(5000) },
    { circle_id: 'c-gp', user_id: 'u-mum', role: 'admin', joined_at: ago(6000) },
  ],
  member_locations: [
    { user_id: ME, lat: 51.4613, lng: -0.3037, accuracy: 8, speed: 0, heading: 0, battery: 0.78, is_charging: false, is_driving: false, activity: 'still', place_id: 'p-home', updated_at: ago(1) },
    { user_id: 'u-mum', lat: 51.4617, lng: -0.3046, accuracy: 10, speed: 0, heading: 0, battery: 0.54, is_charging: true, is_driving: false, activity: 'still', place_id: 'p-home', updated_at: ago(3) },
    { user_id: 'u-dad', lat: 51.4795, lng: -0.2632, accuracy: 12, speed: 14.3, heading: 60, battery: 0.66, is_charging: false, is_driving: true, activity: 'driving', vehicle: 'car', riding_with: ['u-priya'], place_id: null, updated_at: ago(0.5) },
    { user_id: 'u-priya', lat: 51.4793, lng: -0.2635, accuracy: 9, speed: 14.1, heading: 60, battery: 0.91, is_charging: false, is_driving: true, activity: 'driving', vehicle: 'car', riding_with: ['u-dad'], place_id: null, updated_at: ago(0.6) },
    { user_id: 'u-arjun', lat: 51.4702, lng: -0.3168, accuracy: 12, speed: 31, heading: 270, battery: 0.12, is_charging: false, is_driving: true, activity: 'driving', vehicle: 'train', riding_with: [], place_id: null, updated_at: ago(1) },
  ],
  places: [
    { id: 'p-home', circle_id: 'c-fam', name: 'Home', icon: 'home', lat: 51.4615, lng: -0.304, radius: 150, address: '12 Kew Road', created_by: ME, created_at: ago(9000) },
    { id: 'p-school', circle_id: 'c-fam', name: 'School', icon: 'school', lat: 51.4487, lng: -0.3258, radius: 200, address: 'Twickenham Academy', created_by: ME, created_at: ago(8000) },
    { id: 'p-work', circle_id: 'c-fam', name: "Dad's work", icon: 'briefcase', lat: 51.5033, lng: -0.2194, radius: 250, address: 'Hammersmith', created_by: 'u-dad', created_at: ago(7000) },
    { id: 'p-gym', circle_id: 'c-fam', name: 'Gym', icon: 'barbell', lat: 51.4712, lng: -0.3189, radius: 100, address: 'Old Deer Park', created_by: 'u-arjun', created_at: ago(6000) },
  ],
  place_alert_prefs: [],
  messages: [
    { id: 'm1', circle_id: 'c-fam', user_id: 'u-priya', kind: 'system', body: 'Priya joined the circle', lat: null, lng: null, created_at: ago(2900) },
    { id: 'm2', circle_id: 'c-fam', user_id: 'u-mum', kind: 'text', body: 'Who wants pizza tonight? 🍕', lat: null, lng: null, created_at: ago(95) },
    { id: 'm3', circle_id: 'c-fam', user_id: 'u-arjun', kind: 'text', body: 'Me!! Can I bring Sam?', lat: null, lng: null, created_at: ago(92) },
    { id: 'm4', circle_id: 'c-fam', user_id: ME, kind: 'text', body: 'Yes, I’ll pick it up on the way home', lat: null, lng: null, created_at: ago(90) },
    { id: 'm5', circle_id: 'c-fam', user_id: 'u-priya', kind: 'checkin', body: 'Made it to practice 👍', lat: 51.4489, lng: -0.3263, created_at: ago(40) },
    { id: 'm6', circle_id: 'c-fam', user_id: 'u-dad', kind: 'text', body: 'Leaving work now, home by 6', lat: null, lng: null, created_at: ago(8) },
  ],
  lists: [
    { id: 'l1', circle_id: 'c-fam', title: 'Groceries', emoji: '🛒', created_by: 'u-mum', created_at: ago(3000) },
    { id: 'l2', circle_id: 'c-fam', title: 'Weekend jobs', emoji: '🧹', created_by: ME, created_at: ago(2000) },
  ],
  list_items: [
    { id: 'i1', list_id: 'l1', text: 'Milk', done: false, created_by: 'u-mum', done_by: null, created_at: ago(300) },
    { id: 'i2', list_id: 'l1', text: 'Eggs (12)', done: false, created_by: 'u-mum', done_by: null, created_at: ago(290) },
    { id: 'i3', list_id: 'l1', text: 'Basmati rice', done: false, created_by: 'u-dad', done_by: null, created_at: ago(200) },
    { id: 'i4', list_id: 'l1', text: 'Bread', done: true, created_by: 'u-mum', done_by: ME, created_at: ago(400) },
    { id: 'i5', list_id: 'l1', text: 'Bananas', done: true, created_by: 'u-priya', done_by: 'u-dad', created_at: ago(500) },
    { id: 'i6', list_id: 'l2', text: 'Mow the lawn', done: false, created_by: ME, done_by: null, created_at: ago(100) },
  ],
  notifications: [
    { id: 'n1', user_id: ME, circle_id: 'c-fam', kind: 'place', title: 'School', body: 'Priya arrived at School', data: { users: ['u-priya'] }, read: false, created_at: ago(6) },
    { id: 'n2', user_id: ME, circle_id: 'c-fam', kind: 'place', title: 'Home', body: 'Dad & Mum left Home together', data: { users: ['u-dad', 'u-mum'] }, read: false, created_at: ago(55) },
    { id: 'n3', user_id: ME, circle_id: 'c-fam', kind: 'battery', title: 'Low battery', body: "Arjun's phone is at 12%", data: { user_id: 'u-arjun' }, read: true, created_at: ago(14) },
    { id: 'n4', user_id: ME, circle_id: 'c-fam', kind: 'checkin', title: 'Priya checked in', body: 'Made it to practice 👍', data: { user_id: 'u-priya' }, read: true, created_at: ago(40) },
    { id: 'n5', user_id: ME, circle_id: 'c-fam', kind: 'chat', title: 'Dad', body: 'Leaving work now, home by 6', data: {}, read: true, created_at: ago(8) },
  ],
  trips: [
    { id: 't1', user_id: 'u-dad', status: 'active', started_at: ago(9), ended_at: null, start_lat: 51.5033, start_lng: -0.2194, end_lat: 51.4795, end_lng: -0.2632, distance_m: 4200, max_speed: 17.8, passengers: [], mode: 'drive' },
    { id: 't2', user_id: 'u-dad', status: 'done', started_at: ago(560), ended_at: ago(531), start_lat: 51.4615, start_lng: -0.304, end_lat: 51.5033, end_lng: -0.2194, distance_m: 9800, max_speed: 22.4, passengers: ['u-mum'], mode: 'drive' },
    { id: 't3', user_id: 'u-dad', status: 'done', started_at: ago(640), ended_at: ago(615), start_lat: 51.4615, start_lng: -0.304, end_lat: 51.4689, end_lng: -0.2967, distance_m: 1900, max_speed: 1.9, passengers: [], mode: 'walk' },
    { id: 't4', user_id: 'u-arjun', status: 'active', started_at: ago(12), ended_at: null, start_lat: 51.4712, start_lng: -0.3189, end_lat: 51.4702, end_lng: -0.3168, distance_m: 2300, max_speed: 7.1, passengers: [], mode: 'cycle' },
  ],
  place_events: [
    { id: 'e1', place_id: 'p-work', user_id: 'u-dad', event_type: 'leave', occurred_at: ago(9), status: 'sent', companions: ['u-dad'] },
    { id: 'e2', place_id: 'p-work', user_id: 'u-dad', event_type: 'arrive', occurred_at: ago(531), status: 'sent', companions: ['u-dad', 'u-mum'] },
    { id: 'e3', place_id: 'p-home', user_id: 'u-dad', event_type: 'leave', occurred_at: ago(560), status: 'sent', companions: ['u-dad', 'u-mum'] },
  ],
  location_history: [
    // at home, a walk to the shops and back, then the drives below with a day at work in between
    ...still(51.4615, -0.304, 760, 640),
    ...walk(51.4615, -0.304, 51.4689, -0.2967, 640, 615),
    ...still(51.4689, -0.2967, 615, 597),
    ...walk(51.4689, -0.2967, 51.4615, -0.304, 597, 575),
    ...still(51.4615, -0.304, 575, 560),
    ...still(51.5033, -0.2194, 531, 9),
  ].concat(Array.from({ length: 40 }, (_, i) => {
    const f = i / 39;
    return { user_id: 'u-dad', lat: 51.4615 + (51.5033 - 51.4615) * f + Math.sin(f * 9) * 0.002, lng: -0.304 + (-0.2194 + 0.304) * f, recorded_at: ago(560 - f * 29) };
  })).concat(
    Array.from({ length: 20 }, (_, i) => {
      const f = i / 19;
      return { user_id: 'u-dad', lat: 51.5033 + (51.4795 - 51.5033) * f, lng: -0.2194 + (-0.2632 + 0.2194) * f + Math.sin(f * 6) * 0.002, recorded_at: ago(9 - f * 8.5) };
    }),
  ),
  no_show_alerts: [{ id: 'ns1', owner_id: ME, subject_id: 'u-priya', place_id: 'p-school', at_time: '08:45:00', days: [1, 2, 3, 4, 5], on_date: null, grace_min: 10, enabled: true }],
  inactivity_alerts: [{ id: 'ia1', owner_id: ME, subject_id: 'u-priya', hours: 6, enabled: true }],
  phone_rings: [],
  push_tokens: [],
  client_errors: [],
  member_nicknames: [],
  eta_watches: [
    { id: 'eta1', circle_id: 'c-fam', subject_id: 'u-dad', created_by: ME, dest_name: 'Home', dest_lat: 51.4615, dest_lng: -0.304, place_id: 'p-home', active: true, eta_seconds: 1140, distance_m: 9400, route: [[-0.2632, 51.4795], [-0.27, 51.475], [-0.285, 51.468], [-0.296, 51.463], [-0.304, 51.4615]], computed_at: new Date().toISOString(), arrived_at: null, created_at: ago(5) },
  ],
  feedback: [
    { id: 1, user_id: ME, kind: 'bug', message: 'The map stayed on the US when I added a new place', status: 'fixed', created_at: ago(1500), updated_at: ago(90) },
    { id: 2, user_id: ME, kind: 'idea', message: 'Could it remind someone if they forget to check in after school?', status: 'looking', created_at: ago(300), updated_at: ago(45) },
  ],
  feedback_messages: [
    { id: 11, feedback_id: 1, from_team: true, body: 'Thanks for spotting this! It’s fixed in today’s update: new places now open right where you are.', created_at: ago(90) },
    { id: 12, feedback_id: 2, from_team: true, body: 'Great idea, we’re working on it.', created_at: ago(45) },
  ],
};

type Filter = (r: Row) => boolean;

class Query implements PromiseLike<{ data: any; error: null; count?: number }> {
  private filters: Filter[] = [];
  private orderKey: string | null = null;
  private asc = true;
  private max = Infinity;
  private from = 0;
  private one: 'single' | 'maybe' | null = null;
  private mode: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
  private payload: any = null;
  private cols = '*';
  private head = false;
  private returning = false;
  constructor(private table: string) {}

  select(cols = '*', opts?: { count?: string; head?: boolean }) {
    if (this.mode === 'select') this.cols = cols;
    else this.returning = true;
    this.head = !!opts?.head;
    return this;
  }
  insert(v: any) { this.mode = 'insert'; this.payload = v; return this; }
  upsert(v: any) {
    if (this.table === 'event_replies') db.event_replies = db.event_replies.filter((r) => r.event_id !== v.event_id || r.user_id !== v.user_id);
    this.mode = 'upsert'; this.payload = v; return this;
  }
  update(v: any) { this.mode = 'update'; this.payload = v; return this; }
  delete() { this.mode = 'delete'; return this; }
  eq(k: string, v: any) { this.filters.push((r) => r[k] === v); return this; }
  is(k: string, v: any) { this.filters.push((r) => (v === null ? r[k] == null : r[k] === v)); return this; }
  or(expr: string) {
    // only the private-chat pair filter is used: and(user_id.eq.A,to_user.eq.B),and(...)
    if (!expr.includes('and(')) return this; // e.g. accuracy filters: keep everything
    const groups = [...expr.matchAll(/and\(user_id\.eq\.([^,]+),to_user\.eq\.([^)]+)\)/g)];
    this.filters.push((r) => groups.some((g) => r.user_id === g[1] && r.to_user === g[2]));
    return this;
  }
  neq(k: string, v: any) { this.filters.push((r) => r[k] !== v); return this; }
  in(k: string, v: any[]) { this.filters.push((r) => v.includes(r[k])); return this; }
  gt(k: string, v: any) { this.filters.push((r) => r[k] > v); return this; }
  gte(k: string, v: any) { this.filters.push((r) => r[k] >= v); return this; }
  lt(k: string, v: any) { this.filters.push((r) => r[k] < v); return this; }
  lte(k: string, v: any) { this.filters.push((r) => r[k] <= v); return this; }
  order(k: string, o?: { ascending?: boolean }) { this.orderKey = k; this.asc = o?.ascending !== false; return this; }
  range(a: number, b: number) { this.from = a; this.max = b - a + 1; return this; }
  limit(n: number) { this.max = n; return this; }
  single() { this.one = 'single'; return this; }
  maybeSingle() { this.one = 'maybe'; return this; }

  private run() {
    const t = (db[this.table] ??= []);
    if (this.mode === 'insert' || this.mode === 'upsert') {
      const rows = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((r: Row) => ({
        id: `${this.table}-${Math.random().toString(36).slice(2, 8)}`,
        created_at: new Date().toISOString(),
        done: this.table === 'list_items' ? false : undefined,
        ...r,
      }));
      t.push(...rows);
      return this.shape(rows);
    }
    const match = t.filter((r) => this.filters.every((f) => f(r)));
    if (this.mode === 'update') {
      match.forEach((r) => Object.assign(r, this.payload));
      return this.shape(match);
    }
    if (this.mode === 'delete') {
      db[this.table] = t.filter((r) => !match.includes(r));
      return this.shape(match);
    }
    let rows = [...match];
    if (this.orderKey) {
      const k = this.orderKey;
      rows.sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (this.asc ? 1 : -1));
    }
    rows = rows.slice(this.from, this.from + this.max).map((r) => this.join(r));
    return this.shape(rows);
  }

  private join(r: Row): Row {
    if (this.table === 'circle_members' && this.cols.includes('circles(')) {
      return { ...r, circles: db.circles.find((c) => c.id === r.circle_id) ?? null };
    }
    if (this.table === 'events') return { ...r, event_replies: db.event_replies.filter((x) => x.event_id === r.id) };
    if (this.table === 'lists' && this.cols.includes('list_items(')) {
      return { ...r, list_items: db.list_items.filter((i) => i.list_id === r.id).map((i) => ({ done: i.done })) };
    }
    return { ...r };
  }

  private shape(rows: Row[]) {
    if (this.head) return { data: null, error: null, count: rows.length };
    if (this.one) return { data: rows[0] ?? null, error: null };
    return { data: this.mode === 'select' || this.returning ? rows : null, error: null, count: rows.length };
  }

  then<A = any, B = never>(ok?: ((v: any) => A | PromiseLike<A>) | null, bad?: ((e: any) => B | PromiseLike<B>) | null) {
    return new Promise((r) => setTimeout(r, 30)).then(() => this.run()).then(ok, bad);
  }
}

const channel: any = { on: () => channel, subscribe: () => channel, unsubscribe() {} };
const session = { access_token: 'demo', refresh_token: 'demo', user: { id: ME, email: 'amrit@example.com' } };

const rpcs: Record<string, (a: any) => any> = {
  get_invite: (a) => [{ code: db.circles.find((c) => c.id === a.p_circle)?.invite_code ?? '482916', expires_at: new Date(now + 6 * 864e5).toISOString() }],
  regenerate_invite_code: () => '615203',
  create_circle: (a) => {
    const c = { id: `c-${Date.now()}`, name: a.p_name, invite_code: '102938', created_by: ME };
    db.circles.push(c);
    db.circle_members.push({ circle_id: c.id, user_id: ME, role: 'admin', joined_at: new Date().toISOString() });
    return c;
  },
  set_profile_photo: (a) => {
    db.profile_photos = db.profile_photos.filter((r) => r.user_id !== ME);
    if (a.p_data) db.profile_photos.push({ user_id: ME, data: a.p_data });
    const at = a.p_data ? new Date().toISOString() : null;
    db.profiles[0].photo_at = at;
    return at;
  },
  join_circle: () => null,
  report_locations: () => ({ accepted: 1, device: 'active' }),
  device_status: () => ({ state: (globalThis as any).__FH_DEVICE ?? 'active', new: false, active_label: 'Pixel 8' }),
  use_this_device: () => { (globalThis as any).__FH_DEVICE = 'active'; return null; },
};

export const supabase: any = {
  auth: {
    getSession: async () => ({ data: { session } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    startAutoRefresh() {},
    stopAutoRefresh() {},
    signOut: async () => ({ error: null }),
    signInWithPassword: async () => ({ data: { session }, error: null }),
    signUp: async () => ({ data: { session }, error: null }),
    updateUser: async () => ({ data: {}, error: null }),
    resetPasswordForEmail: async () => ({ data: {}, error: null }),
    exchangeCodeForSession: async () => ({ data: { session }, error: null }),
  },
  from: (t: string) => new Query(t),
  rpc: async (name: string, args: any) => ({ data: rpcs[name]?.(args ?? {}) ?? null, error: null }),
  channel: () => channel,
  removeChannel() {},
};

export type ServerConfig = { url: string; key: string };
export const isBaked = true;
export const ensureServerConfig = async () => true;
export const serverConfig = (): ServerConfig => ({ url: 'https://demo.supabase.co', key: 'demo' });
export const saveServerConfig = async () => undefined;
export const clearServerConfig = async () => undefined;
export const makeSetupCode = () => null;
export const parseSetupCode = () => null;
export function errorMessage(e: unknown): string {
  if (!e) return 'Something went wrong';
  if (typeof e === 'string') return e;
  if (typeof e === 'object' && e && 'message' in e) return String((e as { message: unknown }).message);
  return 'Something went wrong';
}
