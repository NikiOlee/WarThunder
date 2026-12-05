import {
  arrayUnion,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase/client';
import { t } from '../game/i18n';
import type { NetMessage } from './types';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ],
};

const CONNECT_TIMEOUT_MS = 18_000;

interface SignalDoc {
  from: string;
  to: string;
  offer?: RTCSessionDescriptionInit | null;
  answer?: RTCSessionDescriptionInit | null;
  /** ICE candidates produced by the host (read by the client). */
  toCandidates?: RTCIceCandidateInit[];
  /** ICE candidates produced by the client (read by the host). */
  fromCandidates?: RTCIceCandidateInit[];
}

function sanitizeCandidate(c: RTCIceCandidate): RTCIceCandidateInit {
  return {
    candidate: c.candidate,
    sdpMid: c.sdpMid ?? undefined,
    sdpMLineIndex: c.sdpMLineIndex ?? undefined,
    usernameFragment: c.usernameFragment ?? undefined,
  };
}

function parse(data: unknown): NetMessage | null {
  if (typeof data !== 'string') return null;
  try {
    const msg = JSON.parse(data) as NetMessage;
    if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return null;
    return msg;
  } catch {
    return null;
  }
}

export interface NetPeerCallbacks {
  onMessage(uid: string, msg: NetMessage): void;
  onOpen(uid: string): void;
  onClose(uid: string): void;
  onError(uid: string, err: string): void;
}

class ChannelSet {
  state: RTCDataChannel | null = null;
  events: RTCDataChannel | null = null;

  bind(pc: RTCPeerConnection, cb: NetPeerCallbacks, uid: string): void {
    pc.ondatachannel = (ev) => {
      this.attach(ev.channel, cb, uid);
    };
  }

  create(pc: RTCPeerConnection, cb: NetPeerCallbacks, uid: string): void {
    this.attach(pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 }), cb, uid);
    this.attach(pc.createDataChannel('events', { ordered: true }), cb, uid);
  }

  private attach(ch: RTCDataChannel, cb: NetPeerCallbacks, uid: string): void {
    if (ch.label === 'state') this.state = ch;
    else this.events = ch;
    ch.binaryType = 'arraybuffer';
    ch.onmessage = (ev) => {
      const msg = parse(ev.data);
      if (msg) cb.onMessage(uid, msg);
    };
    ch.onopen = () => {
      if (this.state?.readyState === 'open' && this.events?.readyState === 'open') cb.onOpen(uid);
    };
    ch.onclose = () => cb.onClose(uid);
  }

  get open(): boolean {
    return this.state?.readyState === 'open' && this.events?.readyState === 'open';
  }

  send(msg: NetMessage): boolean {
    const reliable =
      msg.t === 'hello' ||
      msg.t === 'start' ||
      msg.t === 'match-end' ||
      msg.t === 'shot' ||
      msg.t === 'ability' ||
      msg.t === 'hit' ||
      msg.t === 'assist' ||
      msg.t === 'respawn' ||
      msg.t === 'impact' ||
      msg.t === 'raid-ev';
    const ch = reliable ? this.events : this.state;
    if (!ch || ch.readyState !== 'open') return false;
    try {
      ch.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  close(): void {
    try {
      this.state?.close();
    } catch {
      /* noop */
    }
    try {
      this.events?.close();
    } catch {
      /* noop */
    }
  }
}

/* ------------------------------------------------------------------ */
/* Host: one peer connection per remote player (star topology)         */
/* ------------------------------------------------------------------ */

export class HostPeer {
  private pc: RTCPeerConnection | null = null;
  private channels = new ChannelSet();
  private unsub: Unsubscribe | null = null;
  private timeout: ReturnType<typeof setTimeout> | null = null;
  private seenFromCandidates = 0;
  private signalQueue: Promise<void> = Promise.resolve();
  private opened = false;
  private closed = false;

  constructor(
    private matchId: string,
    private localUid: string,
    readonly remoteUid: string,
    private cb: NetPeerCallbacks,
  ) {}

  get isOpen(): boolean {
    return this.channels.open;
  }

  async connect(): Promise<void> {
    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.pc = pc;
    this.channels.create(pc, this.cb, this.remoteUid);

    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      void updateDoc(doc(db, 'matches', this.matchId, 'signals', this.remoteUid), {
        toCandidates: arrayUnion(sanitizeCandidate(ev.candidate)),
      }).catch(() => undefined);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        this.cb.onError(this.remoteUid, t('netErrConnectionLost'));
        this.cb.onClose(this.remoteUid);
        this.close();
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const ref = doc(db, 'matches', this.matchId, 'signals', this.remoteUid);
    await setDoc(ref, {
      from: this.localUid,
      to: this.remoteUid,
      offer: { type: offer.type, sdp: offer.sdp },
      answer: null,
      toCandidates: [],
      fromCandidates: [],
    } satisfies SignalDoc);

    this.unsub = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists() || this.closed) return;
        const data = snap.data() as SignalDoc;
        // One at a time: snapshots arrive while earlier ones are still being applied.
        this.signalQueue = this.signalQueue.then(() => this.applySignal(pc, data)).catch(() => undefined);
      },
      () => undefined,
    );

    this.timeout = setTimeout(() => {
      if (!this.opened) {
        this.cb.onError(this.remoteUid, t('netErrP2PTimeout'));
        this.cb.onClose(this.remoteUid);
        this.close();
      }
    }, CONNECT_TIMEOUT_MS);
  }

  private async applySignal(pc: RTCPeerConnection, data: SignalDoc): Promise<void> {
    if (data.answer && pc.signalingState === 'have-local-offer' && !pc.remoteDescription) {
      try {
        await pc.setRemoteDescription(data.answer);
      } catch {
        /* stale answer */
      }
    }
    // Candidates are rejected before the answer is applied, so keep them for later.
    if (!pc.remoteDescription) return;
    const incoming = data.fromCandidates || [];
    for (; this.seenFromCandidates < incoming.length; this.seenFromCandidates++) {
      try {
        await pc.addIceCandidate(incoming[this.seenFromCandidates]);
      } catch {
        /* ignore malformed candidate */
      }
    }
  }

  markOpen(): void {
    this.opened = true;
    if (this.timeout) clearTimeout(this.timeout);
  }

  send(msg: NetMessage): boolean {
    return this.channels.send(msg);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timeout) clearTimeout(this.timeout);
    this.unsub?.();
    this.unsub = null;
    this.channels.close();
    try {
      this.pc?.close();
    } catch {
      /* noop */
    }
    this.pc = null;
    void deleteDoc(doc(db, 'matches', this.matchId, 'signals', this.remoteUid)).catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ */
