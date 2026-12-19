import {
  detectTouchDeviceHint,
  getKeyLabels,
  keyName,
  resetSettings,
  setKeyBind,
  setSetting,
  setTutorialSettings,
  settings,
  storage,
  type ControlMode,
  type GameSettings,
  type KeyAction,
  type SupportedLanguage,
  type TutorialDepth,
} from './settings';
import { audio } from './audio';
import {
  resolveVoiceChannelOnInputModeChange,
  type VoiceInputMode,
} from '../net/voiceChatState';
import {
  getAllTanks,
  getSelectedTankId,
  getTankPowerRating,
  getTankSpec,
  getVehiclesByCategory,
  setSelectedTankId,
  type TankSpec,
  type VehicleCategory,
} from './tanks';
import { getSilver, isTankOwned, purchaseTank } from './economy';
import { getAllModes, getModeDef } from './modes';
import { isLondonMap, isModeOptionLocked } from './bombardment';
import { computeFrontDamage } from './damage';
import {
  clearMatchHistory,
  formatMatchTimestamp,
  getMatchHistory,
  MAX_MATCH_HISTORY,
  summarizeMatchHistory,
} from './matchHistory';
import {
  clearMatchHistoryInCloud,
  getAccountSnapshot,
  logoutAccount,
  purchaseTankViaServer,
  saveSelectedTankToCloud,
} from '../firebase/accountStore';
import {
  applyDocumentLanguage,
  getLanguage,
  getMapText,
  getModeText,
  getTankText,
  setLanguage,
  t,
} from './i18n';
import {
  createInitialMatchSelectState,
  getSelectableMapsForMode,
  getSelectableModes,
  isBombardmentModeSelected,
  isMatchSelectionComplete,
  selectMatchMap,
  selectMatchMode,
  selectOnlineFormat,
  selectOpponentType,
  type MatchSelectState,
} from './matchSelect';
import mapHillsImg from '../assets/images/map_hills_1797503861890.jpg';
import mapCityImg from '../assets/images/map_city_1797503860490.jpg';
import mapLondonImg from '../assets/images/map_london_1797665624647.jpg';
import mapParisImg from '../assets/images/map_paris_1797666170141.jpg';
import mapMoscowImg from '../assets/images/map_moscow_1797665625408.jpg';
import type { BenchmarkProfileId, BenchmarkSummary } from './benchmark';

interface SettingItem {
  k?: keyof GameSettings;
  t: 'range' | 'check' | 'select' | 'keys' | 'section';
  l?: string;
  min?: number;
  max?: number;
  step?: number;
  pct?: boolean;
  num?: boolean;
  opts?: Array<[string | number, string]>;
  controlOnly?: ControlMode;
}

function getLocalizedTabs(): Record<string, { label: string; items: SettingItem[] }> {
  return {
    sound: {
      label: t('tabSound'),
      items: [
        { k: 'master', t: 'range', l: t('setMaster'), min: 0, max: 1, step: 0.05, pct: true },
        { k: 'music', t: 'range', l: t('setMusic'), min: 0, max: 1, step: 0.05, pct: true },
        { k: 'sfx', t: 'range', l: t('setSfx'), min: 0, max: 1, step: 0.05, pct: true },
        { k: 'engine', t: 'range', l: t('setEngine'), min: 0, max: 1, step: 0.05, pct: true },
        { t: 'section', l: t('voiceSecHead') },
        { k: 'voiceEnabled', t: 'check', l: t('setVoiceEnabled') },
        {
          k: 'voiceInputMode',
          t: 'select',
          l: t('setVoiceMode'),
          opts: [
            ['vad', t('voiceModeVad')],
            ['ptt', t('voiceModePtt')],
          ],
        },
        { k: 'voiceVolume', t: 'range', l: t('setVoiceVol'), min: 0, max: 1, step: 0.05, pct: true },
        {
          k: 'voiceChannel',
          t: 'select',
          l: t('setVoiceChannel'),
          opts: [
            ['team', t('voiceChanTeam')],
            ['all', t('voiceChanAll')],
          ],
        },
      ],
    },
    controls: {
      label: t('tabControls'),
      items: [
        { k: 'sens', t: 'range', l: t('setSens'), min: 0.2, max: 3, step: 0.05, controlOnly: 'pc' },
        { k: 'touchSens', t: 'range', l: t('setTouchSens'), min: 0.3, max: 2.8, step: 0.05, controlOnly: 'touch' },
        { k: 'sensSniper', t: 'range', l: t('setSensSniper'), min: 0.2, max: 3, step: 0.05 },
        { k: 'invertY', t: 'check', l: t('setInvertY') },
        { t: 'keys', controlOnly: 'pc' },
      ],
    },
    graphics: {
      label: t('tabGraphics'),
      items: [
        { t: 'section', l: t('gfxSecPerf') },
        {
          k: 'fpsLimit',
          t: 'select',
          num: true,
          l: t('setFpsLimit'),
          opts: [
            [0, t('optFpsUnlimited')],
            [120, '120 FPS'],
            [60, '60 FPS'],
            [30, '30 FPS'],
          ],
        },
        {
          k: 'resolution',
          t: 'select',
          num: true,
          l: t('setResolution'),
          opts: [
            [0.5, '50%'],
            [0.6, '60%'],
            [0.8, '80%'],
            [1, '100%'],
            [1.25, '125%'],
          ],
        },
        {
          k: 'dprCap',
          t: 'select',
          num: true,
          l: t('setDprCap'),
          opts: [
            [1, '1.0x'],
            [1.5, '1.5x'],
            [2, '2.0x'],
          ],
        },
        { k: 'showFps', t: 'check', l: t('setShowFps') },
        { t: 'section', l: t('gfxSecLighting') },
        {
          k: 'shadows',
          t: 'select',
          l: t('setShadows'),
          opts: [
            ['off', t('optOff')],
            ['low', t('optLow')],
            ['medium', t('optMed')],
            ['high', t('optHigh')],
            ['ultra', t('optUltra')],
          ],
        },
        {
          k: 'shadowType',
          t: 'select',
          l: t('setShadowType'),
          opts: [
            ['basic', t('optShadowBasic')],
            ['pcf', t('optShadowPcf')],
            ['soft', t('optShadowSoft')],
          ],
        },
        { k: 'envReflections', t: 'check', l: t('setEnvReflections') },
        { k: 'post', t: 'check', l: t('setPost') },
        { k: 'bloom', t: 'range', l: t('setBloom'), min: 0, max: 1.2, step: 0.05 },
        { k: 'colorSaturation', t: 'range', l: t('setColorSat'), min: 0.6, max: 1.4, step: 0.05 },
        { k: 'exposureBias', t: 'range', l: t('setExposure'), min: 0.7, max: 1.4, step: 0.05 },
        { k: 'vignette', t: 'check', l: t('setVignette') },
        { t: 'section', l: t('gfxSecWorld') },
        {
          k: 'drawDist',
          t: 'select',
          l: t('setDrawDist'),
          opts: [
            ['low', t('optLow')],
            ['medium', t('optMed')],
            ['high', t('optHigh')],
            ['ultra', t('optUltra')],
          ],
        },
        { k: 'lodScale', t: 'range', l: t('setLodScale'), min: 0.5, max: 1.5, step: 0.05 },
        {
          k: 'grass',
          t: 'select',
          num: true,
          l: t('setGrass'),
          opts: [
            [0, t('optOff')],
            [0.25, '25%'],
            [0.5, t('optMed')],
            [0.75, '75%'],
            [1, t('optHigh')],
          ],
        },
        { k: 'particles', t: 'range', l: t('setParticles'), min: 0.25, max: 1.5, step: 0.05 },
        { k: 'fov', t: 'range', l: t('setFov'), min: 50, max: 95, step: 1 },
      ],
    },
    game: {
      label: t('tabGame'),
      items: [
        { k: 'hitcam', t: 'check', l: t('setHitcam') },
        { k: 'hints', t: 'check', l: t('setHints') },
        { k: 'botSkill', t: 'range', l: t('setBotSkill'), min: 0.4, max: 1.8, step: 0.05 },
      ],
    },
  };
}

export interface MapDef {
  id: string;
  name: string;
  desc: string;
}

export interface MatchEndSummary {
  won: boolean;
  modeName: string;
  scoreLabel: string;
  scoreText?: string;
  subLabel?: string;
  teamAScore: number;
  teamBScore: number;
  targetGoal: number;
  playerKills: number;
  playerDeaths: number;
  matchSilverEarned: number;
  victorySilver: number;
  totalSilver: number;
}

export interface UIHandlers {
  play: (fresh: boolean) => void;
  resume: () => void;
  toMenu: () => void;
  started: () => boolean;
  maps: MapDef[];
  getMap: () => string;
  setMap: (id: string) => void;
  getModeId: () => string;
  setModeId: (id: string) => void;
  onSelectTank: (tankId: string) => void;
  onPreviewTank?: (tankId: string) => void;
  onHangarToggle: (open: boolean) => void;
  startBenchmark: () => void;
  startTutorial: (depth: TutorialDepth) => void;
}

