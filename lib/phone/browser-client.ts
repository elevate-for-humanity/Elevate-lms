'use client';

import type { Session } from 'sip.js';
import { verifyPhoneMicrophone } from './microphone.mjs';

export type PhoneCall = {
  id: string;
  state: string;
  direction: string;
  options?: { callerNumber?: string };
  answer(options?: unknown): Promise<unknown>;
  hangup(): Promise<unknown>;
  muteAudio(): void;
  unmuteAudio(): void;
  hold?(): Promise<unknown>;
  unhold?(): Promise<unknown>;
  dtmf?(digit:string): Promise<unknown> | void;
  playRingtone(): void;
  stopRingtone(): void;
};
type OutboundOptions = {
  destinationNumber: string;
  callerNumber?: string;
  callerName?: string;
  audio: boolean;
  remoteElement: HTMLAudioElement;
};
type Notification = { call: PhoneCall; displayNumber?: string };
export type PhoneClient = {
  on(event: 'ready' | 'offline' | 'error' | 'call', listener: (data?: any) => void): void;
  connect(): Promise<unknown>;
  disconnect(): Promise<unknown>;
  newCall(options: OutboundOptions): Promise<PhoneCall>;
};
export type PhoneCredential = {
  provider: 'asterisk';
  sipUsername: string;
  sipPassword: string;
  sipDomain: string;
  wsUrl: string;
  iceServers: RTCIceServer[];
};

