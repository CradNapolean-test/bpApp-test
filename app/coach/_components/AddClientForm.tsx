'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/app/_components/ToastProvider';
import { isValidEmail, normaliseEmail } from '@/lib/accountCreation';
import { useActiveGymId } from './CoachGymsContext';
import { SetPasswordLinkCard } from './SetPasswordLinkCard';

export function AddClientForm() {
  const router = useRouter();
  const toast = useToast();
  const gymId = useActiveGymId();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ email: string; link: string | null; warning: string | null } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = normaliseEmail(email);
    if (!isValidEmail(clean)) {
      setError('Enter a valid email address.');
      return;
    }
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch('/api/coach/create-client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean, expectedGymId: gymId }),
      });
      const body = await res.json();

      if (!res.ok) {
        const message = body.error ?? 'Could not add the member';
        setError(message);
        toast.error(message);
        return;
      }

      setCreated({ email: body.email, link: body.link ?? null, warning: body.warning ?? null });
      setEmail('');
      toast.success('Member added');
      router.refresh();
    } catch {
      // A network failure never reached the JSON parse above, so it had no path to the
      // user at all before this.
      const message = 'Could not reach the server. Check your connection and try again.';
      setError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  }

  if (created) {
    return <SetPasswordLinkCard title="Member added" who="member" email={created.email} link={created.link} warning={created.warning} onAnother={() => setCreated(null)} />;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="space-y-1">
        <label htmlFor="client-email" className="text-sm font-medium text-zinc-500">
          New member&apos;s email
        </label>
        <input
          id="client-email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-xl border border-black/10 bg-transparent px-3.5 py-2.5 text-sm dark:border-white/10"
        />
      </div>
      <button
        type="submit"
        disabled={submitting}
        className="h-11 w-full rounded-xl bg-accent text-sm font-extrabold text-accent-foreground hover:opacity-90 disabled:opacity-50"
      >
        {submitting ? 'Adding…' : 'Add member'}
      </button>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </form>
  );
}
