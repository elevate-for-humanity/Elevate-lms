// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import PeerRecoveryApplyPage from '@/apps/marketing/app/programs/peer-recovery-specialist/apply/page';
import MouAdminClient from '@/apps/admin/app/mou/MouAdminClient';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/supabase/client', () => ({ createBrowserClient: vi.fn() }));

describe('program-specific funding and holder countersignature evidence', () => {
  it('renders exactly the supported Peer Recovery intake options and defaults to guidance', () => {
    const markup = renderToStaticMarkup(<PeerRecoveryApplyPage />);
    const options = (markup.match(/<input\b[^>]*>/g) || []).filter((input) => input.includes('name="fundingType"'));
    expect(options.map((input) => input.match(/value="([^"]+)"/)?.[1]).sort()).toEqual(['employer', 'self_pay', 'unsure']);
    expect(options.filter((input) => input.includes('checked')).map((input) => input.match(/value="([^"]+)"/)?.[1])).toEqual(['unsure']);
    expect(markup).not.toMatch(/WIOA|WorkOne|Job Ready Indy/);
  });

  it('shows the holder-level countersignature only once, apart from historical version dates', () => {
    const markup = renderToStaticMarkup(<MouAdminClient
      partners={[]} partnerMous={[]} mouCount={0} activeCount={0} pendingCount={0} pendingHolders={[]}
      requestLogUnavailable={false} templates={[]} signatures={[1, 2].map(i => ({
        id: String(i), signer_name: 'Fixture Holder', signer_title: null, signed_at: '2026-12-05T18:00:00Z',
        countersigned_at: null, organization_name: 'Fixture', program_holder_id: 'holder', mou_version: String(i),
        compensation_model: null, compensation_rate: null,
      }))} sigCount={2} unavailable={false} filteredHolder holderCountersigned holderCountersignedAt="2026-12-07T02:00:00Z"
    />);
    expect(markup.match(/Holder agreement countersigned on 12\/6\/2026\./g)).toHaveLength(1);
    expect(markup.match(/No date on this version/g)).toHaveLength(2);
  });
});
