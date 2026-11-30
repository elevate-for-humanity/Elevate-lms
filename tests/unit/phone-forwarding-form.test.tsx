import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';

vi.mock('@/components/communications/DashboardVideoCalls', () => ({ DashboardVideoCalls: () => null }));
vi.mock('@/components/communications/AudioOutputControl', () => ({ AudioOutputControl: () => null }));
vi.mock('@/components/communications/TranscriptPanel', () => ({ TranscriptPanel: () => null }));
vi.mock('@/components/communications/PhoneRecordingPlayer', () => ({ PhoneRecordingPlayer: () => null }));
vi.mock('@/components/program-holder/ProgramHolderPhoneIntroduction', () => ({ ProgramHolderPhoneIntroduction: () => null }));
vi.mock('@/components/communications/TextWorkspace', () => ({ TextWorkspace: () => null }));
vi.mock('@/components/pwa/PwaInstallButton', () => ({ PwaInstallButton: () => null }));
vi.mock('@/lib/phone/browser-client', () => ({ createPhoneClient: vi.fn(), phoneDestination: vi.fn() }));
vi.mock('@/lib/phone/context-lock', () => ({ claimPhoneContext: vi.fn() }));
vi.mock('@/lib/notifications/push-client', () => ({ getPushNotificationClient: vi.fn() }));
vi.mock('@/lib/notifications/audio-unlock', () => ({
  installAudioUnlock: () => () => {},
  onRingtoneStatusChange: () => () => {},
  startRingtone: vi.fn(),
  stopRingtone: vi.fn(),
  unlockAudio: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { ProgramHolderPhone } from '@/components/program-holder/ProgramHolderPhone';

const approvedNumber = '+13179562748';
let phone: ReturnType<typeof phoneData>;
let settingsWrites: Array<Record<string, unknown>>;
let failNextSave: boolean;

function phoneData() {
  return {
    readOnly: false,
    phoneNumber: '+14632401404',
    system: { name: 'Elevate', timezone: 'America/Indiana/Indianapolis', status: 'active' },
    notifications: { emailMissedCalls: true, smsMissedCalls: false, smsPhone: '' },
    extension: {
      id: 'extension-1',
      extension: '100',
      displayName: 'Administrator',
      department: 'Administration',
      ringMode: 'offline',
      availabilitySource: 'manual',
      schedule: {},
      ringSeconds: 25,
      voicemailGreeting: '',
      externalFallbackAllowed: true,
      externalFallbackEnabled: true,
      externalFallbackNumber: approvedNumber,
      presenceStatus: 'offline',
      provider: 'asterisk',
    },
    inbox: [],
    voicemail: { items: [] },
  };
}

beforeEach(() => {
  phone = phoneData();
  settingsWrites = [];
  failNextSave = false;
  window.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (init?.method !== 'PATCH') return Response.json(phone);
    const body = JSON.parse(String(init.body));
    if (!body.action) {
      settingsWrites.push(body);
      if (failNextSave) {
        failNextSave = false;
        return Response.json({ error: 'Settings are temporarily unavailable.' }, { status: 503 });
      }
    }
    return Response.json({ ok: true });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openSettings() {
  render(<ProgramHolderPhone />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
}

async function saveSettings(expectedWrites: number) {
  fireEvent.click(screen.getByRole('button', { name: 'Save and apply' }));
  await waitFor(() => expect(settingsWrites).toHaveLength(expectedWrites));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save and apply' })).toBeEnabled());
}

describe('phone form forwarding intent', () => {
  it.each([true, false])('omits untouched forwarding fields when access is %s', async allowed => {
    phone.extension.externalFallbackAllowed = allowed;
    if (!allowed) {
      phone.extension.externalFallbackEnabled = false;
      phone.extension.externalFallbackNumber = '';
    }
    await openSettings();
    fireEvent.change(screen.getByLabelText('Personal unavailable greeting (optional)'), {
      target: { value: 'Please leave a message.' },
    });
    await saveSettings(1);
    expect(settingsWrites[0]).toMatchObject({ voicemailGreeting: 'Please leave a message.' });
    expect(settingsWrites[0]).not.toHaveProperty('forwardingChanged');
    expect(settingsWrites[0]).not.toHaveProperty('externalFallbackEnabled');
    expect(settingsWrites[0]).not.toHaveProperty('externalFallbackNumber');
  });

  it('sends an explicit disable once, then omits forwarding on subsequent unrelated saves', async () => {
    await openSettings();
    fireEvent.click(screen.getByLabelText('Use the approved administrator forwarding destination'));
    await saveSettings(1);
    expect(settingsWrites[0]).toMatchObject({
      forwardingChanged: true,
      externalFallbackEnabled: false,
      externalFallbackNumber: approvedNumber,
    });
    await saveSettings(2);
    expect(settingsWrites[1]).not.toHaveProperty('forwardingChanged');
    expect(settingsWrites[1]).not.toHaveProperty('externalFallbackEnabled');
    expect(settingsWrites[1]).not.toHaveProperty('externalFallbackNumber');
  });

  it('sends an explicit enable with the approved destination', async () => {
    phone.extension.externalFallbackEnabled = false;
    await openSettings();
    fireEvent.click(screen.getByLabelText('Use the approved administrator forwarding destination'));
    await saveSettings(1);
    expect(settingsWrites[0]).toMatchObject({
      forwardingChanged: true,
      externalFallbackEnabled: true,
      externalFallbackNumber: approvedNumber,
    });
  });

  it('retains the forwarding edit for retry when the settings request fails', async () => {
    await openSettings();
    fireEvent.click(screen.getByLabelText('Use the approved administrator forwarding destination'));
    failNextSave = true;
    await saveSettings(1);
    expect(await screen.findByText('Settings are temporarily unavailable.')).toBeVisible();
    await saveSettings(2);
    expect(settingsWrites[1]).toMatchObject({
      forwardingChanged: true,
      externalFallbackEnabled: false,
      externalFallbackNumber: approvedNumber,
    });
  });

  it('ignores an older GET that resolves after a newer page load and a forwarding edit', async () => {
    const originalFetch = fetch;
    let resolveOlder: (response: Response) => void;
    const olderResponse = new Promise<Response>(resolve => { resolveOlder = resolve; });
    let reads = 0;
    vi.stubGlobal('fetch', vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== 'PATCH' && ++reads === 1) return olderResponse;
      return originalFetch(url, init);
    }));
    render(<StrictMode><ProgramHolderPhone /></StrictMode>);
    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
    fireEvent.click(screen.getByLabelText('Use the approved administrator forwarding destination'));
    await act(async () => { resolveOlder(Response.json(phone)); });
    expect(screen.getByLabelText('Use the approved administrator forwarding destination')).not.toBeChecked();
    await saveSettings(1);
    expect(settingsWrites[0]).toMatchObject({ forwardingChanged: true, externalFallbackEnabled: false });
  });

  it.each([true, false])('retains a deferred refresh draft only for the same owner: %s', async sameOwner => {
    const view = render(<ProgramHolderPhone />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
    fireEvent.click(screen.getByLabelText('Use the approved administrator forwarding destination'));
    const originalFetch = fetch;
    let resolveRefresh: (response: Response) => void;
    const refreshResponse = new Promise<Response>(resolve => { resolveRefresh = resolve; });
    vi.stubGlobal('fetch', vi.fn((url: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'PATCH' ? originalFetch(url, init) : refreshResponse,
    ));
    view.rerender(<ProgramHolderPhone apiBase="/api/communications/owner-phone" />);
    if (!sameOwner) phone.extension.id = 'extension-2';
    await act(async () => { resolveRefresh(Response.json(phone)); });
    const forwardingControl = screen.getByLabelText('Use the approved administrator forwarding destination');
    if (sameOwner) expect(forwardingControl).not.toBeChecked();
    else expect(forwardingControl).toBeChecked();
    await saveSettings(1);
    if (sameOwner) {
      expect(settingsWrites[0]).toMatchObject({ forwardingChanged: true, externalFallbackEnabled: false });
    } else {
      expect(settingsWrites[0]).not.toHaveProperty('forwardingChanged');
      expect(settingsWrites[0]).not.toHaveProperty('externalFallbackEnabled');
    }
  });
});
