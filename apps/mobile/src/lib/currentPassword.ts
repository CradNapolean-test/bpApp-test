import { createClient } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

// SE22 (as on the web, lib/currentPassword.ts): changing your password or email asks for your current password first, so a phone
// left signed in cannot be used to take the login over. The check signs in once more with a separate client that keeps nothing
// (no stored session), so this phone's own session is untouched, then ends that extra session.

export const NEED_CURRENT_PASSWORD = 'Enter your current password.';
export const WRONG_CURRENT_PASSWORD = 'That is not your current password.';
export const TOO_MANY_TRIES = 'Too many tries. Wait a few minutes, then try again.';
export const COULD_NOT_CHECK = 'We could not check your current password. Please try again.';

type SignInError = { code?: string; status?: number; message?: string } | null;

export function currentPasswordProblem(error: SignInError): string | null {
  if (!error) return null;
  if (error.status === 429 || error.code === 'over_request_rate_limit') return TOO_MANY_TRIES;
  if (error.code === 'invalid_credentials' || error.status === 400) return WRONG_CURRENT_PASSWORD;
  return COULD_NOT_CHECK;
}

// What is wrong with a password change before anything is sent, or null.
export function newPasswordProblem(current: string, next: string, confirm: string): string | null {
  if (!current) return NEED_CURRENT_PASSWORD;
  if (next.length < 8) return 'Password must be at least 8 characters.';
  if (next !== confirm) return 'Passwords do not match.';
  if (next === current) return 'The new password is the same as your current one.';
  return null;
}

// Throws a Error with the sentence to show when `password` is not the signed-in member's current password.
export async function requireCurrentPassword(password: string): Promise<void> {
  if (!password) throw new Error(NEED_CURRENT_PASSWORD);
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email;
  if (!email) throw new Error(COULD_NOT_CHECK);
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL!;
  const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  const checker = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'bp-current-password-check' },
  }).auth;
  let problem: string | null;
  try {
    const { error } = await checker.signInWithPassword({ email, password });
    problem = currentPasswordProblem(error);
    if (!problem) await checker.signOut({ scope: 'local' }).catch(() => undefined);
  } catch {
    problem = COULD_NOT_CHECK;
  }
  if (problem) throw new Error(problem);
}
