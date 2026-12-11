import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Headphones,
  HeadphoneOff,
  Mic,
  MicOff,
  Radio,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getLanguage, t } from '../game/i18n';
import { keyName, onSettings, setSetting, settings } from '../game/settings';
import type { NetBattleSnapshot } from '../net/battleNet';
import type { PartyDoc } from '../net/types';
import { getVoiceChat, type VoiceChatSnapshot } from '../net/voiceChat';
import { resolveVoiceContext } from '../net/voiceChatState';

export interface VoiceChatHudProps {
  uid: string;
  party: PartyDoc | null;
  battle: NetBattleSnapshot | null;
  mutedPermanent?: boolean;
  mutedUntilMs?: number;
  inBattle: boolean;
}

export function VoiceChatHud({
  uid,
  party,
  battle,
  mutedPermanent = false,
  mutedUntilMs = 0,
  inBattle,
}: VoiceChatHudProps) {
  const voiceCtrl = useMemo(() => getVoiceChat(), []);
  const [snap, setSnap] = useState<VoiceChatSnapshot>(() => voiceCtrl.getSnapshot());
  const [expanded, setExpanded] = useState<boolean>(() => !inBattle);
  const [lang, setLang] = useState(() => getLanguage());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pttKeyCode, setPttKeyCode] = useState(() => settings.keys.voicePtt || 'KeyV');

  useEffect(() => {
    setExpanded(!inBattle);
  }, [inBattle]);

  useEffect(() => {
    if (!mutedUntilMs || mutedUntilMs <= Date.now()) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, [mutedUntilMs]);

  const isMutedByAdmin = Boolean(mutedPermanent || (mutedUntilMs > 0 && mutedUntilMs > nowMs));

  const context = useMemo(() => {
    const liveMatch =
      battle &&
      battle.matchId &&
      (battle.status === 'signaling' ||
        battle.status === 'waiting' ||
        battle.status === 'starting' ||
        battle.status === 'live')
        ? {
            matchId: battle.matchId,
            mode: (battle.mode || 'pvp') as 'pvp' | 'coop',
            teamA: battle.players.filter((p) => p.team === 'A').map((p) => p.uid),
            players: battle.players.map((p) => ({ uid: p.uid, nickname: p.nickname })),
          }
        : null;

    return resolveVoiceContext({
      uid,
      party,
      match: liveMatch,
    });
  }, [uid, party, battle]);

  useEffect(() => {
    voiceCtrl.updateConfig({
      uid,
      context,
      isMutedByAdmin,
    });
  }, [voiceCtrl, uid, context, isMutedByAdmin]);

  useEffect(() => {
    const unsubVoice = voiceCtrl.subscribe(setSnap);
    const unsubSettings = onSettings((key) => {
      if (key === 'language' || key === '*') setLang(getLanguage());
      if (key === 'keys' || key === '*') setPttKeyCode(settings.keys.voicePtt || 'KeyV');
      if (
        key === '*' ||
        key === 'voiceEnabled' ||
        key === 'voiceInputMode' ||
        key === 'voiceVolume' ||
        key === 'micMuted' ||
        key === 'voiceChannel'
      ) {
        voiceCtrl.onSettingsChanged();
      }
    });
    return () => {
      unsubVoice();
      unsubSettings();
    };
  }, [voiceCtrl]);

  useEffect(() => {
    if (!snap.active || !snap.enabled || snap.inputMode !== 'ptt' || isMutedByAdmin) {
      voiceCtrl.setPttPressed(false);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== pttKeyCode) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!e.repeat) {
        voiceCtrl.setPttPressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== pttKeyCode) return;
      voiceCtrl.setPttPressed(false);
    };
    const onBlur = () => {
      voiceCtrl.setPttPressed(false);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      voiceCtrl.setPttPressed(false);
    };
  }, [voiceCtrl, snap.active, snap.enabled, snap.inputMode, isMutedByAdmin, pttKeyCode]);

  if (!snap.active) return null;

  const connectedCount = snap.peers.filter((p) => p.connected).length;
  const activeSpeakers = snap.peers.filter((p) => p.speaking);
  const channelLabel =
    snap.scope === 'party'
      ? t('voiceChanParty')
      : snap.mode === 'coop'
        ? t('voiceChanTeam')
        : snap.channel === 'all'
          ? t('voiceChanAll')
          : t('voiceChanTeam');

  const statusTone = !snap.enabled
    ? 'off'
    : snap.isMutedByAdmin || snap.deafened
      ? 'muted'
      : snap.status === 'listen_only' || snap.status === 'error'
        ? 'warn'
        : connectedCount > 0 || snap.localSpeaking
          ? 'live'
          : 'connecting';

  return (
    <div
      className={`voice-hud ${inBattle ? 'in-battle' : 'in-lobby'} ${expanded ? 'open' : 'compact'}`}
      data-testid="voice-chat-hud"
    >
      <div className="voice-hud-head">
        <div className="voice-hud-title-wrap">
          <span className={`voice-dot ${statusTone}`} aria-hidden="true" />
          <Radio size={13} />
          <span className="voice-hud-title">{t('voiceHudTitle')}</span>
          <span className="voice-hud-chan">{channelLabel}</span>
          <span className="voice-hud-count">
            {connectedCount}/{snap.peers.length}
          </span>
        </div>

        <div className="voice-hud-controls">
          {snap.inputMode === 'ptt' && snap.enabled && !snap.isMutedByAdmin ? (
            <button
              type="button"
              className={`voice-icon-btn ${snap.transmitting ? 'tx' : ''}`}
              title={`${t('voiceModePtt')} (${keyName(pttKeyCode, lang)})`}
              onPointerDown={() => voiceCtrl.setPttPressed(true)}
              onPointerUp={() => voiceCtrl.setPttPressed(false)}
              onPointerCancel={() => voiceCtrl.setPttPressed(false)}
              onPointerLeave={() => voiceCtrl.setPttPressed(false)}
              data-testid="voice-btn-ptt"
            >
              {snap.micAvailable ? <Mic size={13} /> : <MicOff size={13} />}
              <span>{keyName(pttKeyCode, lang)}</span>
            </button>
          ) : (
            <button
              type="button"
              className={`voice-icon-btn ${snap.micMuted || !snap.enabled || snap.isMutedByAdmin ? 'off' : snap.localSpeaking ? 'tx' : ''}`}
              title={snap.micMuted ? t('voiceBtnUnmuteMic') : t('voiceBtnMuteMic')}
              onClick={() => voiceCtrl.toggleMicMute()}
              disabled={!snap.enabled || snap.isMutedByAdmin}
              data-testid="voice-btn-mic"
            >
              {snap.micMuted || !snap.enabled || snap.isMutedByAdmin ? <MicOff size={13} /> : <Mic size={13} />}
            </button>
          )}

          <button
            type="button"
            className={`voice-icon-btn ${snap.deafened ? 'off' : ''}`}
            title={snap.deafened ? t('voiceBtnUndeafen') : t('voiceBtnDeafen')}
            onClick={() => voiceCtrl.toggleDeafen()}
            disabled={!snap.enabled}
            data-testid="voice-btn-deafen"
          >
            {snap.deafened ? <HeadphoneOff size={13} /> : <Headphones size={13} />}
          </button>

          <button
            type="button"
            className="voice-icon-btn"
            title={expanded ? t('voiceCollapse') : t('voiceExpand')}
            onClick={() => setExpanded((v) => !v)}
            data-testid="voice-btn-expand"
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          </button>
        </div>
      </div>

      {/* Live Speaking Strip */}
      {(snap.localSpeaking || activeSpeakers.length > 0) && (
        <div className="voice-speakers-strip" data-testid="voice-speakers-strip">
          {snap.localSpeaking && (
            <span className="voice-speaker-chip me">
              <Mic size={11} /> {t('voiceYouSpeaking')}
            </span>
          )}
          {activeSpeakers.map((p) => (
            <span key={p.uid} className="voice-speaker-chip">
              <Volume2 size={11} /> {p.nickname}
            </span>
          ))}
        </div>
      )}

      {expanded && (
        <div className="voice-hud-body" data-testid="voice-hud-body">
          {snap.isMutedByAdmin && (
            <div className="voice-alert err" data-testid="voice-admin-muted-banner">
              <AlertCircle size={13} />
              <span>{t('voiceMutedByAdmin')}</span>
            </div>
          )}

          {!snap.enabled && (
            <div className="voice-alert">
              <span>{t('voiceDisabledBanner')}</span>
              <button
                type="button"
                className="voice-mini-btn"
                onClick={() => setSetting('voiceEnabled', true)}
                data-testid="voice-btn-enable"
              >
                {t('voiceBtnEnable')}
              </button>
            </div>
          )}

          {snap.enabled && snap.status === 'listen_only' && (
            <div className="voice-alert warn" data-testid="voice-listen-only-banner">
              <span>{t('voiceListenOnly')}</span>
              <button
                type="button"
                className="voice-mini-btn"
                onClick={() => void voiceCtrl.retryMicrophone()}
                data-testid="voice-btn-retry-mic"
              >
                {t('voiceBtnRetryMic')}
              </button>
            </div>
          )}

          {snap.enabled && (
            <>
              <div className="voice-quick-row">
                <div className="voice-seg" role="group" aria-label={t('setVoiceMode')}>
                  <button
                    type="button"
                    className={snap.inputMode === 'vad' ? 'on' : ''}
                    onClick={() => setSetting('voiceInputMode', 'vad')}
                    data-testid="voice-mode-vad"
                  >
                    {t('voiceModeVad')}
                  </button>
                  <button
                    type="button"
                    className={snap.inputMode === 'ptt' ? 'on' : ''}
                    onClick={() => setSetting('voiceInputMode', 'ptt')}
                    data-testid="voice-mode-ptt"
                  >
                    {t('voiceModePtt')} ({keyName(pttKeyCode, lang)})
                  </button>
                </div>

                {snap.scope === 'match' && snap.mode === 'pvp' && (
                  <div className="voice-seg" role="group" aria-label={t('setVoiceChannel')}>
                    <button
                      type="button"
                      className={snap.channel === 'team' ? 'on' : ''}
                      onClick={() => voiceCtrl.setChannel('team')}
                      data-testid="voice-ch-team"
                    >
                      {t('voiceChanTeam')}
                    </button>
                    <button
                      type="button"
                      className={snap.channel === 'all' ? 'on' : ''}
                      onClick={() => voiceCtrl.setChannel('all')}
                      data-testid="voice-ch-all"
                    >
                      {t('voiceChanAll')}
                    </button>
                  </div>
                )}
              </div>

              <label className="voice-vol-row">
                <span>{t('setVoiceVol')}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={snap.voiceVolume}
                  onChange={(e) => voiceCtrl.setMasterVoiceVolume(parseFloat(e.target.value))}
                  data-testid="voice-master-vol"
                />
                <b>{Math.round(snap.voiceVolume * 100)}%</b>
              </label>

              <div className="voice-peer-list" data-testid="voice-peer-list">
                {snap.peers.map((peer) => (
                  <div
                    key={peer.uid}
                    className={`voice-peer-row ${peer.speaking ? 'speaking' : ''} ${!peer.audible ? 'filtered' : ''}`}
                  >
                    <div className="voice-peer-meta">
                      <span
                        className={`voice-peer-dot ${peer.speaking ? 'speaking' : peer.connected ? 'ok' : 'wait'}`}
                        aria-hidden="true"
                      />
                      <span className="voice-peer-nick">{peer.nickname}</span>
                      {snap.mode === 'pvp' && peer.team !== 'none' && (
                        <span className="voice-peer-team">[{peer.team.toUpperCase()}]</span>
                      )}
                    </div>
                    <div className="voice-peer-actions">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={peer.volume}
                        onChange={(e) => voiceCtrl.setPeerVolume(peer.uid, parseFloat(e.target.value))}
                        aria-label={`${peer.nickname} volume`}
                      />
                      <button
                        type="button"
                        className={`voice-icon-btn ${peer.mutedByMe ? 'off' : ''}`}
                        onClick={() => voiceCtrl.togglePeerMute(peer.uid)}
                        title={peer.mutedByMe ? t('voicePeerUnmute') : t('voicePeerMute')}
                        data-testid={`voice-peer-mute-${peer.uid}`}
                      >
                        {peer.mutedByMe ? <VolumeX size={12} /> : <Volume2 size={12} />}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
