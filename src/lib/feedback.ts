/**
 * "Report a bug" and "Send feedback": the message is saved on the family
 * server (table `feedback`) and the phone's email app opens addressed to the
 * developer with the app version and phone model filled in.
 */
import * as Application from 'expo-application';
import * as Linking from 'expo-linking';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';
import { supabase } from './supabase';

/** where bug reports and feedback are emailed (change it here) */
export const FEEDBACK_EMAIL = 'robloxamrit@gmail.com';

export type FeedbackKind = 'bug' | 'idea';

export function deviceSummary(): string {
  const k = (Platform.constants ?? {}) as { Manufacturer?: string; Model?: string; Release?: string };
  const phone = [k.Manufacturer, k.Model].filter(Boolean).join(' ');
  const os = Platform.OS === 'android' ? `Android ${k.Release ?? Platform.Version}` : `${Platform.OS} ${Platform.Version}`;
  return [phone, os].filter(Boolean).join(' · ');
}

export function appSummary(): string {
  const id = Updates.updateId ? Updates.updateId.slice(0, 8) : 'built-in';
  return `Family Hub ${Application.nativeApplicationVersion ?? ''} (update ${id})`.replace('  ', ' ');
}

/** Returns 'email' when the email app opened, 'saved' when only the server copy went. */
export async function sendFeedback(kind: FeedbackKind, message: string): Promise<'email' | 'saved'> {
  const app = appSummary();
  const device = deviceSummary();
  const saved = supabase
    .from('feedback')
    .insert({ kind, message, app_version: app, device })
    .then(
      ({ error }) => !error,
      () => false,
    );
  const subject = kind === 'bug' ? 'Family Hub bug report' : 'Family Hub feedback';
  const body = `${message}\n\n—\n${app}\n${device}`;
  try {
    await Linking.openURL(`mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
    return 'email';
  } catch {
    if (!(await saved)) throw new Error('No email app found and the server could not be reached');
    return 'saved';
  }
}
