'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

export function ContactRequestForm({ children }: { children: ReactNode }) {
  const [invalid, setInvalid] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  // Native validation can fire while the client bundle is still loading.
  // Only recover a user's rejected submission, never untouched empty fields.
  useEffect(() => {
    if (window.CSS?.supports?.('selector(:user-invalid)') &&
        form.current?.querySelector(':user-invalid')) setInvalid(true);
  }, []);

  return (
    <form
      ref={form}
      id="contact-form"
      className="space-y-6 scroll-mt-24"
      action="/api/contact"
      method="post"
      onInvalidCapture={() => setInvalid(true)}
      onInput={() => setInvalid(false)}
    >
      <p className="text-sm text-slate-600">All fields are required. Your message must include at least 10 characters.</p>
      {invalid && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-900">
          Please complete each required field, enter a valid email address, and include at least 10 characters in your message.
        </p>
      )}
      {children}
    </form>
  );
}
