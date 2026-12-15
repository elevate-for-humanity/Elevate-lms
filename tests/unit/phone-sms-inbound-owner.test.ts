import { describe, expect, it, vi } from 'vitest';
import { storeSmsEvent } from '@/lib/phone/sms-inbound';
import { phoneRoutingDatabase } from '../fixtures/phone-routing-database';

/**
 * The inbound-text thread owner of last resort is the operator: the
 * extension row the phone system designates via
 * phone_systems.admin_extension — never a literal extension '0'.
 */
function fakeDb(state: {
  adminExtension?: string | null;
  extensions?: Record<string, { profile_id: string }>;
  priorOwner?: string | null;
}) {
  const extensionFilters: Array<[string, unknown]> = [];
  const upserts: Array<{ table: string; row: Record<string, unknown> }> = [];
  const db = {
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const query: any = {
        select: () => query,
        eq: (field: string, value: unknown) => {
          filters.push([field, value]);
          if (table === 'communication_extensions') extensionFilters.push([field, value]);
          return query;
        },
        order: () => query,
        limit: () => query,
        maybeSingle: async () => {
          if (table === 'phone_numbers') return { data: { phone_system_id: 'sys-1' }, error: null };
          if (table === 'communication_workspaces') return { data: { id: 'ws-1' }, error: null };
          if (table === 'phone_systems')
            return { data: { admin_extension: state.adminExtension ?? null }, error: null };
          if (table === 'communication_extensions') {
            const wanted = filters.find(([field]) => field === 'extension')?.[1];
            const row = typeof wanted === 'string' ? state.extensions?.[wanted] : undefined;
            return { data: row ? { id:'assigned', workspace_id:'ws-1', extension:wanted, enabled:true,
              communication_workspaces:{id:'ws-1',phone_system_id:'sys-1'}, ...row } : null, error: null };
          }
          if (table === 'communication_sms_messages')
            return {
              data: state.priorOwner ? { owner_profile_id: state.priorOwner } : null,
              error: null,
            };
          return { data: null, error: null };
        },
        upsert: async (row: Record<string, unknown>) => {
          upserts.push({ table, row });
          return { error: null };
        },
      };
      return query;
    },
  };
  return { db, extensionFilters, upserts };
}

const inboundEvent = {
  data: {
    event_type: 'message.received',
    id: 'evt-1',
    payload: {
      id: 'msg-1',
      to: [{ phone_number: '+14632401404' }],
      from: { phone_number: '+13175550142' },
      text: 'Hello, is enrollment open?',
      media: [],
    },
  },
};