/* Client: single peer connection to the host                          */
/* ------------------------------------------------------------------ */

export class ClientPeer {
  private pc: RTCPeerConnection | null = null;
  private channels = new ChannelSet();
  private unsub: Unsubscribe | null = null;
  private timeout: ReturnType<typeof setTimeout> | null = null;
  private seenToCandidates = 0;
  private signalQueue: Promise<void> = Promise.resolve();
  private opened = false;
  private closed = false;

  constructor(
    private matchId: string,
    private localUid: string,
    private hostUid: string,
    private cb: NetPeerCallbacks,
  ) {}

  get isOpen(): boolean {
    return this.channels.open;
  }

  async connect(): Promise<void> {
    const ref = doc(db, 'matches', this.matchId, 'signals', this.localUid);
    this.unsub = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists() || this.closed) return;
        const data = snap.data() as SignalDoc;
        if (data.to !== this.localUid) return;
        this.signalQueue = this.signalQueue.then(() => this.handleSignal(ref, data)).catch(() => undefined);
      },
      () => undefined,
    );

    this.timeout = setTimeout(() => {
      if (!this.opened) {
        this.cb.onError(this.localUid, t('netErrHostNoReply'));
        this.cb.onClose(this.hostUid);
        this.close();
      }
    }, CONNECT_TIMEOUT_MS);
  }

  private async handleSignal(ref: ReturnType<typeof doc>, data: SignalDoc): Promise<void> {
    if (data.offer && !this.pc) {
      const pc = new RTCPeerConnection(ICE_SERVERS);
      this.pc = pc;
      this.channels.bind(pc, this.cb, this.hostUid);

      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        void updateDoc(ref, {
          fromCandidates: arrayUnion(sanitizeCandidate(ev.candidate)),
        }).catch(() => undefined);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          this.cb.onError(this.hostUid, t('netErrHostLost'));
          this.cb.onClose(this.hostUid);
          this.close();
        }
      };

      try {
        await pc.setRemoteDescription(data.offer);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await updateDoc(ref, { answer: { type: answer.type, sdp: answer.sdp } });
      } catch {
        this.cb.onError(this.hostUid, t('netErrSdpExchange'));
      }
    }
    if (this.pc?.remoteDescription) {
      const incoming = data.toCandidates || [];
      for (; this.seenToCandidates < incoming.length; this.seenToCandidates++) {
        try {
          await this.pc.addIceCandidate(incoming[this.seenToCandidates]);
        } catch {
          /* ignore malformed candidate */
        }
      }
    }
  }

  markOpen(): void {
    this.opened = true;
    if (this.timeout) clearTimeout(this.timeout);
  }

  send(msg: NetMessage): boolean {
    return this.channels.send(msg);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timeout) clearTimeout(this.timeout);
    this.unsub?.();
    this.unsub = null;
    this.channels.close();
    try {
      this.pc?.close();
    } catch {
      /* noop */
    }
    this.pc = null;
  }
}
