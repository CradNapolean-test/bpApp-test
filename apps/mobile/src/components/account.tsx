import { useState } from 'react';
import { Pressable, Switch, View } from 'react-native';

import { initialsOf, THEME_OPTIONS, validateNewEmail, type ThemePreference } from '@ballistic/shared/utils/account';
import { DELETE_CONFIRM_WORD, isDeleteConfirmed } from '@ballistic/shared/utils/accountDeletion';

import { AppText, Button, Card, ConfirmSheet, ListGroup, ListRow, SectionLabel, Segmented, TextField } from '@/components/ui';
import { newPasswordProblem } from '@/lib/currentPassword';
import { canDeleteAccountInApp, useChangeEmail, useChangePassword, useDeleteMyAccount, useSaveTheme, useUpdateProfileSetting } from '@/lib/account';
import { spacing, useTheme } from '@/theme';

// The member's avatar in the black band: a teal rounded square with their initials (web MemberHeader `lead`).
export function ProfileAvatar({ name }: { name: string }) {
  const t = useTheme();
  return (
    <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}>
      <AppText style={{ color: '#041f1f', fontSize: 19, fontWeight: '900' }}>{initialsOf(name)}</AppText>
    </View>
  );
}

// Under the name in the band: the plan as a tinted pill, then the details that used to be a card (date of birth, phone).
export function ProfileChips({ plan, line }: { plan: string | null; line: string | null }) {
  if (!plan && !line) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {plan ? (
        <View style={{ borderRadius: 999, paddingHorizontal: 12, minHeight: 28, justifyContent: 'center', backgroundColor: 'rgba(42,191,191,0.2)' }}>
          <AppText style={{ color: '#5fd6d6', fontSize: 12, fontWeight: '800' }} numberOfLines={1}>{plan}</AppText>
        </View>
      ) : null}
      {line ? <AppText style={{ color: '#a1a1aa', fontSize: 12, flexShrink: 1 }}>{line}</AppText> : null}
    </View>
  );
}

