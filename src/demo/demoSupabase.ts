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

const db: Record<string, Row[]> = {
  profiles: [
    { id: ME, display_name: 'Amrit', avatar_color: '#6C5CE7', sharing_paused: false, notify_low_battery: true, notify_chat: true, notify_drives: false },
    { id: 'u-mum', display_name: 'Mum', avatar_color: '#E84393', sharing_paused: false, notify_low_battery: true, notify_chat: true, notify_drives: false },
    { id: 'u-dad', display_name: 'Dad', avatar_color: '#0984E3', sharing_paused: false, notify_low_battery: true, notify_chat: true, notify_drives: false },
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
    { user_id: 'u-dad', lat: 51.4795, lng: -0.2632, accuracy: 12, speed: 14.3, heading: 60, battery: 0.66, is_charging: false, is_driving: true, activity: 'driving', place_id: null, updated_at: ago(0.5) },
    { user_id: 'u-priya', lat: 51.4489, lng: -0.3263, accuracy: 9, speed: 0, heading: 0, battery: 0.91, is_charging: false, is_driving: false, activity: 'still', place_id: 'p-school', updated_at: ago(6) },
    { user_id: 'u-arjun', lat: 51.4702, lng: -0.3168, accuracy: 12, speed: 5.4, heading: 90, battery: 0.12, is_charging: false, is_driving: false, activity: 'cycling', place_id: null, updated_at: ago(1) },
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
  upsert(v: any) { this.mode = 'upsert'; this.payload = v; return this; }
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
