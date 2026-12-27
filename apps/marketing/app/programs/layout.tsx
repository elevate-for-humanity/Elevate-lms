import React from 'react';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: { absolute: 'Career Training Programs' },
  description:
    'Career training programs in healthcare, skilled trades, and technology. Training at no cost to eligible Indiana residents through WIOA and state funding. Job placement support included.',
  // No canonical at the layout level: a layout canonical is inherited
  // by every child route that does not set its own, which pointed live
  // program pages (QMA, Home Health Aide, every request-info page) at
  // /programs and told Google to index the catalog instead of the page
  // (Search Console "Duplicate without user-selected canonical",
  // Dec 24, 2026). Each page declares its own canonical — the index
  // page sets /programs itself via buildProgramsListingMetadata.
};

export default function ProgramsLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
