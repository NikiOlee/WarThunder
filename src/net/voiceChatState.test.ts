import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAudioLevel,
  isPeerAllowedByChannel,
  isVoiceInitiator,
  resolveVoiceChannelOnInputModeChange,
  resolveVoiceContext,
  resolveVoiceKeyChannel,
  shouldTransmitMic,
  voicePairId,
} from './voiceChatState.ts';
import type { PartyDoc } from './types.ts';

test('voicePairId and isVoiceInitiator produce canonical ordering', () => {
  assert.equal(voicePairId('uid_b', 'uid_a'), 'uid_a_uid_b');
  assert.equal(voicePairId('uid_a', 'uid_b'), 'uid_a_uid_b');
  assert.equal(isVoiceInitiator('uid_a', 'uid_b'), true);
  assert.equal(isVoiceInitiator('uid_b', 'uid_a'), false);
});

test('resolveVoiceContext prioritizes live match over party and ignores solo party', () => {
  const soloParty: PartyDoc = {
    id: 'p1',
    leaderUid: 'u1',
    mode: 'pvp',
    mapId: 'hills',
    status: 'lobby',
    matchId: null,
    maxPlayers: 4,
    memberUids: ['u1'],
    members: [{ uid: 'u1', nickname: 'Alpha', tankId: 't55', ready: true }],
    createdAt: 1000,
    updatedAt: 1000,
  };
  assert.equal(resolveVoiceContext({ uid: 'u1', party: soloParty, match: null }), null);

  const duoParty: PartyDoc = {
    ...soloParty,
    memberUids: ['u1', 'u2'],
    members: [
      { uid: 'u1', nickname: 'Alpha', tankId: 't55', ready: true },
      { uid: 'u2', nickname: 'Bravo', tankId: 't72', ready: true },
    ],
  };
  const partyCtx = resolveVoiceContext({ uid: 'u1', party: duoParty, match: null });
  assert.ok(partyCtx);
  assert.equal(partyCtx.scope, 'party');
  assert.equal(partyCtx.peers.length, 1);
  assert.equal(partyCtx.peers[0].uid, 'u2');

  const matchCtx = resolveVoiceContext({
    uid: 'u1',
    party: duoParty,
    match: {
      matchId: 'm9',
      mode: 'pvp',
      teamA: ['u1', 'u2'],
      players: [
        { uid: 'u1', nickname: 'Alpha' },
        { uid: 'u2', nickname: 'Bravo' },
        { uid: 'u3', nickname: 'Enemy1' },
      ],
    },
  });
  assert.ok(matchCtx);
  assert.equal(matchCtx.scope, 'match');
  assert.equal(matchCtx.localTeam, 'a');
  assert.equal(matchCtx.peers.find((p) => p.uid === 'u3')?.team, 'b');
});

test('shouldTransmitMic enforces mute, deafen, admin mute, and PTT state', () => {
  const base = {
    voiceEnabled: true,
    micAvailable: true,
    micMuted: false,
    deafened: false,
    inputMode: 'vad' as const,
    pttPressed: false,
    isMutedByAdmin: false,
  };
  assert.equal(shouldTransmitMic(base), true);
  assert.equal(shouldTransmitMic({ ...base, isMutedByAdmin: true }), false);
  assert.equal(shouldTransmitMic({ ...base, micMuted: true }), false);
  assert.equal(shouldTransmitMic({ ...base, deafened: true }), false);
  assert.equal(shouldTransmitMic({ ...base, micAvailable: false }), false);
  assert.equal(shouldTransmitMic({ ...base, inputMode: 'ptt', pttPressed: false }), false);
  assert.equal(shouldTransmitMic({ ...base, inputMode: 'ptt', pttPressed: true }), true);
});

test('isPeerAllowedByChannel separates PvP team vs all while allowing coop/party', () => {
  assert.equal(
    isPeerAllowedByChannel({
      scope: 'match',
      matchMode: 'pvp',
      channel: 'team',
      localTeam: 'a',
      peerTeam: 'a',
    }),
    true,
  );
  assert.equal(
    isPeerAllowedByChannel({
      scope: 'match',
      matchMode: 'pvp',
      channel: 'team',
      localTeam: 'a',
      peerTeam: 'b',
    }),
    false,
  );
  assert.equal(
    isPeerAllowedByChannel({
      scope: 'match',
      matchMode: 'pvp',
      channel: 'all',
      localTeam: 'a',
      peerTeam: 'b',
    }),
    true,
  );
  assert.equal(
    isPeerAllowedByChannel({
      scope: 'match',
      matchMode: 'coop',
      channel: 'team',
      localTeam: 'a',
      peerTeam: 'a',
    }),
    true,
  );
});

test('resolveVoiceChannelOnInputModeChange defaults VAD to team and resolveVoiceKeyChannel maps L / Left Alt', () => {
  assert.equal(resolveVoiceChannelOnInputModeChange('vad', 'all'), 'team');
  assert.equal(resolveVoiceChannelOnInputModeChange('vad', 'team'), 'team');
  assert.equal(resolveVoiceChannelOnInputModeChange('ptt', 'all'), 'all');
  assert.equal(resolveVoiceKeyChannel({ code: 'KeyL', voiceTeamKey: 'KeyL', voiceAllKey: 'AltLeft' }), 'team');
  assert.equal(resolveVoiceKeyChannel({ code: 'AltLeft', voiceTeamKey: 'KeyL', voiceAllKey: 'AltLeft' }), 'all');
  assert.equal(resolveVoiceKeyChannel({ code: 'KeyW', voiceTeamKey: 'KeyL', voiceAllKey: 'AltLeft' }), null);
});

test('computeAudioLevel scales silence near 0 and peaks near 1', () => {
  assert.equal(computeAudioLevel([128, 128, 128, 128]), 0);
  assert.equal(computeAudioLevel([255, 0, 255, 0]), 1);
});
