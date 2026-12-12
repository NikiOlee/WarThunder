import type { PartyDoc } from './types';

export type VoiceScope = 'party' | 'match';
export type VoiceChannel = 'team' | 'all';
export type VoiceInputMode = 'vad' | 'ptt';
export type VoiceConnectionStatus = 'off' | 'connecting' | 'ready' | 'listen_only' | 'error';

export interface VoiceParticipantInfo {
  uid: string;
  nickname: string;
  team: 'a' | 'b' | 'none';
}

export interface VoiceContext {
  scope: VoiceScope;
  scopeId: string;
  mode: 'pvp' | 'coop' | 'party';
  localTeam: 'a' | 'b' | 'none';
  peers: VoiceParticipantInfo[];
}

export interface MatchVoiceInput {
  matchId: string;
  mode: 'pvp' | 'coop';
  teamA: string[];
  players: Array<{ uid: string; nickname: string }>;
}

export function voicePairId(uidA: string, uidB: string): string {
  return uidA < uidB ? `${uidA}_${uidB}` : `${uidB}_${uidA}`;
}

export function isVoiceInitiator(localUid: string, remoteUid: string): boolean {
  return localUid < remoteUid;
}

export function resolveVoiceContext(params: {
  uid: string;
  party: PartyDoc | null;
  match: MatchVoiceInput | null;
}): VoiceContext | null {
  const { uid, party, match } = params;
  if (!uid) return null;

  if (match && match.matchId && match.players.length >= 2) {
    const teamASet = new Set(match.teamA);
    const localTeam: 'a' | 'b' | 'none' =
      match.mode === 'coop' ? 'a' : teamASet.has(uid) ? 'a' : 'b';
    const peers: VoiceParticipantInfo[] = match.players
      .filter((p) => p.uid && p.uid !== uid)
      .map((p) => ({
        uid: p.uid,
        nickname: p.nickname || 'Player',
        team: match.mode === 'coop' ? 'a' : teamASet.has(p.uid) ? 'a' : 'b',
      }));
    if (peers.length > 0) {
      return {
        scope: 'match',
        scopeId: match.matchId,
        mode: match.mode,
        localTeam,
        peers,
      };
    }
  }

  if (party && party.id && party.members.length >= 2 && party.memberUids.includes(uid)) {
    const peers: VoiceParticipantInfo[] = party.members
      .filter((m) => m.uid && m.uid !== uid)
      .map((m) => ({
        uid: m.uid,
        nickname: m.nickname || 'Player',
        team: 'none',
      }));
    if (peers.length > 0) {
      return {
        scope: 'party',
        scopeId: party.id,
        mode: 'party',
        localTeam: 'none',
        peers,
      };
    }
  }

  return null;
}

export function shouldTransmitMic(params: {
  voiceEnabled: boolean;
  micAvailable: boolean;
  micMuted: boolean;
  deafened: boolean;
  inputMode: VoiceInputMode;
  pttPressed: boolean;
  isMutedByAdmin: boolean;
}): boolean {
  if (!params.voiceEnabled) return false;
  if (!params.micAvailable) return false;
  if (params.isMutedByAdmin) return false;
  if (params.micMuted || params.deafened) return false;
  if (params.inputMode === 'ptt') return params.pttPressed;
  return true;
}

export function isPeerAllowedByChannel(params: {
  scope: VoiceScope;
  matchMode: 'pvp' | 'coop' | 'party';
  channel: VoiceChannel;
  localTeam: 'a' | 'b' | 'none';
  peerTeam: 'a' | 'b' | 'none';
}): boolean {
  if (params.scope === 'party' || params.matchMode !== 'pvp') return true;
  if (params.channel === 'all') return true;
  return params.localTeam !== 'none' && params.localTeam === params.peerTeam;
}

export function resolveVoiceChannelOnInputModeChange(
  nextMode: VoiceInputMode,
  currentChannel: VoiceChannel,
): VoiceChannel {
  if (nextMode === 'vad') return 'team';
  return currentChannel === 'all' ? 'all' : 'team';
}

export function resolveVoiceKeyChannel(params: {
  code: string;
  voiceTeamKey: string;
  voiceAllKey: string;
}): VoiceChannel | null {
  if (!params.code) return null;
  if (params.code === params.voiceTeamKey) return 'team';
  if (params.code === params.voiceAllKey) return 'all';
  return null;
}

export function computeAudioLevel(samples: ArrayLike<number>): number {
  if (!samples || samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const centered = (samples[i] - 128) / 128;
    sumSq += centered * centered;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  return Math.min(1, Math.max(0, rms * 3.2));
}