export function createUI(h: UIHandlers) {
  const $ = (id: string) => document.getElementById(id)!;
  const menu = $('menu');
  const panels: Record<string, HTMLElement> = {
    languageSelect: $('languageSelectPanel'),
    rulesAccept: $('rulesAcceptPanel'),
    controlSelect: $('controlSelectPanel'),
    benchmarkHint: $('benchmarkHintPanel'),
    main: $('mainPanel'),
    pause: $('pausePanel'),
    settings: $('settingsPanel'),
    matchSelect: $('matchSelectScreen'),
    history: $('historyPanel'),
    credits: $('creditsPanel'),
    hangar: $('hangarScreen'),
    matchEnd: $('matchEndPanel'),
    benchmarkResult: $('benchmarkResultPanel'),
    tutorialOffer: $('tutorialOfferPanel'),
    tutorialComplete: $('tutorialCompletePanel'),
  };

  document.body.dataset.control = settings.controlMode;

  const ui = {
    rebinding: false,
    from: 'main',
    currentScreen: 'main' as string | null,
    show(which: string | null) {},
    openSettings(from: string, tTab?: string) {},
    openTutorialOffer(from: string, onboarding?: boolean) {},
    showTutorialComplete(opts: { depth: TutorialDepth; rewardGranted: boolean; rewardSilver: number }) {},
    showMatchEnd(summary: MatchEndSummary) {},
    showBenchmarkResults(
      summary: BenchmarkSummary,
      onChooseProfile: (id: BenchmarkProfileId) => void,
      onBack: () => void,
    ) {},
    refreshSilver() {},
    updateAllStaticTexts() {},
    renderLanguageCards() {},
    syncAuthUi() {},
    syncOnboarding() {},
    noteAuthLanguageChange() {},
    getInspectedTankId(): string | null {
      return null;
    },
  };

  let tab = 'sound';
  let inspectedTankId: string | null = null;
  let hangarCategory: VehicleCategory = 'tank';
  let offerFrom = 'main';
  let offerOnboarding = false;
  let manualLangSwitch = false;
  let rulesScrolledToBottom = false;
  let sessionPinnedLang: SupportedLanguage | null = null;
  let matchSelectState: MatchSelectState = createInitialMatchSelectState(
    h.getModeId(),
    h.getMap(),
    h.maps,
  );
  let netSearchState = {
    searching: document.body.dataset.netSearching === '1',
    canCancel: document.body.dataset.netCanCancel !== '0',
  };

  const MAP_PREVIEW_IMAGES: Record<string, string> = {
    hills: mapHillsImg,
    city: mapCityImg,
    london: mapLondonImg,
    paris: mapParisImg,
    moscow: mapMoscowImg,
  };

  const rulesScrollBox = document.getElementById('rulesScrollBox');
  const rulesOkBtn = document.getElementById('bRulesOk') as HTMLButtonElement | null;
  const rulesStatusEl = document.getElementById('rulesScrollStatus');

  function updateRulesScrollUI(): void {
    if (!rulesScrollBox || !rulesOkBtn || !rulesStatusEl) return;
    if (!rulesScrolledToBottom) {
      const remaining = rulesScrollBox.scrollHeight - rulesScrollBox.clientHeight - rulesScrollBox.scrollTop;
      if (rulesScrollBox.scrollHeight > 0 && remaining <= 12) {
        rulesScrolledToBottom = true;
      }
    }
    rulesOkBtn.disabled = !rulesScrolledToBottom;
    rulesStatusEl.textContent = rulesScrolledToBottom ? t('rulesScrollDone') : t('rulesScrollHint');
    rulesStatusEl.classList.toggle('ready', rulesScrolledToBottom);
  }

  rulesScrollBox?.addEventListener('scroll', updateRulesScrollUI);

  function isAuthResolved(): boolean {
    const st = getAccountSnapshot().status;
    return st === 'authenticated' || st === 'guest';
  }

  function resolveOnboardingScreen(): string | null {
    if (!settings.languageChosen) return 'languageSelect';
    if (!isAuthResolved()) return null;
    if (!settings.rulesAccepted) return 'rulesAccept';
    if (!settings.controlChosen) return 'controlSelect';
    if (!settings.benchmarkHintSeen) return 'benchmarkHint';
    if (!settings.tutorial?.completed && !settings.tutorial?.skipped) return 'tutorialOffer';
    return 'main';
  }

  function advanceOnboarding(): void {
    const next = resolveOnboardingScreen();
    if (next === 'tutorialOffer') {
      openTutorialOffer('main', true);
    } else {
      show(next);
    }
  }

  ui.noteAuthLanguageChange = () => {
    if (sessionPinnedLang !== null && !isAuthResolved()) {
      sessionPinnedLang = getLanguage();
    }
  };

  ui.syncOnboarding = () => {
    if (sessionPinnedLang && isAuthResolved()) {
      if (getLanguage() !== sessionPinnedLang) {
        setSetting('language', sessionPinnedLang);
        applyDocumentLanguage(sessionPinnedLang);
        updateAllStaticTexts();
      }
    }
    const cur = ui.currentScreen;
    if (cur === 'languageSelect' && manualLangSwitch) return;
    if (
      cur === null ||
      cur === 'languageSelect' ||
      cur === 'rulesAccept' ||
      cur === 'controlSelect' ||
      cur === 'benchmarkHint' ||
      cur === 'tutorialOffer'
    ) {
      const expected = resolveOnboardingScreen();
      if (expected !== cur) {
        advanceOnboarding();
      }
    }
  };

  function syncTutorialMainButton(): void {
    const bTut = document.getElementById('bTutorialMain');
    if (!bTut) return;
    const tut = settings.tutorial;
    bTut.classList.toggle('done', Boolean(tut?.completed));
    if (tut?.completed) {
      bTut.textContent = `${t('btnTutorialMain')} · ${t('btnTutorialBadgeDone')}`;
    } else if (tut?.skipped) {
      bTut.textContent = `${t('btnTutorialMain')} · ${t('btnTutorialBadgeSkip')}`;
    } else {
      bTut.textContent = t('btnTutorialMain');
    }
  }

  function syncTutorialOfferUI(): void {
    const skipBtn = $('bTutOfferSkipOrBack');
    if (skipBtn) {
      skipBtn.textContent = offerOnboarding ? t('tutOfferSkipBtn') : t('tutOfferBackBtn');
    }
  }

  function applyControlChoice(nextMode: ControlMode): void {
    setSetting('controlMode', nextMode);
    setSetting('controlChosen', true);
    document.body.dataset.control = nextMode;
  }

  function renderLanguageCards(): void {
    const cur = getLanguage();
    $('bLangRu')?.classList.toggle('selected', cur === 'ru');
    $('bLangSr')?.classList.toggle('selected', cur === 'sr');
    $('bLangEn')?.classList.toggle('selected', cur === 'en');

    $('badgeLangRu')?.classList.toggle('hidden', cur !== 'ru');
    $('badgeLangSr')?.classList.toggle('hidden', cur !== 'sr');
    $('badgeLangEn')?.classList.toggle('hidden', cur !== 'en');

    const backBtn = $('bLangBack');
    if (backBtn) {
      backBtn.style.display = 'inline-block';
      backBtn.classList.toggle('dim', settings.languageChosen);
      backBtn.textContent = settings.languageChosen ? t('btnDone') : t('rulesOkBtn');
    }
  }
  ui.renderLanguageCards = renderLanguageCards;

  function updateAllStaticTexts(): void {
    applyDocumentLanguage();

    // Main panel
    const bPlay = $('bPlay');
    if (bPlay) bPlay.textContent = h.started() ? t('btnContinueBattle') : t('btnPlay');
    const bNew = $('bNew');
    if (bNew) bNew.textContent = t('btnNewBattle');
    const bHangar = $('bHangar');
    if (bHangar) bHangar.textContent = t('btnHangar');
    const bSet = $('bSet');
    if (bSet) bSet.textContent = t('btnSettings');
    const bHistory = $('bHistory');
    if (bHistory) bHistory.textContent = t('btnHistory');
    const bCtl = $('bCtl');
    if (bCtl) bCtl.textContent = t('btnControls');
    const bCredits = $('bCredits');
    if (bCredits) bCredits.textContent = t('btnCredits');
    syncOnlineButtonState();
    // Note: bLang text remains invariant «Язык/Language/Jezik»
    const playEaster = $('playEaster');
    if (playEaster) playEaster.textContent = t('playEaster');
    const orbitHint = $('menuOrbitHint');
    if (orbitHint) {
      orbitHint.textContent = settings.controlMode === 'touch' ? t('menuOrbitHintTouch') : t('menuOrbitHint');
    }
    const mainTag = document.querySelector('#mainPanel .tag');
    if (mainTag) mainTag.textContent = t('tankBattleTag');

    // Language Select panel
    const langTag = $('langTag');
    if (langTag) langTag.textContent = t('langChooseTitle');
    const langIntro = $('langIntro');
    if (langIntro) langIntro.textContent = t('langIntro');
    const badgeLangRu = $('badgeLangRu');
    if (badgeLangRu) badgeLangRu.textContent = t('langBadgeSelected', undefined, 'ru');
    const badgeLangSr = $('badgeLangSr');
    if (badgeLangSr) badgeLangSr.textContent = t('langBadgeSelected', undefined, 'sr');
    const badgeLangEn = $('badgeLangEn');
    if (badgeLangEn) badgeLangEn.textContent = t('langBadgeSelected', undefined, 'en');
    const bLangBack = $('bLangBack');
    if (bLangBack) bLangBack.textContent = settings.languageChosen ? t('btnDone') : t('rulesOkBtn');

    // Control Select panel
    const ctrlTag = document.querySelector('#controlSelectPanel .tag');
    if (ctrlTag) ctrlTag.textContent = t('ctrlChooseTitle');
    const ctrlIntro = document.querySelector('#controlSelectPanel .ctrl-intro');
    if (ctrlIntro) ctrlIntro.textContent = t('ctrlIntro');
    const ctrlRecPc = $('ctrlRecPc');
    if (ctrlRecPc) ctrlRecPc.textContent = t('ctrlRecommended');
    const ctrlRecTouch = $('ctrlRecTouch');
    if (ctrlRecTouch) ctrlRecTouch.textContent = t('ctrlRecommended');
    const choosePcTitle = document.querySelector('#bChoosePc .ctrl-card-title');
    if (choosePcTitle) choosePcTitle.textContent = t('ctrlPcTitle');
    const choosePcDesc = document.querySelector('#bChoosePc .ctrl-card-desc');
    if (choosePcDesc) choosePcDesc.textContent = t('ctrlPcDesc');
    const chooseTouchTitle = document.querySelector('#bChooseTouch .ctrl-card-title');
    if (chooseTouchTitle) chooseTouchTitle.textContent = t('ctrlTouchTitle');
    const chooseTouchDesc = document.querySelector('#bChooseTouch .ctrl-card-desc');
    if (chooseTouchDesc) chooseTouchDesc.textContent = t('ctrlTouchDesc');

    // Hangar Screen
    const hTitle = document.querySelector('#hangarScreen .hangar-title');
    if (hTitle) hTitle.textContent = t('hangarTitle');
    const hSub = document.querySelector('#hangarScreen .hangar-sub');
    if (hSub) hSub.textContent = t('hangarSub');
    const hsLabel = document.querySelector('#hangarSilver .hs-label');
    if (hsLabel) hsLabel.textContent = t('hangarSilver');
    const bHangarBack = $('bHangarBack');
    if (bHangarBack) bHangarBack.textContent = t('hangarBackBtn');
    const hSecLabel = document.querySelector('#hangarScreen .hangar-sec-label');
    if (hSecLabel) hSecLabel.textContent = t('hangarRoster');
    const hHint = $('hangarHint');
    if (hHint) hHint.textContent = t('hangarHint');
    const bHSelect = $('bHangarSelect');
    if (bHSelect) bHSelect.textContent = t('hangarBtnSelect');
    const bTabTanks = $('bHangarTabTanks');
    if (bTabTanks) bTabTanks.textContent = t('hangarTabTanks');
    const bTabArty = $('bHangarTabArtillery');
    if (bTabArty) bTabArty.textContent = t('hangarTabArtillery');

    // Match Selection static labels
    const msTitleEl = $('msTitle');
    if (msTitleEl) msTitleEl.textContent = t('msTitle');
    const bMatchClose = $('bMatchClose');
    if (bMatchClose) bMatchClose.textContent = `✕ ${t('msBackToMenu')}`;
    const bMatchFriends = $('bMatchFriends');
    if (bMatchFriends) bMatchFriends.textContent = t('msFriendsPartyBtn');
    const bMatchLaunch = $('bMatchLaunch');
    if (bMatchLaunch) {
      bMatchLaunch.textContent = netSearchState.searching ? t('msCancelBtn') : t('msLaunchBtn');
      bMatchLaunch.classList.toggle('cancel', netSearchState.searching);
    }
    const bMatchSignIn = $('bMatchSignIn');
    if (bMatchSignIn) bMatchSignIn.textContent = t('authGuestSignInBtn');

    // Battle History
    const histH2 = document.querySelector('#historyPanel h2');
    if (histH2) histH2.textContent = t('histTitle');
    const histEmpty = $('historyEmpty');
    if (histEmpty) histEmpty.textContent = t('histEmpty');
    const bHistClear = $('bHistoryClear');
    if (bHistClear) bHistClear.textContent = t('histClearBtn');
    const bHistBack = $('bHistoryBack');
    if (bHistBack) bHistBack.textContent = t('btnBack');

    // Pause Panel
    const pauseH2 = document.querySelector('#pausePanel h2');
    if (pauseH2) pauseH2.textContent = t('pauseTitle');
    const bResume = $('bResume');
    if (bResume) bResume.textContent = t('btnResume');
    const bPauseSet = $('bPauseSet');
    if (bPauseSet) bPauseSet.textContent = t('btnSettings');
    const bTutPause = document.getElementById('bTutorialPause');
    if (bTutPause) bTutPause.textContent = t('btnTutorialMain');
    const bToMenu = $('bToMenu');
    if (bToMenu) bToMenu.textContent = t('btnBackToMenu');

    // Match End Panel
    const bMeHangar = $('bMeHangar');
    if (bMeHangar) bMeHangar.textContent = t('btnToHangar');
    const bMeMenu = $('bMeMenu');
    if (bMeMenu) bMeMenu.textContent = t('btnBackToMenu');
    const bMeAgain = $('bMeAgain');
    if (bMeAgain) bMeAgain.textContent = t('btnNewBattle');

    // Settings Panel
    const setH2 = document.querySelector('#settingsPanel h2');
    if (setH2) setH2.textContent = t('settingsTitle');
    const bReset = $('bReset');
    if (bReset) bReset.textContent = t('btnReset');
    const bBack = $('bBack');
    if (bBack) bBack.textContent = ui.from === 'tutorialOfferOnboarding' ? t('benchHintNextBtn') : t('btnBack');

    // Credits Panel
    const creditsH2 = document.querySelector('#creditsPanel h2');
    if (creditsH2) creditsH2.textContent = t('creditsTitle');
    const creditsTag = $('creditsTag');
    if (creditsTag) creditsTag.textContent = t('creditsTag');
    const creditsArbuzName = $('creditsArbuzName');
    if (creditsArbuzName) creditsArbuzName.textContent = t('creditsArbuzName');
    const creditsArbuzRole = $('creditsArbuzRole');
    if (creditsArbuzRole) creditsArbuzRole.textContent = t('creditsArbuzRole');
    const creditsMandarinName = $('creditsMandarinName');
    if (creditsMandarinName) creditsMandarinName.textContent = t('creditsMandarinName');
    const creditsMandarinRole = $('creditsMandarinRole');
    if (creditsMandarinRole) creditsMandarinRole.textContent = t('creditsMandarinRole');
    const creditsMadeWithLabel = $('creditsMadeWithLabel');
    if (creditsMadeWithLabel) creditsMadeWithLabel.textContent = t('creditsMadeWithLabel');
    const creditsToolsList = $('creditsToolsList');
    if (creditsToolsList) creditsToolsList.textContent = t('creditsToolsList');
    const bCreditsBack = $('bCreditsBack');
    if (bCreditsBack) bCreditsBack.textContent = t('btnBack');

    // Scoreboard
    const sbSub = document.querySelector('#scoreboard .sb-sub');
    if (sbSub) sbSub.textContent = t('sbSub');
    const bSbClose = $('bSbClose');
    if (bSbClose) bSbClose.textContent = t('btnClose');
    const sbAlly = document.querySelector('#scoreboard .sb-col-title.ally');
    if (sbAlly) sbAlly.textContent = t('sbAllies');
    const sbEnemy = document.querySelector('#scoreboard .sb-col-title.enemy');
    if (sbEnemy) sbEnemy.textContent = t('sbEnemies');

    // Battle HUD static elements
    const rbRangeLbl = $('rbRangeLbl');
    if (rbRangeLbl) rbRangeLbl.textContent = t('hudDistance');
    const rbZoomLbl = $('rbZoomLbl');
    if (rbZoomLbl) rbZoomLbl.textContent = t('hudZoom');
    const rbCompLbl = $('rbCompLbl');
    if (rbCompLbl) rbCompLbl.textContent = t('hudComp');
    const rbMvLbl = $('rbMvLbl');
    if (rbMvLbl) rbMvLbl.textContent = t('hudMv');
    const rbMvUnit = $('rbMvUnit');
    if (rbMvUnit) rbMvUnit.textContent = t('hudMps');

    const statusSpeedLbl = $('statusSpeedLbl');
    if (statusSpeedLbl) statusSpeedLbl.textContent = t('hudKmh');
    const statusGearLbl = $('statusGearLbl');
    if (statusGearLbl) statusGearLbl.textContent = t('hudGear');
    const statusHullLbl = $('statusHullLbl');
    if (statusHullLbl) statusHullLbl.textContent = t('hudHull');
    const statusTurretLbl = $('statusTurretLbl');
    if (statusTurretLbl) statusTurretLbl.textContent = t('hudTurret');

    const hpLbl = $('hpLbl');
    if (hpLbl) hpLbl.textContent = t('hudDurability');
    const hpKillsLbl = $('hpKillsLbl');
    if (hpKillsLbl) hpKillsLbl.textContent = t('hudKills');
    const hpAliveLbl = $('hpAliveLbl');
    if (hpAliveLbl) hpAliveLbl.textContent = t('hudAlive');

    const msAllyLbl = $('msAllyLbl');
    if (msAllyLbl) msAllyLbl.textContent = t('hudWe');
    const msEnemyLbl = $('msEnemyLbl');
    if (msEnemyLbl) msEnemyLbl.textContent = t('hudEnemiesText');
    const msTimerLbl = $('msTimerLbl');
    if (msTimerLbl) msTimerLbl.textContent = t('hudRemaining');

    const bossFlameTxt = document.querySelector('#bossBar .boss-flame-txt');
    if (bossFlameTxt) bossFlameTxt.textContent = t('hudBossFlame');

    const specTitle = document.querySelector('#spectatorBar .spec-title');
    if (specTitle) specTitle.textContent = t('hudSpectatorTitle');
    const specTargetLbl = $('specTargetLbl');
    if (specTargetLbl) specTargetLbl.textContent = t('hudWatching');
    const bSpecPrev = $('bSpecPrev');
    if (bSpecPrev) bSpecPrev.textContent = t('hudSpecPrev');
    const bSpecNext = $('bSpecNext');
    if (bSpecNext) bSpecNext.textContent = t('hudSpecNext');
    const specHint = document.querySelector('#spectatorBar .spec-hint');
    if (specHint) specHint.textContent = t('hudSpecHint');

    // Touch HUD static labels
    const apsBadgeLbl = $('apsBadgeLbl');
    if (apsBadgeLbl) apsBadgeLbl.textContent = t('hudApsName');
    const tBtnScore = $('tBtnScore');
    if (tBtnScore) tBtnScore.textContent = t('tBtnScore');
    const tBtnPause = $('tBtnPause');
    if (tBtnPause) tBtnPause.textContent = t('tBtnPause');
    const tBtnBinoc = $('tBtnBinoc');
    if (tBtnBinoc) tBtnBinoc.textContent = t('tBtnBinoc');
    const tBtnSniper = $('tBtnSniper');
    if (tBtnSniper) tBtnSniper.textContent = t('tBtnSniper');
    const tBtnMgReload = $('tBtnMgReload');
    if (tBtnMgReload) tBtnMgReload.textContent = t('tBtnMgReload');
    const tBtnMgLabel = document.querySelector('#tBtnMg .tbtn-label');
    if (tBtnMgLabel) tBtnMgLabel.textContent = t('tBtnMgPad');
    const tBtnFireLabel = document.querySelector('#tBtnFire .tbtn-label');
    if (tBtnFireLabel) tBtnFireLabel.textContent = t('tBtnFire');
    const thTag = $('thermalHudTag');
    if (thTag) thTag.textContent = t('hudThermalTag');
    const wsHdr = $('weakspotHdr');
    if (wsHdr) wsHdr.textContent = t('hudWeakspotHdr');

    // Benchmark HUD & Results Modal
    const benchHudTitle = $('benchHudTitle');
    if (benchHudTitle) benchHudTitle.textContent = t('benchHudTitle');
    const benchLiveFpsLbl = $('benchLiveFpsLbl');
    if (benchLiveFpsLbl) benchLiveFpsLbl.textContent = t('benchLiveFps');
    const benchFrameMsLbl = $('benchFrameMsLbl');
    if (benchFrameMsLbl) benchFrameMsLbl.textContent = t('benchFrameMs');
    const benchAvgFpsLbl = $('benchAvgFpsLbl');
    if (benchAvgFpsLbl) benchAvgFpsLbl.textContent = t('benchAvgFps');
    const benchLowFpsLbl = $('benchLowFpsLbl');
    if (benchLowFpsLbl) benchLowFpsLbl.textContent = t('benchOnePctLow');
    const bBenchStop = $('bBenchStop');
    if (bBenchStop) bBenchStop.textContent = t('benchStopBtn');

    const benchResultTitle = $('benchResultTitle');
    if (benchResultTitle) benchResultTitle.textContent = t('benchResultTitle');
    const benchResultTag = $('benchResultTag');
    if (benchResultTag) benchResultTag.textContent = t('benchResultTag');
    const benchTitleMaxFps = $('benchTitleMaxFps');
    if (benchTitleMaxFps) benchTitleMaxFps.textContent = t('benchBtnMaxFps');
    const benchDescMaxFps = $('benchDescMaxFps');
    if (benchDescMaxFps) benchDescMaxFps.textContent = t('benchDescMaxFps');
    const benchTitleMaxGfx = $('benchTitleMaxGfx');
    if (benchTitleMaxGfx) benchTitleMaxGfx.textContent = t('benchBtnMaxGfx');
    const benchDescMaxGfx = $('benchDescMaxGfx');
    if (benchDescMaxGfx) benchDescMaxGfx.textContent = t('benchDescMaxGfx');
    const benchTitle60Fps = $('benchTitle60Fps');
    if (benchTitle60Fps) benchTitle60Fps.textContent = t('benchBtn60Fps');
    const benchDesc60Fps = $('benchDesc60Fps');
    if (benchDesc60Fps) benchDesc60Fps.textContent = t('benchDesc60Fps');
    for (const badgeId of ['benchRecMaxFps', 'benchRecMaxGfx', 'benchRec60Fps']) {
      const bEl = $(badgeId);
      if (bEl) bEl.textContent = t('benchRecommendedBadge');
    }
    const bBenchBack = $('bBenchBack');
    if (bBenchBack) bBenchBack.textContent = t('benchBackToSettings');

    // Tutorial UI & Panels
    syncTutorialMainButton();
    const setTxt = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setTxt('tutOfferTitle', t('tutOfferTitle'));
    setTxt('tutOfferTag', t('tutOfferTag'));
    setTxt('tutOfferIntro', t('tutOfferIntro'));
    setTxt('bTutOfferStart', t('tutOfferStartBtn'));
    setTxt('tutCommanderTag', t('tutCommanderName'));
    const cmdImg = document.getElementById('tutCommanderImg') as HTMLImageElement | null;
    if (cmdImg) cmdImg.alt = t('tutCommanderName');
    setTxt('tutCompleteTitle', t('tutCompleteTitle'));
    setTxt('tutCompleteTag', t('tutCompleteTag'));
    setTxt('bTutCompleteReplay', t('tutCompleteReplay'));
    setTxt('bTutCompleteMenu', t('tutCompleteMenu'));
    setTxt('bTutHint', t('tutBtnHint'));
    setTxt('bTutSkipStep', t('tutBtnSkipStep'));
    setTxt('bTutExit', t('tutBtnExit'));
    const cardEl = document.getElementById('tutorialCard');
    setTxt('bTutCollapse', cardEl?.classList.contains('collapsed') ? t('tutBtnExpand') : t('tutBtnCollapse'));
    const setHotkey = (id: string, key: string) => {
      const el = document.getElementById(id);
      if (el) el.dataset.hotkey = t(key);
    };
    setHotkey('bTutHint', 'tutHotkeyHint');
    setHotkey('bTutSkipStep', 'tutHotkeySkipStep');
    setHotkey('bTutExit', 'tutHotkeyExit');
    setHotkey('bTutCollapse', 'tutHotkeyCollapse');
    syncTutorialOfferUI();

    // Onboarding Rules & Benchmark Hint panels
    setTxt('rulesTitle', t('rulesTitle'));
    setTxt('rulesTag', t('rulesTag'));
    setTxt('rulesSecChat', t('rulesSecChat'));
    setTxt('rulesChatBody', t('rulesChatBody'));
    setTxt('rulesSecStrict', t('rulesSecStrict'));
    setTxt('rulesStrictBody', t('rulesStrictBody'));
    setTxt('rulesSecFairPlay', t('rulesSecFairPlay'));
    setTxt('rulesFairPlayBody', t('rulesFairPlayBody'));
    setTxt('rulesOutro', t('rulesOutro'));
    setTxt('bRulesOk', t('rulesOkBtn'));
    updateRulesScrollUI();

    setTxt('benchHintTitle', t('benchHintTitle'));
    setTxt('benchHintTag', t('benchHintTag'));
    setTxt('benchHintDesc', t('benchHintDesc'));
    setTxt('bBenchHintGoSettings', t('benchHintGoBtn'));
    setTxt('bBenchHintNext', t('benchHintNextBtn'));
  }
  ui.updateAllStaticTexts = updateAllStaticTexts;

  function previewLanguage(lang: SupportedLanguage): void {
    if (!settings.languageChosen) {
      setSetting('language', lang);
      applyDocumentLanguage(lang);
    } else {
      setLanguage(lang);
    }
    updateAllStaticTexts();
    renderLanguageCards();

    if (settings.languageChosen) {
      if (ui.currentScreen === 'hangar') renderHangar();
      else if (ui.currentScreen === 'history') renderHistory();
      else if (ui.currentScreen === 'settings') renderSettings();
      else if (ui.currentScreen === 'matchSelect') renderMatchSelect();
      else if (ui.currentScreen === 'main') show('main');
    }
  }

  ui.getInspectedTankId = () => inspectedTankId;

  function show(which: string | null): void {
    if (which === 'tutorialOfferOnboarding') {
      openTutorialOffer('main', true);
      return;
    }

    const prevScreen = ui.currentScreen;
    ui.currentScreen = which;
    if (which !== 'languageSelect') {
      manualLangSwitch = false;
    }
    if ((prevScreen === 'hangar') !== (which === 'hangar')) {
      h.onHangarToggle(which === 'hangar');
    }
    if (!which) {
      menu.classList.add('hidden');
      menu.classList.remove('hangar-mode', 'main-showcase');
      document.body.dataset.screen = '';
      return;
    }
    menu.classList.remove('hidden');
    menu.classList.toggle('hangar-mode', which === 'hangar');
    menu.classList.toggle('main-showcase', which === 'main');
    for (const k in panels) panels[k].classList.toggle('hidden', k !== which);
    document.body.dataset.screen = which;

    if (
      which === 'languageSelect' ||
      which === 'rulesAccept' ||
      which === 'controlSelect' ||
      which === 'benchmarkHint' ||
      which === 'tutorialOffer'
    ) {
      updateAllStaticTexts();
    }

    if (which === 'languageSelect') {
      renderLanguageCards();
    } else if (which === 'rulesAccept') {
      if (prevScreen !== 'rulesAccept') {
        rulesScrolledToBottom = false;
        if (rulesScrollBox) rulesScrollBox.scrollTop = 0;
      }
      updateRulesScrollUI();
      requestAnimationFrame(() => updateRulesScrollUI());
    } else if (which === 'controlSelect') {
      const preferTouch = detectTouchDeviceHint();
      $('ctrlRecPc').classList.toggle('hidden', preferTouch);
      $('ctrlRecTouch').classList.toggle('hidden', !preferTouch);
      $('bChoosePc').classList.toggle('recommended', !preferTouch);
      $('bChooseTouch').classList.toggle('recommended', preferTouch);
    } else if (which === 'main') {
      $('bPlay').textContent = h.started() ? t('btnContinueBattle') : t('btnPlay');
      $('bNew').style.display = h.started() ? 'block' : 'none';
      const activeMap = h.maps.find((m) => m.id === h.getMap());
      const activeMapName = activeMap ? getMapText(activeMap.id).name : '';
      const activeTank = getTankSpec(getSelectedTankId());
      const activeModeDef = getModeDef(h.getModeId());
      const activeModeText = getModeText(activeModeDef.id);

      $('mapName').textContent = t('mapline', {
        mode: activeModeText.name,
        map: activeMapName,
        tank: activeTank.name,
      });

      const orbitHint = $('menuOrbitHint');
      if (orbitHint) {
        orbitHint.textContent = settings.controlMode === 'touch' ? t('menuOrbitHintTouch') : t('menuOrbitHint');
      }
      syncTutorialMainButton();
      const infoEl = $('menuModeInfo');
      if (infoEl) {
        const extra =
          activeModeDef.id === 'training'
            ? t('extraTraining')
            : activeModeDef.id === 'juggernaut'
              ? t('extraJuggernaut')
              : activeModeDef.id === 'dead'
                ? t('extraDead')
                : activeModeDef.id === 'bombardment'
                  ? t('extraBombardment')
                  : activeModeDef.id === 'rounds5v5'
                    ? t('extraRounds')
                    : activeModeDef.id === 'netpvp'
                      ? t('extraNetPvp')
                      : activeModeDef.id === 'netcoop'
                        ? t('extraNetCoop')
                        : t('extraTdm');
        const ctrlTip = settings.controlMode === 'touch' ? t('tipTouch') : t('tipPc');
        infoEl.innerHTML = `${activeModeText.shortDesc}<br />${extra}<br />${ctrlTip}`;
      }
    } else if (which === 'hangar') {
      if (prevScreen !== 'hangar') {
        hangarCategory = 'tank';
        const tanksList = getVehiclesByCategory('tank');
        const curSelected = getSelectedTankId();
        const match = tanksList.find((v) => v.id === curSelected) ?? tanksList[0];
        inspectedTankId = match ? match.id : null;
        if (inspectedTankId && inspectedTankId !== curSelected) {
          h.onPreviewTank?.(inspectedTankId);
        }
      }
      renderHangar();
    } else if (which === 'history') {
      renderHistory();
    } else if (which === 'matchSelect') {
      renderMatchSelect();
    }
    syncOnlineButtonState();
  }
  function isGuestAccount(): boolean {
    return getAccountSnapshot().status === 'guest' || document.body.dataset.auth === 'guest';
  }
  function syncOnlineButtonState(): void {
    if (ui.currentScreen === 'matchSelect') {
      renderMatchSelect();
    }
  }
  ui.syncAuthUi = syncOnlineButtonState;
  ui.show = show;
  ui.refreshSilver = () => {
    $('hangarSilverVal').textContent = String(getSilver());
    syncOnlineButtonState();
  };

  function openSettings(from: string, tTab?: string): void {
    ui.from = from;
    if (tTab) tab = tTab;
    renderSettings();
    show('settings');
  }
  ui.openSettings = openSettings;

  const click = () => audio.ui('click');

  // Language buttons
  $('bLangRu').onclick = () => {
    click();
    previewLanguage('ru');
  };
  $('bLangSr').onclick = () => {
    click();
    previewLanguage('sr');
  };
  $('bLangEn').onclick = () => {
    click();
    previewLanguage('en');
  };
  $('bLangBack').onclick = () => {
    click();
    if (!settings.languageChosen) {
      sessionPinnedLang = getLanguage();
      setSetting('languageChosen', true);
      updateAllStaticTexts();
      advanceOnboarding();
    } else {
      manualLangSwitch = false;
      show(ui.from || 'main');
    }
  };

  // Main menu language button
  $('bLang').onclick = () => {
    click();
    sessionPinnedLang = null;
    ui.from = 'main';
    manualLangSwitch = true;
    renderLanguageCards();
    show('languageSelect');
  };

  function openTutorialOffer(from: string, onboarding = false): void {
    offerFrom = from;
    offerOnboarding = onboarding;
    syncTutorialOfferUI();
    show('tutorialOffer');
  }
  ui.openTutorialOffer = openTutorialOffer;

  ui.showTutorialComplete = (opts) => {
    const msgEl = $('tutCompleteMsg');
    if (msgEl) {
      msgEl.textContent = t('tutCompleteMsg');
    }
    const rewardBox = $('tutCompleteRewardBox');
    if (rewardBox) {
      if (opts.rewardGranted && opts.rewardSilver > 0) {
        rewardBox.className = 'tut-complete-reward';
        rewardBox.textContent = t('tutCompleteReward', { silver: opts.rewardSilver });
      } else {
        rewardBox.className = 'tut-complete-reward dim';
        rewardBox.textContent = t('tutCompleteNoRepeatReward');
      }
    }
    syncTutorialMainButton();
    show('tutorialComplete');
  };

  $('bRulesOk').onclick = () => {
    if (!rulesScrolledToBottom) return;
    click();
    sessionPinnedLang = null;
    setSetting('rulesAccepted', true);
    advanceOnboarding();
  };

  $('bChoosePc').onclick = () => {
    click();
    applyControlChoice('pc');
    advanceOnboarding();
  };
  $('bChooseTouch').onclick = () => {
    click();
    applyControlChoice('touch');
    advanceOnboarding();
  };

  $('bBenchHintGoSettings').onclick = () => {
    click();
    setSetting('benchmarkHintSeen', true);
    openSettings('tutorialOfferOnboarding', 'graphics');
  };
  $('bBenchHintNext').onclick = () => {
    click();
    setSetting('benchmarkHintSeen', true);
    show('tutorialOfferOnboarding');
  };

  const bTutMain = document.getElementById('bTutorialMain');
  if (bTutMain) {
    bTutMain.onclick = () => {
      click();
      openTutorialOffer('main', false);
    };
  }
  const bTutPause = document.getElementById('bTutorialPause');
  if (bTutPause) {
    bTutPause.onclick = () => {
      click();
      openTutorialOffer('pause', false);
    };
  }
  $('bTutOfferStart').onclick = () => {
    click();
    setTutorialSettings({ depth: 'standard', skipped: false });
    syncTutorialMainButton();
    h.startTutorial('standard');
  };
  $('bTutOfferSkipOrBack').onclick = () => {
    click();
    if (offerOnboarding) {
      setTutorialSettings({ skipped: true });
      syncTutorialMainButton();
      show('main');
    } else {
      show(offerFrom || 'main');
    }
  };
  $('bTutCompleteReplay').onclick = () => {
    click();
    openTutorialOffer('main', false);
  };
  $('bTutCompleteMenu').onclick = () => {
    click();
    show('main');
  };

  function openMatchSelect(): void {
    if (!netSearchState.searching) {
      matchSelectState = createInitialMatchSelectState(h.getModeId(), h.getMap(), h.maps);
    }
    show('matchSelect');
  }

  window.addEventListener('ironsky:net-search-state', (ev: Event) => {
    const detail = (ev as CustomEvent<{ searching?: boolean; canCancel?: boolean }>).detail || {};
    netSearchState = {
      searching: Boolean(detail.searching),
      canCancel: detail.canCancel !== false,
    };
    if (ui.currentScreen === 'matchSelect') {
      renderMatchSelect();
    }
  });

  $('bPlay').onclick = () => {
    click();
    if (h.started()) {
      h.play(false);
    } else {
      openMatchSelect();
    }
  };
  $('bNew').onclick = () => {
    click();
    openMatchSelect();
  };
  $('bMatchClose').onclick = () => {
    click();
    show('main');
  };
  $('bMatchSignIn').onclick = () => {
    click();
    void logoutAccount();
  };
  $('bMatchFriends').onclick = () => {
    if (isGuestAccount()) return;
    click();
    const chosenFormat = matchSelectState.format ?? 'pvp';
    const chosenMap = matchSelectState.mapId ?? 'hills';
    window.dispatchEvent(
      new CustomEvent('ironsky:open-multiplayer', {
        detail: {
          mode: chosenFormat,
          mapId: chosenMap,
          tab: 'friends',
          autoSearch: false,
          socialOnly: true,
        },
      }),
    );
  };
  $('bMatchLaunch').onclick = () => {
    if (netSearchState.searching) {
      if (!netSearchState.canCancel) return;
      click();
      window.dispatchEvent(new CustomEvent('ironsky:cancel-matchmaking'));
      return;
    }
    const guest = isGuestAccount();
    if (!isMatchSelectionComplete(matchSelectState, h.maps, guest)) return;
    click();
    const chosenMode = matchSelectState.modeId!;
    const chosenMap = matchSelectState.mapId!;
    if (matchSelectState.opponentType === 'bots') {
      // Apply map first, then mode, so Bombardment <-> standard mode/map switching never gets locked by previous map
      h.setMap(chosenMap);
      h.setModeId(chosenMode);
      h.play(true);
      return;
    }
    const chosenFormat = matchSelectState.format!;
    h.setMap(chosenMap);
    h.setModeId(chosenMode);
    window.dispatchEvent(
      new CustomEvent('ironsky:open-multiplayer', {
        detail: {
          mode: chosenFormat,
          mapId: chosenMap,
          autoSearch: true,
        },
      }),
    );
  };
  function switchHangarCategory(nextCategory: VehicleCategory): void {
    if (hangarCategory === nextCategory) return;
    click();
    hangarCategory = nextCategory;
    const categoryVehicles = getVehiclesByCategory(hangarCategory);
    const selectedId = getSelectedTankId();
    const preferred = categoryVehicles.find((v) => v.id === selectedId) ?? categoryVehicles[0];
    inspectedTankId = preferred ? preferred.id : null;
    if (inspectedTankId) {
      h.onPreviewTank?.(inspectedTankId);
    }
    renderHangar();
  }

  const bHangarTabTanks = document.getElementById('bHangarTabTanks');
  if (bHangarTabTanks) {
    bHangarTabTanks.onclick = () => switchHangarCategory('tank');
  }
  const bHangarTabArtillery = document.getElementById('bHangarTabArtillery');
  if (bHangarTabArtillery) {
    bHangarTabArtillery.onclick = () => switchHangarCategory('artillery');
  }

  $('bHangar').onclick = () => {
    audio.init();
    audio.music('menu');
    click();
    hangarCategory = 'tank';
    const tanksList = getVehiclesByCategory('tank');
    const selectedId = getSelectedTankId();
    const match = tanksList.find((v) => v.id === selectedId) ?? tanksList[0];
    inspectedTankId = match ? match.id : null;
    show('hangar');
  };
  $('bHangarBack').onclick = () => {
    click();
    show('main');
  };
  $('bSet').onclick = () => {
    click();
    openSettings('main');
  };
  $('bHistory').onclick = () => {
    click();
    show('history');
  };
  $('bHistoryBack').onclick = () => {
    click();
    show('main');
  };
  $('bHistoryClear').onclick = () => {
    click();
    void clearMatchHistoryInCloud()
      .then(() => {
        renderHistory();
      })
      .catch(() => undefined);
    renderHistory();
  };
  $('bCtl').onclick = () => {
    click();
    openSettings('main', 'controls');
  };
  $('bCredits').onclick = () => {
    click();
    show('credits');
  };
  $('bCreditsBack').onclick = () => {
    click();
    show('main');
  };
  $('bResume').onclick = () => {
    click();
    h.resume();
  };
  $('bPauseSet').onclick = () => {
    click();
    openSettings('pause');
  };
  $('bToMenu').onclick = () => {
    click();
    h.toMenu();
  };
  $('bMeMenu').onclick = () => {
    click();
    h.toMenu();
  };
  $('bMeHangar').onclick = () => {
    click();
    h.toMenu();
    inspectedTankId = getSelectedTankId();
    show('hangar');
  };
  $('bMeAgain').onclick = () => {
    click();
    h.play(true);
  };
  $('bBack').onclick = () => {
    click();
    show(ui.from);
  };
  $('bReset').onclick = () => {
    click();
    resetSettings();
    renderSettings();
  };

  ui.showMatchEnd = (s: MatchEndSummary) => {
    $('meTitle').textContent = s.won ? t('meVictory') : t('meDefeat');
    $('meTitle').style.color = s.won ? '#8fe36a' : '#ff6a4a';
    $('meSub').textContent = s.subLabel ?? `${s.modeName.toUpperCase()} · ${s.teamAScore} : ${s.teamBScore}`;
    const scoreRowTitle = s.scoreText
      ? s.scoreLabel
      : s.targetGoal > 0
        ? t('meScoreTeamsGoal', { label: s.scoreLabel, goal: s.targetGoal })
        : s.scoreLabel;
    const scoreRowValue = s.scoreText ?? `${t('hudWe')} ${s.teamAScore} : ${s.teamBScore} ${t('hudEnemiesText')}`;
    const silverWord = t('meSilverUnit', { n: '' }).trim();
    $('meSummary').innerHTML = `
      <div class="me-row"><span>${scoreRowTitle}</span><b>${scoreRowValue}</b></div>
      <div class="me-row"><span>${t('meRowKills')}</span><b>${s.playerKills}</b></div>
      <div class="me-row"><span>${t('meRowDeaths')}</span><b>${s.playerDeaths}</b></div>
      <div class="me-row silver"><span>${t('meRowVictorySilver')}</span><b>${s.victorySilver > 0 ? '+' + s.victorySilver + ' ' + silverWord : '0 ' + silverWord}</b></div>
      <div class="me-row silver"><span>${t('meRowTotalSilver')}</span><b>+${s.matchSilverEarned} ${silverWord}</b></div>
      <div class="me-row silver"><span>${t('meRowBalance')}</span><b>${s.totalSilver} ${silverWord}</b></div>
    `;
    const bMeAgain = $('bMeAgain');
    if (bMeAgain) bMeAgain.style.display = document.body.dataset.net === '1' ? 'none' : '';
    show('matchEnd');
  };

  ui.showBenchmarkResults = (summary, onChooseProfile, onBack) => {
    const metricsEl = $('benchResultMetrics');
    metricsEl.innerHTML = `
      <div class="bench-metric"><span>${t('benchMetricAvg')}</span><b>${summary.avgFps} FPS</b></div>
      <div class="bench-metric"><span>${t('benchMetricLow')}</span><b>${summary.onePercentLowFps} FPS</b></div>
      <div class="bench-metric"><span>${t('benchMetricMinMax')}</span><b>${summary.minFps} / ${summary.maxFps}</b></div>
      <div class="bench-metric"><span>${t('benchMetricFrameMs')}</span><b>${summary.avgFrameTimeMs.toFixed(1)} ms</b></div>
    `;

    const recEl = $('benchRecommendTxt');
    recEl.textContent =
      summary.recommendedProfile === 'max_gfx'
        ? t('benchRecMaxGfx')
        : summary.recommendedProfile === 'fps_60'
          ? t('benchRec60Fps')
          : t('benchRecMaxFps');

    const mapBtns: Array<[BenchmarkProfileId, string, string]> = [
      ['max_fps', 'bBenchMaxFps', 'benchRecMaxFps'],
      ['max_gfx', 'bBenchMaxGfx', 'benchRecMaxGfx'],
      ['fps_60', 'bBench60Fps', 'benchRec60Fps'],
    ];

    for (const [profileId, btnId, badgeId] of mapBtns) {
      const btn = $(btnId);
      const badge = $(badgeId);
      const isRec = summary.recommendedProfile === profileId;
      btn.classList.toggle('recommended', isRec);
      badge.classList.toggle('hidden', !isRec);
      btn.onclick = () => {
        click();
        onChooseProfile(profileId);
      };
    }

    $('bBenchBack').onclick = () => {
      click();
      onBack();
    };

    show('benchmarkResult');
  };

  function renderHistory(): void {
    const entries = getMatchHistory();
    const summary = summarizeMatchHistory(entries);
    const summaryEl = $('historySummary');
    const listEl = $('historyList');
    const emptyEl = $('historyEmpty');
    const clearBtn = $('bHistoryClear') as HTMLButtonElement;

    summaryEl.innerHTML = `
      <span>${t('histMatches', { total: summary.total, max: MAX_MATCH_HISTORY })}</span>
      <span>${t('histWins', { wins: summary.wins, pct: summary.winRatePct })}</span>
      <span>${t('histTotalSilver', { silver: summary.totalSilver })}</span>
    `;
    if (getAccountSnapshot().status === 'guest') {
      emptyEl.textContent = t('histEmptyGuest');
    } else {
      emptyEl.textContent = t('histEmpty');
    }

    clearBtn.disabled = entries.length === 0;
    listEl.innerHTML = '';

    if (entries.length === 0) {
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'hist-item ' + (entry.won ? 'won' : 'lost');
      row.dataset.testid = 'history-item';

      const top = document.createElement('div');
      top.className = 'hist-top';

      const main = document.createElement('div');
      main.className = 'hist-main';

      const res = document.createElement('span');
      res.className = 'hist-res';
      res.textContent = entry.won ? t('histWin') : t('histLoss');

      const dot = document.createElement('span');
      dot.className = 'hist-dot';
      dot.textContent = '·';

      const tank = document.createElement('span');
      tank.className = 'hist-tank';
      tank.textContent = entry.tankName;

      main.append(res, dot, tank);

      const silver = document.createElement('span');
      silver.className = 'hist-silver' + (entry.silverEarned === 0 ? ' zero' : '');
      silver.textContent = entry.silverEarned > 0 ? t('histSilverEarned', { silver: entry.silverEarned }) : t('histSilverZero');

      top.append(main, silver);

      const meta = document.createElement('div');
      meta.className = 'hist-meta';

      const mode = document.createElement('span');
      mode.className = 'hist-mode';
      const timeLabel = formatMatchTimestamp(entry.timestamp);
      const modeNameLocalized = entry.modeId ? getModeText(entry.modeId).name : entry.modeName;
      const mapNameLocalized = entry.mapId ? getMapText(entry.mapId).name : (entry.mapName || '');
      const parts = [modeNameLocalized, mapNameLocalized, timeLabel].filter(Boolean);
      mode.textContent = parts.join(' · ');

      const score = document.createElement('span');
      score.className = 'hist-score';
      score.textContent = t('histScoreRow', { score: entry.scoreText });

      meta.append(mode, score);
      row.append(top, meta);
      listEl.appendChild(row);
    }
  }

  type AbilityIconId =
    | 'trophy_aps'
    | 'suspension'
    | 'unmanned_turret'
    | 'casemate_armor'
    | 'camo_netting'
    | 'galix_overdrive'
    | 'dm63_apfsds'
    | 'thermal_sight'
    | 'kstam_missile'
    | 'ap_barrage'
    | 'afghanit_shield'
    | 'trophy_reflect'
    | 'amp_homing'
    | 'ambush_ap'
    | 'artillery_sight'
    | 'ambush_stealth'
    | 'shoot_and_scoot'
    | 'coalition_barrage'
    | 'archer_mrsi'
    | 'paladin_excalibur'
    | 'katyusha_overdrive'
    | 'katyusha_recon';

  const ABILITY_SVGS: Record<AbilityIconId, string> = {
    trophy_aps:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17a8 8 0 0 1 16 0"/><path d="M7.5 17a4.5 4.5 0 0 1 9 0"/><circle cx="12" cy="17" r="1.5" fill="currentColor"/><path d="M18.5 5.5 14 10"/><path d="m14 6.5 3.5 3.5"/></svg>',
    suspension:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 18 18-5"/><path d="M6 12.5 17.5 9l1.5 2.5-11.5 3.5z"/><circle cx="7.5" cy="15.5" r="1.3"/><circle cx="12.5" cy="14" r="1.3"/><circle cx="17.5" cy="12.5" r="1.3"/></svg>',
    unmanned_turret:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17h16l-1.5 3h-13z"/><path d="M7 17v-3.5l3-2.5h4l3 2.5V17"/><path d="M12 4v5"/><path d="m9.5 6.5 2.5 2.5 2.5-2.5"/></svg>',
    casemate_armor:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 16h16l2 3H3z"/><path d="M4 16 9 9h7l2 7"/><path d="M13 11.5h9"/><path d="m4.5 6 4 2M4.5 10l3.2 1.6"/></svg>',
    camo_netting:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7c4 2 8-2 12 0s4 1 4 1v8c-4-2-8 2-12 0s-4-1-4-1z"/><path d="M4 12c4 1.5 8-1.5 12 0s4 .5 4 .5"/><path d="M9 7v9M15 7v9"/></svg>',
    galix_overdrive:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 14a3.5 3.5 0 0 1 2.2-6.2A4.5 4.5 0 0 1 15.8 7 3.5 3.5 0 0 1 19 14H5z"/><path d="m7 19 3-2.5L7 14"/><path d="m13 19 3-2.5L13 14"/></svg>',
    dm63_apfsds:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h15"/><path d="m15 9 6 3-6 3"/><path d="m4 9 3 3-3 3"/><path d="M13 5v14" stroke-dasharray="2 2"/></svg>',
    thermal_sight:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
    kstam_missile:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17C5 8 11 4 15 4c3 0 5 3 5 9"/><path d="m17 11 3 3 3-3"/><rect x="13" y="17" width="8" height="3.5" rx="0.8"/></svg>',
    ap_barrage:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10l3 2-3 2H4z"/><path d="M4 14h12l3 2-3 2H4z"/><path d="M19 5l2-1M20 12h2M19 19l2 1"/></svg>',
    afghanit_shield:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2"/></svg>',
    trophy_reflect:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v5c0 4.8 3 8.5 7 10 4-1.5 7-5.2 7-10V6z"/><path d="M8 13c1.5-2.5 4.5-2.5 7-1"/><path d="m13 9 2.5 2.8-3.2.8"/></svg>',
    amp_homing:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 2.2 4.5 4.8.7-3.5 3.4.8 4.8L12 14.2 7.7 16.4l.8-4.8L5 8.2l4.8-.7z"/><circle cx="12" cy="19.5" r="1.5" fill="currentColor"/></svg>',
    ambush_ap:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12h13"/><path d="m13 8 8 4-8 4v-2.5L9 12l4-1.5z"/><path d="M5 6l2.5 3M5 18l2.5-3"/></svg>',
    artillery_sight:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" stroke-dasharray="2 2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>',
    ambush_stealth:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.5"/><path d="M4 4l16 16"/></svg>',
    shoot_and_scoot:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 16h11l4-3-4-3H7"/><path d="M5 7h7M3 11h5"/><path d="m15 6 4 4-4 4"/></svg>',
    coalition_barrage:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18C6 10 11 5 18 4"/><path d="M7 20C9 13 13 8 20 7"/><path d="M10 21C12 16 15 12 21 11"/><circle cx="18" cy="4" r="1.3" fill="currentColor"/></svg>',
    archer_mrsi:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18C6 5 15 5 19 17"/><path d="M3 18C8 10 14 10 19 17"/><circle cx="19" cy="18" r="2.2"/><path d="M16 18h6"/></svg>',
    paladin_excalibur:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7"/><path d="m12 2 1.8 4.2L18 8l-4.2 1.8L12 14l-1.8-4.2L6 8l4.2-1.8z"/><circle cx="12" cy="19" r="1.5" fill="currentColor"/></svg>',
    katyusha_overdrive:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3L4 14h7l-1 7 9-11h-7z"/><path d="M3 9h3M2 14h2"/></svg>',
    katyusha_recon:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><path d="M12 12l5.5-5.5M12 2v2M12 20v2M2 12h2M20 12h2"/></svg>',
  };

  interface HangarAbilityCard {
    icon: AbilityIconId;
    title: string;
    badge: string;
    desc: string;
    accent: 'amber' | 'cyan' | 'emerald';
  }

  function renderHangarAbilityGroup(label: string, cards: HangarAbilityCard[]): string {
    return `
      <div class="hangar-ab-group">
        <div class="hangar-ab-group-lbl">${label}</div>
        ${cards
          .map(
            (card) => `
          <div class="hangar-ab-card accent-${card.accent}">
            <div class="hangar-ab-icon">${ABILITY_SVGS[card.icon]}</div>
            <div class="hangar-ab-body">
              <div class="hangar-ab-top">
                <span class="hangar-ab-name">${card.title}</span>
                <span class="hangar-ab-badge">${card.badge}</span>
              </div>
              <div class="hangar-ab-desc">${card.desc}</div>
            </div>
          </div>`,
          )
          .join('')}
      </div>
    `;
  }

  function renderHangarAbilities(spec: TankSpec): void {
    const container = $('hangarAbilities');
    const passiveCards: HangarAbilityCard[] = [];
    const activeCards: HangarAbilityCard[] = [];
    const abKey = keyName(settings.keys.ability).toUpperCase();

    if (spec.aps) {
      passiveCards.push({
        icon: 'trophy_aps',
        title: t('hangarAbTrophyApsTitle'),
        badge: t('hangarAbBadgePassive'),
        desc: t('hangarAbTrophyApsDesc'),
        accent: 'cyan',
      });
    }
    if (spec.adaptiveSuspension) {
      passiveCards.push({
        icon: 'suspension',
        title: t('hangarAbSuspensionTitle'),
        badge: t('hangarAbBadgePassive'),
        desc: t('hangarAbSuspensionDesc'),
        accent: 'emerald',
      });
    }
    if (spec.turretDamageMult !== undefined && spec.turretDamageMult < 1) {
      passiveCards.push({
        icon: 'unmanned_turret',
        title: t('hangarAbUnmannedTurretTitle'),
        badge: t('hangarAbBadgePassive'),
        desc: t('hangarAbUnmannedTurretDesc', { pct: Math.round((1 - spec.turretDamageMult) * 100) }),
        accent: 'cyan',
      });
    }
    if (spec.turretless) {
      passiveCards.push({
        icon: 'casemate_armor',
        title: t('hangarAbCasemateTitle'),
        badge: t('hangarAbBadgePassive'),
        desc: t('hangarAbCasemateDesc', {
          deg: Math.round(((spec.casemateTraverseRad ?? 0.21) * 180) / Math.PI),
          pct: Math.round(((spec.sideRearDamageMult ?? 1) - 1) * 100),
        }),
        accent: 'amber',
      });
    }
    if (spec.camoNetting) {
      passiveCards.push({
        icon: 'camo_netting',
        title: t('hangarAbCamoNetTitle'),
        badge: t('hangarAbBadgePassive'),
        desc: t('hangarAbCamoNetDesc'),
        accent: 'emerald',
      });
    }
    if (spec.artillerySight) {
      passiveCards.push({
        icon: 'artillery_sight',
        title: t('hangarAbArtySightTitle'),
        badge: t('hangarAbBadgePassive'),
        desc: t('hangarAbArtySightDesc', {
          spread: (spec.artillerySpread ?? 8).toFixed(1).replace(/\.0$/, ''),
        }),
        accent: 'amber',
      });
    }
    if (spec.ambushStealth || (spec.visionRangeMult && spec.visionRangeMult > 1)) {
      passiveCards.push({
        icon: 'ambush_stealth',
        title: t('hangarAbAmbushStealthTitle'),
        badge: t('hangarAbBadgePassive'),
        desc: t('hangarAbAmbushStealthDesc', {
          pct: Math.round(((spec.visionRangeMult ?? 1.25) - 1) * 100),
          hePct: Math.round(((spec.openTopHeMult ?? 1.45) - 1) * 100),
        }),
        accent: 'emerald',
      });
    }
    if (spec.shootAndScoot) {
      passiveCards.push({
        icon: 'shoot_and_scoot',
        title: t('hangarAbShootScootTitle'),
        badge: t('hangarAbBadgePassive'),
        desc: t('hangarAbShootScootDesc', {
          sec: spec.shootAndScoot.duration,
          pct: Math.round((spec.shootAndScoot.speedMult - 1) * 100),
        }),
        accent: 'emerald',
      });
    }

    const pushActive = (ab: NonNullable<TankSpec['ability']>, isSecondary = false): void => {
      const keyStr = ab.key ?? (isSecondary ? 'G' : abKey);
      switch (ab.type) {
        case 'galix_overdrive':
          activeCards.push({
            icon: 'galix_overdrive',
            title: t('hangarAbGalixTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbGalixDesc'),
            accent: 'cyan',
          });
          break;
        case 'dm63_apfsds':
          activeCards.push({
            icon: 'dm63_apfsds',
            title: t('hangarAbDm63Title'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbDm63Desc'),
            accent: 'amber',
          });
          break;
        case 'thermal_sight':
          activeCards.push({
            icon: 'thermal_sight',
            title: t('hangarAbThermalTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbThermalDesc'),
            accent: 'emerald',
          });
          break;
        case 'kstam_missile':
          activeCards.push({
            icon: 'kstam_missile',
            title: t('hangarAbKstamTitle'),
            badge: t('hangarAbBadgeKstam', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbKstamDesc'),
            accent: 'amber',
          });
          break;
        case 'ap_barrage':
          activeCards.push({
            icon: 'ap_barrage',
            title: t('hangarAbBarrageTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbBarrageDesc'),
            accent: 'amber',
          });
          break;
        case 'afghanit_shield':
          activeCards.push({
            icon: 'afghanit_shield',
            title: t('hangarAbAfghanitTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbAfghanitDesc'),
            accent: 'cyan',
          });
          break;
        case 'trophy_reflect':
          activeCards.push({
            icon: 'trophy_reflect',
            title: t('hangarAbTrophyReflectTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbTrophyReflectDesc'),
            accent: 'amber',
          });
          break;
        case 'amp_homing':
          activeCards.push({
            icon: 'amp_homing',
            title: t('hangarAbAmpTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbAmpDesc'),
            accent: 'amber',
          });
          break;
        case 'ambush_ap':
          activeCards.push({
            icon: 'ambush_ap',
            title: t('hangarAbAmbushApTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbAmbushApDesc'),
            accent: 'amber',
          });
          break;
        case 'coalition_barrage':
          activeCards.push({
            icon: 'coalition_barrage',
            title: t('hangarAbCoalitionBarrageTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbCoalitionBarrageDesc'),
            accent: 'amber',
          });
          break;
        case 'archer_mrsi':
          activeCards.push({
            icon: 'archer_mrsi',
            title: t('hangarAbArcherMrsiTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbArcherMrsiDesc'),
            accent: 'cyan',
          });
          break;
        case 'paladin_excalibur':
          activeCards.push({
            icon: 'paladin_excalibur',
            title: t('hangarAbPaladinExcaliburTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbPaladinExcaliburDesc'),
            accent: 'amber',
          });
          break;
        case 'katyusha_overdrive':
          activeCards.push({
            icon: 'katyusha_overdrive',
            title: t('hangarAbKatyushaOverdriveTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbKatyushaOverdriveDesc'),
            accent: 'cyan',
          });
          break;
        case 'katyusha_recon':
          activeCards.push({
            icon: 'katyusha_recon',
            title: t('hangarAbKatyushaReconTitle'),
            badge: t('hangarAbBadgeKeyCd', { key: keyStr, cd: ab.cooldown }),
            desc: t('hangarAbKatyushaReconDesc'),
            accent: 'amber',
          });
          break;
      }
    };

    if (spec.ability) pushActive(spec.ability, false);
    if (spec.secondaryAbility) pushActive(spec.secondaryAbility, true);

    if (passiveCards.length === 0 && activeCards.length === 0) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    const sections: string[] = [];
    if (passiveCards.length > 0) {
      sections.push(renderHangarAbilityGroup(t('hangarAbilitiesPassive'), passiveCards));
    }
    if (activeCards.length > 0) {
      sections.push(renderHangarAbilityGroup(t('hangarAbilitiesActive'), activeCards));
    }

    container.innerHTML = `
      <div class="hangar-abilities-title">${t('hangarAbilitiesTitle')}</div>
      ${sections.join('')}
    `;
    container.classList.remove('hidden');
  }

  function syncHangarCategoryTabs(): void {
    const bTanks = document.getElementById('bHangarTabTanks');
    const bArty = document.getElementById('bHangarTabArtillery');
    const isTankTab = hangarCategory === 'tank';
    if (bTanks) {
      bTanks.classList.toggle('active', isTankTab);
      bTanks.setAttribute('aria-selected', isTankTab ? 'true' : 'false');
    }
    if (bArty) {
      bArty.classList.toggle('active', !isTankTab);
      bArty.setAttribute('aria-selected', !isTankTab ? 'true' : 'false');
    }
  }

  function renderHangar(): void {
    const listEl = $('hangarList');
    const infoEl = $('hangarInfo');
    const hintEl = $('hangarHint');
    const selectedId = getSelectedTankId();
    const balance = getSilver();
    $('hangarSilverVal').textContent = String(balance);
    syncHangarCategoryTabs();

    const categoryVehicles = getVehiclesByCategory(hangarCategory);
    if (!inspectedTankId || !categoryVehicles.some((v) => v.id === inspectedTankId)) {
      inspectedTankId = categoryVehicles[0]?.id ?? null;
      if (inspectedTankId) {
        h.onPreviewTank?.(inspectedTankId);
      }
    }

    listEl.innerHTML = '';
    for (const spec of categoryVehicles) {
      const owned = isTankOwned(spec.id);
      const badge =
        spec.id === selectedId
          ? t('badgeEquipped')
          : owned
            ? t('badgeInHangar')
            : t('badgePriceSilver', { n: spec.priceSilver });
      const tText = getTankText(spec.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'hangar-item' +
        (spec.id === inspectedTankId ? ' inspected' : '') +
        (spec.id === selectedId ? ' equipped' : '');
      btn.dataset.tankId = spec.id;
      btn.setAttribute('aria-label', spec.name);
      btn.innerHTML = `
        <div class="hi-top">
          <span class="hi-name">${spec.name}</span>
          <span class="hi-badge">${badge}</span>
        </div>
        <div class="hi-sub">${tText.role} · ${tText.country}</div>
      `;
      btn.onclick = () => {
        click();
        inspectedTankId = spec.id;
        h.onPreviewTank?.(spec.id);
        renderHangar();
      };
      listEl.appendChild(btn);
    }

    if (!inspectedTankId) {
      infoEl.classList.add('hidden');
      hintEl.classList.remove('hidden');
      return;
    }

    hintEl.classList.add('hidden');
    infoEl.classList.remove('hidden');
    const spec = getTankSpec(inspectedTankId);
    const tText = getTankText(spec.id);
    const owned = isTankOwned(spec.id);
    const isEquipped = spec.id === selectedId;

    $('hangarTankTitle').textContent = spec.name;
    $('hangarTankRole').textContent = `${tText.role} · ${tText.country}`;
    $('hangarTankDesc').textContent = tText.description;

    const allTanks = getAllTanks();
    const minGun = Math.min(...allTanks.map((item) => item.gunDamage));
    const maxGun = Math.max(...allTanks.map((item) => item.gunDamage));
    const maxHpAll = Math.max(...allTanks.map((item) => item.maxHp));
    const maxSpeedAll = Math.max(...allTanks.map((item) => item.maxSpeedKmh));
    const minReloadAll = Math.min(...allTanks.map((item) => item.reload));
    const maxReloadAll = Math.max(...allTanks.map((item) => item.reload));

    const clampBarPct = (v: number): number => Math.round(Math.max(12, Math.min(100, v)));
    const hpPct = clampBarPct((spec.maxHp / maxHpAll) * 100);
    const dmgPct = clampBarPct((spec.gunDamage / maxGun) * 100);
    const reloadPct = clampBarPct(
      maxReloadAll > minReloadAll ? 24 + ((maxReloadAll - spec.reload) / (maxReloadAll - minReloadAll)) * 76 : 100,
    );
    const speedPct = clampBarPct((spec.maxSpeedKmh / maxSpeedAll) * 100);

    const frontDmgVals = allTanks.map((item) => computeFrontDamage(item.gunDamage, item.penetrationMm, spec));
    const minFrontDmg = Math.min(...frontDmgVals);
    const maxFrontDmg = Math.max(...frontDmgVals);
    const frontDmgLabel =
      minFrontDmg === maxFrontDmg
        ? t('unitDamage', { dmg: minFrontDmg })
        : t('unitDamageRange', { min: minFrontDmg, max: maxFrontDmg });

    const srMult = spec.sideRearDamageMult ?? 1;
    const minSrDmg = Math.round(minGun * srMult);
    const maxSrDmg = Math.round(maxGun * srMult);
    const sideRearDmgLabel =
      minSrDmg === maxSrDmg
        ? t('unitDamage', { dmg: minSrDmg })
        : `${minSrDmg}–${maxSrDmg} ${t('unitDamageFull', { dmg: '' }).trim()}`;

    const frontArmorLabel =
      spec.armor.turretFront !== spec.armor.hullFront
        ? t('armorMantlet', { hull: spec.armor.hullFront, turret: spec.armor.turretFront })
        : t('armorSloped', { hull: spec.armor.hullFront });

    const priceText =
      spec.priceSilver === 0 ? t('hstatPriceBase') : t('hstatPriceSilver', { n: spec.priceSilver });

    $('hangarStats').innerHTML = `
      <div class="hstat-bars">
        <div class="hstat-bar-row">
          <div class="hstat-bar-head"><span>${t('hangarBarHp')}</span><b>${t('unitDamage', { dmg: spec.maxHp })}</b></div>
          <div class="hstat-bar-track"><div class="hstat-bar-fill hp" style="width:${hpPct}%"></div></div>
        </div>
        <div class="hstat-bar-row">
          <div class="hstat-bar-head"><span>${t('hangarBarDamage')}</span><b>${t('unitDamage', { dmg: spec.gunDamage })}</b></div>
          <div class="hstat-bar-track"><div class="hstat-bar-fill dmg" style="width:${dmgPct}%"></div></div>
        </div>
        <div class="hstat-bar-row">
          <div class="hstat-bar-head"><span>${t('hangarBarReload')}</span><b>${t('unitSec', { sec: spec.reload.toFixed(1) })}</b></div>
          <div class="hstat-bar-track"><div class="hstat-bar-fill reload" style="width:${reloadPct}%"></div></div>
        </div>
        <div class="hstat-bar-row">
          <div class="hstat-bar-head"><span>${t('hangarBarSpeed')}</span><b>${t('unitSpeedKmh', { spd: spec.maxSpeedKmh })}</b></div>
          <div class="hstat-bar-track"><div class="hstat-bar-fill speed" style="width:${speedPct}%"></div></div>
        </div>
      </div>
      <div class="hstat"><span>${t('hstatDamage')}</span><b>${t('unitDamage', { dmg: spec.gunDamage })}</b></div>
      ${
        (spec.splashDamage ?? 0) > 0 && (spec.splashRadius ?? 0) > 0
          ? `<div class="hstat"><span>${t('hstatHeSplash')}</span><b>${t('unitSplashVal', { dmg: spec.splashDamage!, rad: spec.splashRadius! })}</b></div>`
          : ''
      }
      <div class="hstat"><span>${t('hstatMaxSpeed')}</span><b>${t('unitSpeedKmh', { spd: spec.maxSpeedKmh })}</b></div>
      <div class="hstat"><span>${t('hstatReload')}</span><b>${t('unitSec', { sec: spec.reload.toFixed(1) })}</b></div>
      <div class="hstat"><span>${t('hstatMaxRange')}</span><b>${t('unitMeters', { m: spec.maxRange })}</b></div>
      <div class="hstat"><span>${t('hstatMaxHp')}</span><b>${t('unitDamage', { dmg: spec.maxHp })}</b></div>
      <div class="hstat"><span>${t('hstatGun')}</span><b>${tText.gunName}</b></div>
      ${
        spec.noMg
          ? ''
          : `<div class="hstat"><span>${t('hstatMg', { mag: spec.mg.magSize, total: spec.mg.totalAmmo })}</span><b>${tText.mgName} · ${t('unitDamage', { dmg: spec.mg.damage.toFixed(2) })}</b></div>`
      }
      <div class="hstat"><span>${t('hstatFrontArmor')}</span><b>${frontArmorLabel}</b></div>
      <div class="hstat"><span>${t('hstatFrontDmg')}</span><b>${frontDmgLabel}</b></div>
      <div class="hstat${srMult > 1 ? ' hstat-warn' : ''}"><span>${t('hstatSideRearDmg')}</span><b>${sideRearDmgLabel}</b></div>
      <div class="hstat hstat-warn"><span>${t('hstatWeakspot')}</span><b>${t('hstatWeakspotVal')}</b></div>
      <div class="hstat"><span>${t('hstatPowerRating')}</span><b>${t('unitPowerRating', { score: getTankPowerRating(spec) })}</b></div>
      <div class="hstat"><span>${t('hstatPrice')}</span><b>${priceText}</b></div>
    `;

    renderHangarAbilities(spec);

    const statusEl = $('hangarEquipStatus');
    const selectBtn = $('bHangarSelect') as HTMLButtonElement;
    if (!owned) {
      const canBuy = balance >= spec.priceSilver;
      statusEl.textContent = canBuy
        ? t('hangarCanBuyStatus', { price: spec.priceSilver })
        : t('hangarNeedMoreStatus', { diff: spec.priceSilver - balance });
      statusEl.className = 'hangar-equip-status';
      selectBtn.textContent = t('hangarBtnBuy', { price: spec.priceSilver });
      selectBtn.disabled = !canBuy;
      selectBtn.className = 'btn hangar-select-btn';
      selectBtn.onclick = () => {
        if (getAccountSnapshot().status === 'authenticated') {
          selectBtn.disabled = true;
          selectBtn.textContent = '...';
          void purchaseTankViaServer(spec.id)
            .then(() => {
              audio.ui('silver');
              h.onSelectTank(spec.id);
              renderHangar();
            })
            .catch((err) => {
              selectBtn.disabled = false;
              selectBtn.textContent = t('hangarBtnBuy', { price: spec.priceSilver });
              const rawMsg = err instanceof Error ? err.message : '';
              statusEl.textContent =
                rawMsg && !rawMsg.startsWith('{') ? rawMsg : t('fbErrPermDenied');
            });
          return;
        }
        const res = purchaseTank(spec.id);
        if (res.ok) {
          audio.ui('silver');
          renderHangar();
        } else {
          statusEl.textContent = t('hangarNotEnoughSilver');
        }
      };
      return;
    }

    selectBtn.disabled = false;
    statusEl.textContent = isEquipped ? t('hangarEquippedStatus') : t('hangarOwnedStatus');
    statusEl.className = 'hangar-equip-status' + (isEquipped ? ' active' : '');
    selectBtn.textContent = isEquipped ? t('badgeEquipped') : t('hangarBtnSelect');
    selectBtn.className = 'btn hangar-select-btn' + (isEquipped ? ' selected' : '');
    selectBtn.onclick = () => {
      click();
      setSelectedTankId(spec.id);
      void saveSelectedTankToCloud(spec.id).catch(() => undefined);
      h.onSelectTank(spec.id);
      renderHangar();
    };
  }

  function renderMatchSelect(): void {
    const typeCardsBox = $('msTypeCards');
    const formatLayer = $('msLayerFormat');
    const formatCardsBox = $('msFormatCards');
    const modeCardsBox = $('msModeCards');
    const mapCardsBox = $('msMapCards');
    const guestNoticeEl = $('msGuestNotice');
    const guestNoticeTextEl = $('msGuestNoticeText');
    const launchBtn = $('bMatchLaunch') as HTMLButtonElement;
    const friendsBtn = $('bMatchFriends') as HTMLButtonElement;
    const stepTypeLbl = $('msStepTypeLbl');
    const stepTypeVal = $('msStepTypeVal');
    const stepFormatLbl = $('msStepFormatLbl');
    const stepFormatVal = $('msStepFormatVal');
    const stepModeLbl = $('msStepModeLbl');
    const stepModeVal = $('msStepModeVal');
    const stepMapLbl = $('msStepMapLbl');
    const stepMapVal = $('msStepMapVal');
    const headerSummaryEl = $('msHeaderSummary');
    const tankReadoutEl = $('msTankReadout');
    const statusHintEl = $('msStatusHint');

    const isPlayers = matchSelectState.opponentType === 'players';
    const isGuest = isGuestAccount();
    const modesList = getSelectableModes();
    const mapsList = getSelectableMapsForMode(matchSelectState.modeId, h.maps);

    stepTypeLbl.textContent = t('msStepType');
    stepTypeVal.textContent = isPlayers ? t('msTypePlayersTitle') : t('msTypeBotsTitle');

    formatLayer.classList.toggle('hidden', !isPlayers);
    stepFormatLbl.textContent = t('msStepFormat');
    stepFormatVal.textContent =
      matchSelectState.format === 'coop'
        ? t('msFormatCoopTitle')
        : matchSelectState.format === 'pvp'
          ? t('msFormatPvpTitle')
          : t('msNotSelected');

    stepModeLbl.textContent = t('msStepMode', { n: isPlayers ? 3 : 2 });
    const activeModeText = matchSelectState.modeId ? getModeText(matchSelectState.modeId).name : t('msNotSelected');
    stepModeVal.textContent = activeModeText;

    stepMapLbl.textContent = t('msStepMap', { n: isPlayers ? 4 : 3 });
    const activeMapText = matchSelectState.mapId ? getMapText(matchSelectState.mapId).name : t('msNotSelected');
    stepMapVal.textContent = activeMapText;

    const summaryParts = [
      isPlayers ? t('msTypePlayersTitle') : t('msTypeBotsTitle'),
      ...(isPlayers ? [stepFormatVal.textContent] : []),
      activeModeText,
      activeMapText,
    ];
    headerSummaryEl.textContent = summaryParts.join(' · ');

    const activeTank = getTankSpec(getSelectedTankId());
    tankReadoutEl.textContent = t('msTankLabel', { tank: activeTank.name });

    const isSearching = netSearchState.searching;

    // Layer 1: Game Type
    typeCardsBox.innerHTML = '';
    const typeOptions: Array<{ id: 'bots' | 'players'; title: string; desc: string }> = [
      { id: 'bots', title: t('msTypeBotsTitle'), desc: t('msTypeBotsDesc') },
      { id: 'players', title: t('msTypePlayersTitle'), desc: t('msTypePlayersDesc') },
    ];
    for (const opt of typeOptions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = matchSelectState.opponentType === opt.id;
      btn.className = 'ms-opt-card' + (active ? ' sel' : '');
      btn.disabled = isSearching;
      btn.dataset.testid = `ms-type-${opt.id}`;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.innerHTML = `
        <div class="ms-opt-top">
          <span class="ms-opt-title">${opt.title}</span>
          <span class="ms-opt-indicator" aria-hidden="true">${active ? '✓' : ''}</span>
        </div>
        <div class="ms-opt-desc">${opt.desc}</div>
      `;
      btn.onclick = () => {
        if (isSearching || matchSelectState.opponentType === opt.id) return;
        click();
        matchSelectState = selectOpponentType(matchSelectState, opt.id, h.maps);
        renderMatchSelect();
      };
      typeCardsBox.appendChild(btn);
    }

    // Layer 2 (conditional): Online Format
    formatCardsBox.innerHTML = '';
    if (isPlayers) {
      const formatOptions: Array<{ id: 'pvp' | 'coop'; title: string; desc: string }> = [
        { id: 'pvp', title: t('msFormatPvpTitle'), desc: t('msFormatPvpDesc') },
        { id: 'coop', title: t('msFormatCoopTitle'), desc: t('msFormatCoopDesc') },
      ];
      for (const opt of formatOptions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const active = matchSelectState.format === opt.id;
        btn.className = 'ms-opt-card' + (active ? ' sel' : '');
        btn.disabled = isSearching;
        btn.dataset.testid = `ms-format-${opt.id}`;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.innerHTML = `
          <div class="ms-opt-top">
            <span class="ms-opt-title">${opt.title}</span>
            <span class="ms-opt-indicator" aria-hidden="true">${active ? '✓' : ''}</span>
          </div>
          <div class="ms-opt-desc">${opt.desc}</div>
        `;
        btn.onclick = () => {
          if (isSearching || matchSelectState.format === opt.id) return;
          click();
          matchSelectState = selectOnlineFormat(matchSelectState, opt.id, h.maps);
          renderMatchSelect();
        };
        formatCardsBox.appendChild(btn);
      }
      guestNoticeEl.classList.toggle('hidden', !isGuest);
      if (isGuest) {
        guestNoticeTextEl.textContent = t('netGuestDisabled');
      }
    } else {
      guestNoticeEl.classList.add('hidden');
    }

    // Layer 2/3: Mode
    modeCardsBox.innerHTML = '';
    for (const m of modesList) {
      const active = matchSelectState.modeId === m.id;
      const mText = getModeText(m.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ms-mode-card' + (active ? ' sel' : '');
      btn.disabled = isSearching;
      btn.dataset.testid = `ms-mode-${m.id}`;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      const londonTag = isBombardmentModeSelected(m.id)
        ? `<div class="ms-mode-constraint">${t('msLondonOnlyBadge')}</div>`
        : '';
      btn.innerHTML = `
        <div class="ms-mode-head">
          <span class="ms-mode-name">${mText.name}</span>
          <span class="ms-opt-indicator" aria-hidden="true">${active ? '✓' : ''}</span>
        </div>
        <div class="ms-mode-desc">${mText.shortDesc}</div>
        ${londonTag}
      `;
      btn.onclick = () => {
        if (isSearching || matchSelectState.modeId === m.id) return;
        click();
        matchSelectState = selectMatchMode(matchSelectState, m.id, h.maps);
        renderMatchSelect();
      };
      modeCardsBox.appendChild(btn);
    }

    // Layer 3/4: Map (horizontal scenic artwork cards)
    mapCardsBox.innerHTML = '';
    for (const m of mapsList) {
      const active = matchSelectState.mapId === m.id;
      const mText = getMapText(m.id);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `ms-map-card ${m.id}${active ? ' sel' : ''}`;
      card.disabled = isSearching;
      card.dataset.testid = `ms-map-${m.id}`;
      card.setAttribute('aria-pressed', active ? 'true' : 'false');

      const imgSrc = MAP_PREVIEW_IMAGES[m.id];
      if (imgSrc) {
        const img = document.createElement('img');
        img.className = 'ms-map-img';
        img.src = imgSrc;
        img.alt = mText.name;
        img.referrerPolicy = 'no-referrer';
        img.onerror = () => {
          img.style.display = 'none';
        };
        card.appendChild(img);
      }

      const scrim = document.createElement('div');
      scrim.className = 'ms-map-scrim';
      card.appendChild(scrim);

      const check = document.createElement('div');
      check.className = 'ms-map-check';
      check.setAttribute('aria-hidden', 'true');
      check.textContent = active ? '✓' : '';
      card.appendChild(check);

      const labelWrap = document.createElement('div');
      labelWrap.className = 'ms-map-label';
      const titleEl = document.createElement('div');
      titleEl.className = 'ms-map-title';
      titleEl.textContent = mText.name;
      labelWrap.appendChild(titleEl);
      card.appendChild(labelWrap);

      card.onclick = () => {
        if (isSearching || matchSelectState.mapId === m.id) return;
        click();
        matchSelectState = selectMatchMap(matchSelectState, m.id, h.maps);
        renderMatchSelect();
      };
      mapCardsBox.appendChild(card);
    }

    const ready = isMatchSelectionComplete(matchSelectState, h.maps, isGuest);
    launchBtn.classList.toggle('cancel', isSearching);
    launchBtn.textContent = isSearching ? t('msCancelBtn') : t('msLaunchBtn');
    launchBtn.disabled = isSearching ? !netSearchState.canCancel : !ready;
    friendsBtn.classList.toggle('hidden', !isPlayers || isGuest);

    if (isSearching) {
      statusHintEl.textContent = netSearchState.canCancel ? t('msSearchingHint') : t('netBtnWaitLeader');
    } else if (isPlayers && isGuest) {
      statusHintEl.textContent = t('msGuestLaunchHint');
    } else if (isPlayers && !matchSelectState.format) {
      statusHintEl.textContent = t('msSelectFormatHint');
    } else if (!matchSelectState.mapId) {
      statusHintEl.textContent = t('msSelectMapHint');
    } else {
      statusHintEl.textContent = '';
    }
  }

  function renderSettings(): void {
    const tabs = $('tabs');
    const body = $('tabBody');
    const activeMode = getModeDef(h.getModeId());
    const tabsMap = getLocalizedTabs();
    const bBack = $('bBack');
    if (bBack) {
      bBack.textContent = ui.from === 'tutorialOfferOnboarding' ? t('benchHintNextBtn') : t('btnBack');
    }

    tabs.innerHTML = '';
    for (const id in tabsMap) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = tabsMap[id].label;
      b.className = 'tab' + (id === tab ? ' on' : '');
      b.onclick = () => {
        tab = id;
        renderSettings();
      };
      tabs.appendChild(b);
    }
    body.innerHTML = '';
    const st = document.createElement('div');
    st.className = 'sub';
    st.textContent = storage.ok ? t('settingsStorageOk') : t('settingsStorageBlocked');
    st.style.color = storage.ok ? '#9aa58a' : '#ff9a7a';
    body.appendChild(st);

    if (tab === 'controls') {
      const modeRow = document.createElement('div');
      modeRow.className = 'ctrl-switch-row';

      const modeLabel = document.createElement('div');
      modeLabel.className = 'ctrl-switch-lbl';
      modeLabel.textContent = t('ctrlSwitchLabel');

      const seg = document.createElement('div');
      seg.className = 'ctrl-seg';
      seg.dataset.testid = 'control-mode-switcher';

      const mkOpt = (value: ControlMode, label: string, testId: string) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ctrl-seg-btn' + (settings.controlMode === value ? ' on' : '');
        b.textContent = label;
        b.dataset.testid = testId;
        b.onclick = () => {
          if (settings.controlMode === value) return;
          click();
          applyControlChoice(value);
          renderSettings();
        };
        return b;
      };

      seg.append(mkOpt('pc', t('ctrlSegPc'), 'switch-pc'), mkOpt('touch', t('ctrlSegTouch'), 'switch-touch'));
      modeRow.append(modeLabel, seg);
      body.appendChild(modeRow);
    }

    if (tab === 'graphics') {
      const benchBox = document.createElement('div');
      benchBox.className = 'bench-launch-box';

      const benchCopy = document.createElement('div');
      benchCopy.className = 'bench-launch-copy';

      const benchTitle = document.createElement('div');
      benchTitle.className = 'bench-launch-title';
      benchTitle.textContent = t('benchCardTitle');

      const benchDesc = document.createElement('div');
      benchDesc.className = 'bench-launch-desc';
      benchDesc.textContent = t('benchCardDesc');

      benchCopy.append(benchTitle, benchDesc);

      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.id = 'bStartBenchmark';
      startBtn.className = 'btn bench-start-btn';
      startBtn.dataset.testid = 'btn-start-benchmark';
      startBtn.textContent = t('benchStartBtn');
      startBtn.onclick = () => {
        click();
        h.startBenchmark();
      };

      benchBox.append(benchCopy, startBtn);
      body.appendChild(benchBox);
    }

    if (tab === 'game') {
      const tutBox = document.createElement('div');
      tutBox.className = 'bench-launch-box';

      const tutCopy = document.createElement('div');
      tutCopy.className = 'bench-launch-copy';

      const tutTitle = document.createElement('div');
      tutTitle.className = 'bench-launch-title';
      tutTitle.textContent = t('tutSettingsTitle');

      const tutDesc = document.createElement('div');
      tutDesc.className = 'bench-launch-desc';
      tutDesc.textContent = t('tutSettingsDesc');

      const tutStatus = document.createElement('div');
      const isDone = Boolean(settings.tutorial?.completed);
      tutStatus.className = 'tut-settings-status' + (isDone ? '' : ' pending');
      tutStatus.textContent = isDone
        ? t('tutSettingsStatusDone')
        : t('tutSettingsStatusPending');

      tutCopy.append(tutTitle, tutDesc, tutStatus);

      const tutBtn = document.createElement('button');
      tutBtn.type = 'button';
      tutBtn.id = 'bSettingsTutorial';
      tutBtn.className = 'btn bench-start-btn';
      tutBtn.dataset.testid = 'btn-settings-tutorial';
      tutBtn.textContent = t('tutSettingsLaunchBtn');
      tutBtn.onclick = () => {
        click();
        openTutorialOffer('settings', false);
      };

      tutBox.append(tutCopy, tutBtn);
      body.appendChild(tutBox);
    }

    const currentTabDef = tabsMap[tab] || tabsMap.sound;
    for (const it of currentTabDef.items) {
      if (it.controlOnly && it.controlOnly !== settings.controlMode) continue;
      if (it.t === 'keys') {
        renderKeys(body);
        continue;
      }
      if (it.t === 'section') {
        const sec = document.createElement('div');
        sec.className = 'gfx-sec-head';
        sec.textContent = it.l || '';
        body.appendChild(sec);
        continue;
      }
      const key = it.k!;
      const isLockedBotSkill = key === 'botSkill' && !activeMode.allowBotAccuracy;
      const row = document.createElement('div');
      row.className = 'row' + (isLockedBotSkill ? ' locked' : '');
      const lab = document.createElement('label');
      lab.textContent = it.l || '';
      row.appendChild(lab);
      if (it.t === 'range') {
        const inp = document.createElement('input');
        inp.type = 'range';
        inp.min = String(it.min);
        inp.max = String(it.max);
        inp.step = String(it.step);
        inp.dataset.settingKey = String(key);
        const curVal = isLockedBotSkill ? 1 : Number(settings[key]);
        inp.value = String(curVal);
        inp.disabled = isLockedBotSkill;
        const val = document.createElement('span');
        val.className = 'val';
        const fmt = (v: number) => (it.pct ? Math.round(v * 100) + '%' : (+v).toFixed(2).replace(/\.?0+$/, ''));
        val.textContent = isLockedBotSkill ? t('setBotSkillFixed') : fmt(curVal);
        inp.oninput = () => {
          if (isLockedBotSkill) return;
          const v = parseFloat(inp.value);
          val.textContent = fmt(v);
          setSetting(key, v as never);
        };
        inp.onchange = () => {
          if (!isLockedBotSkill) audio.ui('click');
        };
        row.append(inp, val);
      } else if (it.t === 'check') {
        const inp = document.createElement('input');
        inp.type = 'checkbox';
        inp.checked = !!settings[key];
        inp.onchange = () => {
          setSetting(key, inp.checked as never);
          audio.ui('click');
        };
        row.appendChild(inp);
      } else if (it.t === 'select') {
        const sel = document.createElement('select');
        for (const [v, name] of it.opts || []) {
          const o = document.createElement('option');
          o.value = String(v);
          o.textContent = name;
          if (String(settings[key]) === String(v)) o.selected = true;
          sel.appendChild(o);
        }
        sel.onchange = () => {
          const nextVal = it.num ? parseFloat(sel.value) : sel.value;
          setSetting(key, nextVal as never);
          if (key === 'voiceInputMode') {
            const nextChan = resolveVoiceChannelOnInputModeChange(
              nextVal as VoiceInputMode,
              settings.voiceChannel,
            );
            setSetting('voiceChannel', nextChan);
            renderSettings();
          }
          audio.ui('click');
        };
        row.appendChild(sel);
      }
      body.appendChild(row);
      if (isLockedBotSkill) {
        const note = document.createElement('div');
        note.className = 'row-note';
        note.dataset.testid = 'bot-skill-locked-note';
        note.textContent = t('setBotSkillLockedNote');
        body.appendChild(note);
      }
    }

    if (tab === 'controls' && settings.controlMode === 'touch') {
      const guide = document.createElement('div');
      guide.className = 'ctrl-touch-guide';
      guide.dataset.testid = 'touch-guide';
      guide.innerHTML = t('setTouchGuide');
      body.appendChild(guide);
    }
  }

  function renderKeys(body: HTMLElement): void {
    const head = document.createElement('div');
    head.className = 'sub';
    head.textContent = t('keysHead');
    body.appendChild(head);
    const keyLabels = getKeyLabels(getLanguage());
    for (const action of Object.keys(keyLabels) as KeyAction[]) {
      const row = document.createElement('div');
      row.className = 'row';
      const lab = document.createElement('label');
      lab.textContent = keyLabels[action];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key';
      btn.textContent = keyName(settings.keys[action], getLanguage());
      btn.onclick = () => {
        if (ui.rebinding) return;
        ui.rebinding = true;
        btn.textContent = t('keysWait');
        btn.classList.add('wait');
        const cap = (e: KeyboardEvent) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          window.removeEventListener('keydown', cap, true);
          ui.rebinding = false;
          btn.classList.remove('wait');
          if (e.code !== 'Escape') setKeyBind(action, e.code);
          btn.textContent = keyName(settings.keys[action], getLanguage());
        };
        window.addEventListener('keydown', cap, true);
      };
      row.append(lab, btn);
      body.appendChild(row);
    }
    const note = document.createElement('div');
    note.className = 'sub';
    note.textContent = t('keysNote');
    body.appendChild(note);
  }

  // Initial translation apply
  updateAllStaticTexts();

  return ui;
}
