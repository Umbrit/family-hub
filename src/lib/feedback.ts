/**
 * "Report a bug" and "Feedback & ideas". A report is sent inside the app; the
 * developer gets an email and answers from a private link, and the answer
 * comes back as a notification and in Settings → Your reports.
 */
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';
import type { IconName } from '@/components/ui';
import type { Colors } from './theme';
import { supabase } from './supabase';

export type FeedbackKind = 'bug' | 'idea';
export type FeedbackStatus = 'open' | 'looking' | 'fixed' | 'need_info' | 'closed';
export type Feedback = { id: number; kind: FeedbackKind; message: string; status: FeedbackStatus; created_at: string; updated_at: string };
export type FeedbackMessage = { id: number; feedback_id: number; from_team: boolean; body: string; created_at: string };

export const STATUS: Record<FeedbackStatus, { label: string; icon: IconName; hint: string; tone: (c: Colors) => string }> = {
  open: { label: 'Sent', icon: 'paper-plane', hint: 'You’ll get a notification when there’s a reply.', tone: (c) => c.primary },
  looking: { label: 'Looking into it', icon: 'search', hint: 'We’re on it. You’ll get a notification when there’s news.', tone: (c) => c.warning },
  fixed: { label: 'Fixed', icon: 'checkmark-circle', hint: 'Sorted. Still seeing it? Add a message below.', tone: (c) => c.accent },
  need_info: { label: 'Needs more info', icon: 'help-circle', hint: 'Could you add a few more details below?', tone: (c) => c.warning },
  closed: { label: 'Closed', icon: 'archive', hint: 'Thanks for the feedback.', tone: (c) => c.textMuted },
};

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

/** Sends a report; resolves with its id. */
export async function sendFeedback(kind: FeedbackKind, message: string): Promise<number> {
  const { data, error } = await supabase
    .from('feedback')
    .insert({ kind, message, app_version: appSummary(), device: deviceSummary() })
    .select('id')
    .single();
  if (error) throw error;
  return (data as { id: number }).id;
}

/** Adds more details to one of your reports (the developer is emailed). */
export async function addDetails(feedbackId: number, body: string): Promise<void> {
  const { error } = await supabase.from('feedback_messages').insert({ feedback_id: feedbackId, body });
  if (error) throw error;
}
