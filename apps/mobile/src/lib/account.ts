import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import type { ClientProfileRow } from '@ballistic/shared/data/types';
import type { ThemePreference } from '@ballistic/shared/utils/account';
import { deleteAccountUrl, requestAccountDeletion } from '@ballistic/shared/utils/accountDeletion';

import { requireCurrentPassword } from '@/lib/currentPassword';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { useMe, type Me } from '@/lib/useMe';
import { setLocalThemePreference } from '@/theme';

function useUserId() {
  const { session } = useSession();
  const id = session?.user.id;
  if (!id) throw new Error('Signed-in screens need a session');
  return id;
}

// The name of the member's gym (the profile's "Site"). Any signed-in member may read the gyms list (migration 0052); the name rarely changes.
export function useGymName(gymId: string | null | undefined) {
  return useQuery({
    queryKey: ['gym-name', gymId],
    enabled: !!gymId,
    staleTime: 60 * 60_000,
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await supabase.from('gyms').select('name').eq('id', gymId!).maybeSingle();
      if (error) throw error;
      return (data as { name: string } | null)?.name ?? null;
    },
  });
}

// The few profile settings a member owns. Row Level Security lets them change their own row, and nothing else.
// weight_unit (migration 0170, D16): kilograms or stones and pounds for bodyweight and goal weight.
export type ProfileSetting = Partial<Pick<ClientProfileRow, 'notifications_enabled' | 'email_notifications_enabled' | 'deletion_requested_at' | 'weight_unit'>>;

export function useUpdateProfileSetting() {
  const userId = useUserId();
  const qc = useQueryClient();
  const key = ['client-profile', userId];
  return useMutation({
    mutationFn: async (patch: ProfileSetting) => {
      const { data, error } = await supabase.from('client_profiles').update(patch).eq('client_id', userId).select('client_id');
      if (error) throw error;
      if (!data?.length) throw new Error('Your profile could not be updated.');
    },
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<ClientProfileRow | null>(key);
      qc.setQueryData<ClientProfileRow | null>(key, (p) => (p ? { ...p, ...patch } : p));
      return { before };
    },
    onError: (_e, _patch, ctx) => qc.setQueryData(key, ctx?.before),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: async ({ current, password }: { current: string; password: string }) => {
      await requireCurrentPassword(current);
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
    },
  });
}

// Supabase emails a confirmation link; the change only takes effect once it is followed.
export function useChangeEmail() {
  return useMutation({
    mutationFn: async ({ current, email }: { current: string; email: string }) => {
      await requireCurrentPassword(current);
      const { error } = await supabase.auth.updateUser({ email: email.trim() });
      if (error) throw error;
    },
  });
}

// Light / Dark / System: applied on this phone at once, then saved to the profile so it follows them to another device.
export function useSaveTheme() {
  const userId = useUserId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (preference: ThemePreference) => {
      const { error } = await supabase.rpc('set_theme_preference', { p_preference: preference });
      if (error) throw error;
    },
    onMutate: (preference) => setLocalThemePreference(preference),
    onSuccess: (_d, preference) => qc.setQueryData<Me | undefined>(['me', userId], (p) => (p ? { ...p, themePreference: preference } : p)),
  });
}

// On a new phone the saved choice comes down from the profile the first time it is known.
export function useThemeSync() {
  const preference = useMe().data?.themePreference;
  useEffect(() => {
    if (preference) setLocalThemePreference(preference);
  }, [preference]);
}

// ---------- deleting the account (SE21) ----------
// The phone deletes the same way the web does: it asks the web app's server (app/api/phone/delete-account), sending the member's own
// access token; the server deletes exactly that member, with the service-role key that never comes near this app. The server's address
// is EXPO_PUBLIC_WEB_URL. A build without it cannot delete accounts itself, and the card falls back to asking the coach, as before.
const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL;
export const canDeleteAccountInApp = deleteAccountUrl(WEB_URL) != null;

export function useDeleteMyAccount() {
  return useMutation({
    mutationFn: async (confirmation: string) => {
      const { data } = await supabase.auth.getSession();
      const result = await requestAccountDeletion({
        fetch: (url, init) => fetch(url, init),
        webUrl: WEB_URL,
        accessToken: data.session?.access_token,
        confirmation,
      });
      if (!result.ok) {
        // The server refused this sign-in (401), or says the account no longer exists (410: most likely an earlier try deleted it and
        // its answer was lost). Either way the phone must not stay signed in to it: it signs out, which also clears what it kept. A
        // failure that says nothing about the account (offline, the server busy) leaves the member signed in to try again.
        if (result.signInAgain || result.gone) await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
        throw new Error(result.error);
      }
      // The account is gone: sign out on this phone only (the server has already ended the login). SessionProvider then clears
      // everything of the member's that was kept on the phone (cached screens, drafts, writes waiting to be sent, the push token).
      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    },
  });
}
