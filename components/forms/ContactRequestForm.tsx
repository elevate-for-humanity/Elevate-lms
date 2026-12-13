'use client';

import { useState, type ReactNode } from 'react';
import styles from './ContactRequestForm.module.css';

export function ContactRequestForm({ children }: { children: ReactNode }) {
  const [invalid, setInvalid] = useState(false);

  return (
    <form
      id="contact-form"
      className={`space-y-6 scroll-mt-24 ${styles.form}`}
      data-invalid={invalid ? 'true' : 'false'}
      action="/api/contact"
      method="post"
      onInvalidCapture={() => setInvalid(true)}
      onInput={() => setInvalid(false)}
    >
      <p className="text-sm text-slate-600">Complete all required fields. Marketing consent is optional. Your message must include at least 10 characters.</p>
      {/* Native validity must expose the same feedback even before hydration.
          Keep the message in the initial HTML; CSS shows it only after a user
          attempts invalid input, or when the hydrated handler reports it. */}
      <p role="alert" className={`${styles.feedback} rounded-lg border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-900`}>
        Please complete each required field, enter a valid email address, and include at least 10 characters in your message.
      </p>
      {children}
    </form>
  );
}