export function phoneDestination(value: string, provider: string): string | null {
  const trimmed = value.trim();
  // Elevate owns SIP/WebRTC. Twilio is the external PSTN trunk.
  if (provider !== 'asterisk') return null;
  if (/^(?:0|[1-9]\d{2})$/.test(trimmed)) return trimmed;
  if (/^\+[1-9]\d{7,14}$/.test(trimmed)) return trimmed;
  // Normalize only known US formats. Do not strip arbitrary URI punctuation.
  if (!/^[\d\s().-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

function ringtone() {
  let context: AudioContext | undefined;
  let interval: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    if (interval) clearInterval(interval);
    interval = undefined;
    void context?.close().catch(() => undefined);
    context = undefined;
  };
  return {
    stop,
    play() {
      stop();
      try {
        context = new AudioContext();
      } catch {
        // No WebAudio on this browser; the caller keeps the visual banner.
        return;
      }
      const ring = () => {
        if (!context) return;
        if (context.state === 'suspended') {
          // The first resume may not latch without a gesture; retry on each
          // tick so the ring starts as soon as the page is interacted with.
          void context.resume().catch(() => undefined);
          return;
        }
        if (context.state !== 'running') return;
        const gain = context.createGain();
        gain.gain.value = 0.08;
        gain.connect(context.destination);
        for (const frequency of [440, 480]) {
          const oscillator = context.createOscillator();
          oscillator.frequency.value = frequency;
          oscillator.connect(gain);
          oscillator.start();
          oscillator.stop(context.currentTime + 1.5);
        }
      };
      // A fresh context starts suspended until the page has had a user
      // gesture. Retry the resume on every ring instead of no-oping in
      // silence for the whole call when the first attempt does not take.
      const attemptRing = () => {
        if (!context) return;
        if (context.state === 'running') {
          ring();
          return;
        }
        void context
          .resume()
          .then(ring)
          .catch(() => undefined);
      };
      attemptRing();
      interval = setInterval(attemptRing, 3500);
    },
  };
}

export async function createPhoneClient(
  credential: PhoneCredential,
  remoteAudio: HTMLAudioElement,
  options: { signal?: AbortSignal } = {},
): Promise<PhoneClient> {
  if (credential.provider !== 'asterisk') {
    throw new Error('This phone connection is no longer supported. Reconnect the phone to get current credentials.');
  }
  // SIP registration does not capture audio. Permission belongs to the
  // owner's Answer/Call gesture, so opening a dashboard activates the phone.
  if (options.signal?.aborted) throw new DOMException('Phone connection was cancelled.', 'AbortError');

  const connectionSignal = options.signal;
  const { SessionManager } = await import('sip.js/lib/platform/web');
  if (connectionSignal?.aborted) throw new DOMException('Phone connection was cancelled.', 'AbortError');
  const listeners = new Map<string, Array<(data?: any) => void>>();
  const emit = (event: string, data?: any) =>
    listeners.get(event)?.forEach((listener) => listener(data));
  const calls = new Map<string, PhoneCall>();
  const tone = ringtone();
  let registered = false;
  let completeRegistration: (() => void) | undefined;
  let failRegistration: ((error: Error) => void) | undefined;

  const wrap = (session: Session, state: string, direction = 'outbound'): PhoneCall => {
    let call = calls.get(session.id);
    if (!call) {
      call = {
        id: session.id,
        state,
        direction,
        options: { callerNumber: session.remoteIdentity.uri.user },
        answer: async () => {
          await verifyPhoneMicrophone(undefined, { signal: connectionSignal });
          tone.stop();
          await manager.answer(session);
        },
        hangup: async () => {
          tone.stop();
          await manager.hangup(session);
        },
        muteAudio: () => manager.mute(session),
        unmuteAudio: () => manager.unmute(session),
        hold: () => manager.hold(session),
        unhold: () => manager.unhold(session),
        dtmf: (digit) => manager.sendDTMF(session,digit),
        playRingtone: () => tone.play(),
        stopRingtone: () => tone.stop(),
      };
      calls.set(session.id, call);
    }
    call.state = state;
    return call;
  };
  const callEvent = (session: Session, state: string, direction?: string) => {
    const call = wrap(session, state, direction);
    emit('call', { call, displayNumber: call.options?.callerNumber } satisfies Notification);
    if (state === 'hangup') calls.delete(session.id);
  };
  const markOffline = () => {
    registered = false;
    emit('offline');
  };
  const manager = new SessionManager(credential.wsUrl, {
    aor: `sip:${credential.sipUsername}@${credential.sipDomain}`,
    autoStop: true,
    maxSimultaneousSessions: 1,
    media: { constraints: { audio: true, video: false }, remote: { audio: remoteAudio } },
    reconnectionAttempts: 5,
    reconnectionDelay: 4,
    registrationRetry: true,
    sendDTMFUsingSessionDescriptionHandler: true,
    registrationRetryInterval: 5,
    registererOptions: { expires: 120 },
    // The PBX reaps a WebSocket that carries no SIP traffic for ~30s
    // (measured live Dec 30, 2026: silent sockets closed at ~32.7s,
    // sockets with OPTIONS traffic held indefinitely). A 45s ping
    // interval let the socket be reaped between pings — the phone's
    // recurring "WebSocket closed (code: 1006)" / Phone offline state.
    // 20s keeps traffic inside the reap window with margin.
    optionsPingInterval: 20,
    userAgentOptions: {
      authorizationUsername: credential.sipUsername,
      authorizationPassword: credential.sipPassword,
      logBuiltinEnabled: false,
      logConfiguration: false,
      sessionDescriptionHandlerFactoryOptions: {
        peerConnectionConfiguration: { iceServers: credential.iceServers },
      },
    },
    delegate: {
      onRegistered: () => {
        registered = true;
        completeRegistration?.();
        emit('ready');
      },
      onUnregistered: markOffline,
      onServerDisconnect: () => {
        markOffline();
        failRegistration?.(new Error('The SIP connection was interrupted.'));
      },
      onCallReceived: (session) => callEvent(session, 'ringing', 'inbound'),
      onCallAnswered: (session) => {
        tone.stop();
        callEvent(session, 'active');
      },
      onCallHangup: (session) => {
        tone.stop();
        callEvent(session, 'hangup');
      },
    },
  });
  return {
    on(event, listener) {
      listeners.set(event, [...(listeners.get(event) || []), listener]);
    },
    async connect() {
      // register() resolves when REGISTER is sent; only onRegistered proves a
      // successful SIP response. Opening the WebSocket never means online.
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const confirmed = new Promise<void>((resolve, reject) => {
        completeRegistration = resolve;
        failRegistration = reject;
        timeout = setTimeout(() => reject(new Error('SIP registration timed out.')), 30_000);
      });
      try {
        await Promise.all([
          confirmed,
          (async () => {
            await manager.connect();
            await manager.register();
          })(),
        ]);
      } catch (error) {
        markOffline();
        await manager.disconnect().catch(() => undefined);
        throw error;
      } finally {
        if (timeout) clearTimeout(timeout);
        completeRegistration = undefined;
        failRegistration = undefined;
      }
    },
    async disconnect() {
      tone.stop();
      markOffline();
      try {
        await manager.unregister();
      } finally {
        await manager.disconnect();
      }
    },
    async newCall(options) {
      if (!registered) throw new Error('Connect the phone before calling.');
      const destination = phoneDestination(options.destinationNumber, 'asterisk');
      if (!destination) throw new Error('Enter operator 0, a three-digit extension, or a valid telephone number.');
      await verifyPhoneMicrophone(undefined, { signal: connectionSignal });
      const session = await manager.call(`sip:${destination}@${credential.sipDomain}`);
      return wrap(session, 'calling');
    },
  };
}