describe('storeSmsEvent owner resolution', () => {
  function sharedSystemFixture(ambiguous = false, priorOwner: string | null = null) {
    return phoneRoutingDatabase({
      phone_numbers:[{e164:'+14632401404',status:'active',phone_system_id:'sys-1'}],
      phone_systems:[{id:'sys-1',admin_extension:'100'}],
      communication_workspaces:[{id:'platform',phone_system_id:'sys-1'},{id:'team',phone_system_id:'sys-1'}],
      communication_extensions:[{id:'operator',workspace_id:'platform',extension:'100',enabled:true,profile_id:'owner'},
        ...(ambiguous ? [{id:'duplicate',workspace_id:'team',extension:'100',enabled:true,profile_id:'other-owner'}] : [])],
      communication_sms_messages:priorOwner ? [{phone_system_id:'sys-1',direction:'outbound',to_number:'+13175550142',owner_profile_id:priorOwner}] : [],
    });
  }
  it('assigns inbound messages to the unique operator when there are multiple workspaces', async () => {
    const {db,writes}=sharedSystemFixture();
    expect(await storeSmsEvent(db,inboundEvent)).toEqual({phoneSystemId:'sys-1',ownerProfileId:'owner'});
    expect(writes.find(write=>write.table==='communication_sms_messages')?.row.owner_profile_id).toBe('owner');
  });
  it('stores the message unassigned when the operator is ambiguous without notifying anyone', async () => {
    const {db,writes}=sharedSystemFixture(true);
    const log=vi.spyOn(console,'error').mockImplementation(()=>{});
    try {
      expect(await storeSmsEvent(db,inboundEvent)).toEqual({phoneSystemId:'sys-1',ownerProfileId:null});
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject({table:'communication_sms_messages',row:{owner_profile_id:null,body:'Hello, is enrollment open?'}});
      expect(log).toHaveBeenCalledWith('phone_sms_recipient_unavailable');
    } finally {log.mockRestore();}
  });
  it('retains the unassigned inbox copy on an operator lookup error and redacts its details', async () => {
    const {db,writes}=sharedSystemFixture();
    const failed: any={select:()=>failed,eq:()=>failed,maybeSingle:async()=>({data:null,error:{message:'private database detail'}})};
    const unavailable={from:(table:string)=>table==='communication_extensions'?failed:db.from(table)};
    const log=vi.spyOn(console,'error').mockImplementation(()=>{});
    try {
      expect(await storeSmsEvent(unavailable,inboundEvent)).toEqual({phoneSystemId:'sys-1',ownerProfileId:null});
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject({table:'communication_sms_messages',row:{owner_profile_id:null}});
      expect(JSON.stringify(log.mock.calls)).not.toContain('private database detail');
    } finally {log.mockRestore();}
  });
  it('preserves a prior conversation owner even when the unused operator fallback is ambiguous', async () => {
    const {db}=sharedSystemFixture(true,'thread-owner');
    expect(await storeSmsEvent(db,inboundEvent)).toEqual({phoneSystemId:'sys-1',ownerProfileId:'thread-owner'});
  });
  it('resolves the fallback owner through admin_extension 100, not literal 0', async () => {
    const { db, extensionFilters, upserts } = fakeDb({
      adminExtension: '100',
      extensions: {
        '100': { profile_id: 'admin-profile' },
        '0': { profile_id: 'stale-zero-profile' },
      },
    });
    const result = await storeSmsEvent(db, inboundEvent);
    expect(result).toEqual({ phoneSystemId: 'sys-1', ownerProfileId: 'admin-profile' });
    expect(extensionFilters).toContainEqual(['extension', '100']);
    expect(extensionFilters).not.toContainEqual(['extension', '0']);
    const stored = upserts.find((entry) => entry.table === 'communication_sms_messages');
    expect(stored?.row.owner_profile_id).toBe('admin-profile');
  });

  it('keeps a prior outbound conversation owner ahead of the admin fallback', async () => {
    const { db } = fakeDb({
      adminExtension: '100',
      extensions: { '100': { profile_id: 'admin-profile' } },
      priorOwner: 'holder-profile',
    });
    const result = await storeSmsEvent(db, inboundEvent);
    expect(result?.ownerProfileId).toBe('holder-profile');
  });

  it('leaves the owner unset when no admin extension is configured', async () => {
    const { db, extensionFilters, upserts } = fakeDb({ adminExtension: null, extensions: {} });
    const result = await storeSmsEvent(db, inboundEvent);
    expect(result?.ownerProfileId).toBeNull();
    expect(extensionFilters).not.toContainEqual(['extension', '0']);
    const stored = upserts.find((entry) => entry.table === 'communication_sms_messages');
    expect(stored?.row.owner_profile_id).toBeNull();
  });

  it('still stores the message when the admin extension row is missing', async () => {
    const { db, upserts } = fakeDb({ adminExtension: '100', extensions: {} });
    const result = await storeSmsEvent(db, inboundEvent);
    expect(result?.ownerProfileId).toBeNull();
    const stored = upserts.find((entry) => entry.table === 'communication_sms_messages');
    expect(stored?.row.body).toBe('Hello, is enrollment open?');
  });
});