// A section heading with a small teal action pill on the right (the mockup's "Edit").
export function SectionHeader({ title, action }: { title: string; action?: { label: string; onPress: () => void } }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
      <SectionLabel>{title}</SectionLabel>
      {action ? (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          style={({ pressed }) => ({ marginBottom: 6, backgroundColor: t.accentSoft, borderColor: 'rgba(42,191,191,0.28)', borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, opacity: pressed ? 0.65 : 1 })}>
          <AppText variant="small" style={{ color: t.accentText, fontWeight: '800' }}>{action.label}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

// Read-only facts about the member: a small grey label over the value, one fact per row.
export function InfoCard({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <ListGroup>
      {rows.map((r) => (
        <View key={r.label} style={{ paddingHorizontal: spacing.md, paddingVertical: 12, gap: 2 }}>
          <AppText variant="small" color="muted">{r.label}</AppText>
          <AppText style={{ fontWeight: '600' }}>{r.value}</AppText>
        </View>
      ))}
    </ListGroup>
  );
}

// A white knob in both states, as on the web. The browser build draws the "on" knob from `activeThumbColor` (a dark teal by
// default); that prop only exists in react-native-web, so it is passed through an untyped spread.
const WEB_KNOB = { activeThumbColor: '#ffffff' } as object;

export function SwitchRow({ title, subtitle, value, onChange }: { title: string; subtitle?: string; value: boolean; onChange: (next: boolean) => void }) {
  const t = useTheme();
  return (
    <ListRow
      title={title}
      subtitle={subtitle}
      right={<Switch value={value} onValueChange={onChange} accessibilityLabel={title} trackColor={{ true: t.accent, false: t.cardMuted }} thumbColor="#ffffff" {...WEB_KNOB} />}
    />
  );
}

export function ThemeChoice({ value }: { value: ThemePreference }) {
  const save = useSaveTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <Segmented value={value} onChange={(v) => save.mutate(v)} options={THEME_OPTIONS} />
      {save.isError ? <AppText variant="small" color="danger">Your choice is applied on this phone, but could not be saved to your profile yet.</AppText> : null}
    </View>
  );
}

export function ChangePasswordForm() {
  const change = useChangePassword();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const submit = () => {
    const problem = newPasswordProblem(current, password, confirm);
    if (problem) {
      setMessage({ text: problem, ok: false });
      return;
    }
    setMessage(null);
    change.mutate({ current, password }, {
      onSuccess: () => {
        setCurrent('');
        setPassword('');
        setConfirm('');
        setMessage({ text: 'Password updated.', ok: true });
      },
      onError: (e) => setMessage({ text: e instanceof Error ? e.message : 'Could not update your password.', ok: false }),
    });
  };

  return (
    <View style={{ gap: spacing.md, padding: spacing.md }}>
      <TextField label="Current password" value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize="none" autoComplete="current-password" />
      <TextField label="New password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="new-password" />
      <TextField label="Confirm new password" value={confirm} onChangeText={setConfirm} secureTextEntry autoCapitalize="none" autoComplete="new-password" />
      <AppText variant="small" color="muted">Forgotten your current password? Sign out, then use Forgot password on the sign-in screen.</AppText>
      {message ? <AppText variant="small" color={message.ok ? 'success' : 'danger'}>{message.text}</AppText> : null}
      <Button title={change.isPending ? 'Updating…' : 'Update password'} variant="secondary" onPress={submit} loading={change.isPending} disabled={!current || !password || !confirm} />
    </View>
  );
}

export function ChangeEmailForm({ currentEmail }: { currentEmail: string }) {
  const change = useChangeEmail();
  const [current, setCurrent] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const submit = () => {
    const problem = validateNewEmail(email, currentEmail);
    if (problem) {
      setMessage({ text: problem, ok: false });
      return;
    }
    setMessage(null);
    change.mutate({ current, email }, {
      onSuccess: () => {
        setCurrent('');
        setEmail('');
        setMessage({ text: 'Check both your old and new inbox: the change only takes effect once you confirm it with the link sent to the new address.', ok: true });
      },
      onError: (e) => setMessage({ text: e instanceof Error ? e.message : 'Could not update your email.', ok: false }),
    });
  };

  return (
    <View style={{ gap: spacing.md, padding: spacing.md }}>
      <AppText variant="small" color="muted">Currently: {currentEmail}</AppText>
      <TextField label="New email address" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" autoCorrect={false} />
      <TextField label="Your current password" value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize="none" autoComplete="current-password" />
      {message ? <AppText variant="small" color={message.ok ? 'success' : 'danger'}>{message.text}</AppText> : null}
      <Button title={change.isPending ? 'Sending…' : 'Update email'} variant="secondary" onPress={submit} loading={change.isPending} disabled={!email || !current} />
    </View>
  );
}

// Delete my account (SE21): the same as the web's. The member types DELETE, confirms once more, and the account and everything of
// theirs is deleted at once by the web app's server (lib/account.ts, useDeleteMyAccount); the phone then signs out. It does not cancel
// a membership, and says so.
//
// A request from the old flow (a flag on the profile, deletion_requested_at, that the coach sees) can still be pending: the card says
// so, and the member can delete the account themselves now or cancel the request. A build that cannot reach the server
// (no EXPO_PUBLIC_WEB_URL) keeps the old flow: the member asks, and the coach handles it.
export function DeletionCard({ requested, busy, error, onRequest, onCancel }: { requested: boolean; busy: boolean; error: string | null; onRequest: () => void; onCancel: () => void }) {
  if (!canDeleteAccountInApp) return <DeletionRequestCard requested={requested} busy={busy} error={error} onRequest={onRequest} onCancel={onCancel} />;
  return <DeleteNowCard requested={requested} />;
}

function DeleteNowCard({ requested }: { requested: boolean }) {
  const del = useDeleteMyAccount();
  // Its own save, so a failed "Cancel request" says so here, next to the button.
  const cancel = useUpdateProfileSetting();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [confirming, setConfirming] = useState(false);
  const typed = isDeleteConfirmed(text);
  return (
    <Card style={{ gap: spacing.sm }}>
      <AppText style={{ fontWeight: '700' }}>Delete my account</AppText>
      <AppText variant="small" color="muted">
        This permanently deletes your profile, check-ins, food and training logs, photos, messages and booking history. It does not cancel your membership: call the gym to do that.
      </AppText>
      {requested ? (
        <>
          <AppText variant="small" color="muted">You asked your coach to delete your account. You can delete it yourself now, or cancel that request.</AppText>
          <View style={{ flexDirection: 'row' }}>
            <Button title="Cancel request" variant="secondary" onPress={() => cancel.mutate({ deletion_requested_at: null })} loading={cancel.isPending} disabled={del.isPending} />
          </View>
        </>
      ) : null}
      {!open ? (
        <Button title="Delete my account" variant="secondary" onPress={() => setOpen(true)} disabled={del.isPending} />
      ) : (
        <View style={{ gap: spacing.sm }}>
          <TextField label={`Type ${DELETE_CONFIRM_WORD} to confirm`} value={text} onChangeText={setText} autoCapitalize="characters" autoCorrect={false} autoComplete="off" />
          <Button title="Delete everything" onPress={() => setConfirming(true)} disabled={!typed} loading={del.isPending} />
          <Button
            title="Cancel"
            variant="secondary"
            onPress={() => {
              setOpen(false);
              setText('');
              del.reset();
            }}
            disabled={del.isPending}
          />
        </View>
      )}
      {cancel.isError ? <AppText variant="small" color="danger">Could not cancel the request: {cancel.error.message}</AppText> : null}
      {del.isError ? <AppText variant="small" color="danger">{del.error.message}</AppText> : null}
      {confirming ? (
        <ConfirmSheet
          title="Delete your account for good?"
          body="Your profile, logs, photos, messages and booking history are deleted now. This cannot be undone."
          confirmLabel="Delete everything"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            del.mutate(text);
          }}
        />
      ) : null}
    </Card>
  );
}

// The old flow, for a build that cannot reach the server: "Your coach will be notified and will handle deleting your account and data."
// The request is a flag on the profile; the coach sees it on their side. It is not instant, and the card says so.
function DeletionRequestCard({ requested, busy, error, onRequest, onCancel }: { requested: boolean; busy: boolean; error: string | null; onRequest: () => void; onCancel: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <Card style={{ gap: spacing.sm }}>
      {requested ? (
        <>
          <AppText style={{ fontWeight: '700' }}>Deletion requested</AppText>
          <AppText variant="small" color="muted">Your coach has been notified and will handle deleting your account and data.</AppText>
          <View style={{ flexDirection: 'row' }}>
            <Button title="Cancel request" variant="secondary" onPress={onCancel} loading={busy} />
          </View>
        </>
      ) : (
        <>
          <AppText style={{ fontWeight: '700' }}>Delete my account</AppText>
          <AppText variant="small" color="muted">Your coach will be notified and will handle deleting your account and data. This isn&apos;t instant.</AppText>
          <Button title="Request account deletion" variant="secondary" onPress={() => setConfirming(true)} loading={busy} />
        </>
      )}
      {error ? <AppText variant="small" color="danger">{error}</AppText> : null}
      {confirming ? (
        <ConfirmSheet
          title="Request account deletion?"
          body="Your coach will be notified and will handle deleting your account and data. This isn't instant."
          confirmLabel="Request deletion"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            onRequest();
          }}
        />
      ) : null}
    </Card>
  );
}
