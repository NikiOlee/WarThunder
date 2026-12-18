import { useEffect, useRef } from 'react';
import { AccountOverlay } from './components/AccountOverlay';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MultiplayerOverlay } from './components/MultiplayerOverlay';
import { StartupAnnouncementModal } from './components/StartupAnnouncementModal';
import { initGame } from './game/engine';
import { createNetHooks } from './net/battleNet';

const COMMANDER_IMG_SRC = `${import.meta.env.BASE_URL}assets/aistudio/Gemini_Generated_Image_bybowibybowibybo_1_db72e3f2.png`;

export default function App() {
  const appRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const mountEl = appRef.current;
    if (!mountEl) return;
    return initGame(mountEl, createNetHooks());
  }, []);

  return (
    <ErrorBoundary>
      <div id="app" ref={appRef} />
      <canvas id="scope" />
      <div id="vignette" />
      <div id="crosshair" />
      <div id="gunMark" />
      <div id="mgMark" />
      <div id="tutTargetArrow" className="hud hidden" aria-hidden="true">
        <div className="tut-arrow-anchor">
          <svg className="tut-arrow-svg" viewBox="0 0 28 34" width="24" height="29" fill="none">
            <path
              className="tut-arrow-head"
              d="M14 2 L25 19 L14 14.5 L3 19 Z"
            />
            <path
              className="tut-arrow-chevron"
              d="M6.5 26 L14 20.5 L21.5 26"
            />
          </svg>
        </div>
      </div>

      <div id="thermalOverlay">
        <div className="th-corner tl" />
        <div className="th-corner tr" />
        <div className="th-corner bl" />
        <div className="th-corner br" />
        <div id="thermalHudTag">ТЕПЛОВИЗОР</div>
      </div>

      <div id="kstamReticle" className="hud hidden">
        <div id="kstamRing" />
        <div id="kstamTxt" />
      </div>

      <div id="help" className="hud" />
      <div id="modeLabel" className="hud">ОТ 3-ГО ЛИЦА</div>
      <div id="fps" className="hud" />

      <div id="rangeBox" className="hud">
        <div>
          <span id="rbRangeLbl">ДИСТАНЦИЯ</span>{' '}
          <span id="range" className="big">---</span>
        </div>
        <div>
          <span id="rbZoomLbl">ЗУМ</span> <b id="zoom">x1.0</b> ·{' '}
          <span id="rbCompLbl">ВЫЧИСЛ.</span> <b id="comp">ВЫКЛ</b>
        </div>
        <div>
          <span id="rbMvLbl">Н/С</span> <b id="mv">900</b>{' '}
          <span id="rbMvUnit">м/с</span>
        </div>
      </div>

      <div id="status" className="hud">
        <div className="cell">
          <div id="speed" className="big">0</div>
          <div id="statusSpeedLbl" className="lbl">КМ/Ч</div>
        </div>
        <div className="cell">
          <div id="gear" className="big">N</div>
          <div id="statusGearLbl" className="lbl">ПЕРЕД</div>
        </div>
        <div className="cell">
          <div id="reloadRing">
            <span id="reloadTxt">ГОТОВ</span>
          </div>
        </div>
        <div className="cell">
          <div id="hullBrg" className="big">000</div>
          <div id="statusHullLbl" className="lbl">КОРПУС</div>
        </div>
        <div className="cell">
          <div id="turBrg" className="big">000</div>
          <div id="statusTurretLbl" className="lbl">БАШНЯ</div>
        </div>
      </div>

      {/* Left combat column (PC >= 768px): hp strip, minimap and weapon/ability badges stack here.
          On touch / narrow layouts the wrapper is display:contents, so children keep their own fixed positions. */}
      <div id="hudLeft">
      <div id="hp" className="hud">
        <div className="hp-head">
          <span id="hpLbl">ПРОЧНОСТЬ</span>
          <span id="tankTag">Т-55</span>
        </div>
        <div className="bar">
          <div id="hpFill" />
        </div>
        <div className="hp-row">
          <span className="hp-stat">
            <span id="hpKillsLbl">ФРАГИ</span> <b id="kills">0</b>
          </span>{' '}
          &nbsp;{' '}
          <span className="hp-stat">
            <span id="hpAliveLbl">В СТРОЮ</span> <b id="alive">5 v 5</b>
          </span>
        </div>
      </div>

      <canvas id="minimap" className="hud" width={156} height={156} />

      <div id="mgHud" className="hud">
        <div className="mg-head">
          <span id="mgKeyLabel">ПУЛЕМЁТ [E]</span>
          <span id="mgAmmo">150 / 600</span>
        </div>
        <div className="mg-bar">
          <div id="mgBarFill" />
        </div>
        <div id="mgStateTxt" className="mg-state">ГОТОВ</div>
      </div>

      <div id="apsBadge" className="hud hidden">
        <span id="apsBadgeLbl">КАЗ</span>
        <b id="apsBadgeState">ГОТОВ</b>
      </div>

      <div id="abilityBadge" className="hud hidden">
        <span id="abilityBadgeLbl">СПОСОБНОСТЬ</span>
        <b id="abilityBadgeState">ГОТОВО</b>
      </div>

      <div id="ability2Badge" className="hud hidden">
        <span id="ability2BadgeLbl">СПОСОБНОСТЬ 2</span>
        <b id="ability2BadgeState">ГОТОВО</b>
      </div>

      <div id="weakspotHud" className="hud hidden">
        <div className="ws-title">
          <span id="weakspotHdr">СЛАБЫЕ ЗОНЫ</span>
          <span id="weakspotTarget" />
        </div>
        <div id="weakspotRows" className="ws-rows" />
      </div>

      <div id="dmgStat" className="hud" />
      </div>
      <div id="feed" className="hud" />
      <div id="silverToasts" className="hud" />

      <div id="modeScore" className="hud">
        <span id="modeTitleHud">КОМАНДНЫЙ БОЙ</span>
        <span id="modeScoreTeams">
          <span className="ms-sep">|</span>
          <span className="ms-ally">
            <span id="msAllyLbl">МЫ</span> <b id="teamAKills">0</b>
          </span>
          <span className="ms-vs">:</span>
          <span className="ms-enemy">
            <b id="teamBKills">0</b> <span id="msEnemyLbl">ВРАГИ</span>
          </span>
          <span id="modeGoalHud" className="ms-goal">/ 15</span>
        </span>
        <span id="modeScoreSurvival" className="hidden">
          <span className="ms-sep">|</span>
          <span id="msTimerLbl" className="ms-timer-lbl">ОСТАЛОСЬ</span>
          <span id="survivalTimerHud" className="ms-timer-val">00:00</span>
          <span className="ms-sep">|</span>
          <span id="survivalKillsHud">0</span>
        </span>
      </div>

      <div id="bossBar" className="hud hidden">
        <div className="boss-name">MAUS</div>
        <div className="boss-track">
          <div id="bossFill" />
          <div id="bossHpText" className="boss-hp" />
        </div>
        <div className="boss-flame-wrap">
          <div id="bossFlameFill" />
          <span id="bossFlameText" className="boss-flame-txt">ОГНЕМЁТ</span>
        </div>
      </div>

      <div id="roundBanner" className="hud hidden" />
      <div id="victoryBanner" className="hud hidden" />

      <div id="spectatorBar" className="hud hidden">
        <div className="spec-title">НАБЛЮДЕНИЕ</div>
        <div className="spec-target">
          <span id="specTargetLbl">ЦЕЛЬ</span>: <b id="specTargetName" /> <span id="specTargetHp" />
        </div>
        <div className="spec-actions">
          <button type="button" id="bSpecPrev" className="spec-nav-btn">
            ◀ ПРЕД.
          </button>
          <button type="button" id="bSpecNext" className="spec-nav-btn">
            СЛЕД. ▶
          </button>
        </div>
        <div className="spec-hint">ЛКМ / ПКМ — переключение</div>
      </div>

      <div id="msg" className="hud" />
      <canvas id="hitcam" width={300} height={190} />
      <div id="dead" />

      <div id="cutsceneOverlay" className="hidden">
        <div id="cutsceneTopCaption" />
        <div id="cutsceneCenterCaption" />
      </div>

      <div id="scoreboard" className="hidden">
        <div className="sb-card">
          <div className="sb-head">
            <div>
              <div id="sbModeName" className="sb-mode">КОМАНДНЫЙ БОЙ</div>
              <div className="sb-sub">ТАБЛИЦА СЧЁТА</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div id="sbTeamScore" className="sb-score" />
              <button type="button" id="bSbClose" className="sb-close-btn">
                ЗАКРЫТЬ
              </button>
            </div>
          </div>
          <div className="sb-cols">
            <div>
              <div className="sb-col-title ally">СОЮЗНИКИ</div>
              <div id="sbTeamA" className="sb-list" />
            </div>
            <div>
              <div className="sb-col-title enemy">ПРОТИВНИКИ</div>
              <div id="sbTeamB" className="sb-list" />
            </div>
          </div>
        </div>
      </div>

      <div id="benchmarkHud" className="hidden">
        <div className="bench-hud-top">
          <div id="benchHudTitle" className="bench-hud-title">БЕНЧМАРК</div>
          <div id="benchTimerTxt" className="bench-hud-timer">0.0 / 12 с</div>
          <button type="button" id="bBenchStop" className="bench-stop-btn">
            СТОП
          </button>
        </div>
        <div className="bench-progress-track">
          <div id="benchBarFill" className="bench-progress-fill" />
        </div>
        <div className="bench-hud-stats">
          <div className="bench-stat-cell">
            <span id="benchLiveFpsLbl">FPS</span>
            <b id="benchLiveFpsVal">--</b>
          </div>
          <div className="bench-stat-cell">
            <span id="benchFrameMsLbl">КАДР</span>
            <b id="benchFrameMsVal">-- ms</b>
          </div>
          <div className="bench-stat-cell">
            <span id="benchAvgFpsLbl">СРЕДНИЙ</span>
            <b id="benchAvgFpsVal">--</b>
          </div>
          <div className="bench-stat-cell">
            <span id="benchLowFpsLbl">1% LOW</span>
            <b id="benchLowFpsVal">--</b>
          </div>
        </div>
      </div>

      <div id="tutorialCard" className="hud hidden">
        <div className="tut-head">
          <div className="tut-head-left">
            <div id="tutCommanderBox" className="hidden">
              <div className="tut-cmd-frame">
                <img id="tutCommanderImg" src={COMMANDER_IMG_SRC} alt="Командир" />
              </div>
              <div id="tutCommanderTag" className="tut-cmd-tag">КОМАНДИР</div>
            </div>
            <div className="tut-head-meta">
              <span id="tutStepBadge" className="tut-step-badge" />
              <span className="tut-meta-sep">·</span>
              <span id="tutVehicleBadge" className="tut-vehicle-badge" />
            </div>
          </div>
          <div className="tut-head-actions">
            <button type="button" id="bTutCollapse" className="tut-mini-btn">
              Свернуть
            </button>
            <button type="button" id="bTutExit" className="tut-mini-btn danger">
              В меню
            </button>
          </div>
        </div>
        <div id="tutTitle" className="tut-title" />
        <div className="tut-body-wrap">
          <div id="tutDesc" className="tut-desc">
            <span id="tutDescText" />
            <span id="tutTypeCursor" className="tut-cursor">_</span>
          </div>
          <div id="tutHintBox" className="tut-hint" />
          <div className="tut-foot-row">
            <div className="tut-progress-row">
              <div className="tut-progress-track">
                <div id="tutProgressFill" className="tut-progress-fill" />
              </div>
              <span id="tutProgressTxt" className="tut-progress-txt">0 / 1</span>
            </div>
            <div className="tut-foot-actions">
              <button type="button" id="bTutHint" className="tut-foot-btn">
                Подсказка
              </button>
              <button type="button" id="bTutSkipStep" className="tut-foot-btn">
                Пропустить шаг
              </button>
            </div>
          </div>
        </div>
      </div>

      <div id="touchHud">
        <div className="touch-top-bar">
          <button type="button" id="tBtnScore" className="tbtn tbtn-top">
            СЧЁТ
          </button>
          <button type="button" id="tBtnPause" className="tbtn tbtn-top">
            ПАУЗА
          </button>
        </div>

        <div id="touchJoyBase" className="touch-joy-base">
          <div className="touch-joy-cross" />
          <div id="touchJoyKnob" className="touch-joy-knob" />
        </div>

        <div className="touch-actions">
          <div className="touch-sec-row">
            <button type="button" id="tBtnBinoc" className="tbtn tbtn-sec">
              БИНОКЛЬ
            </button>
            <button type="button" id="tBtnSniper" className="tbtn tbtn-sec">
              ПРИЦЕЛ
            </button>
            <button type="button" id="tBtnZoom" className="tbtn tbtn-sec hidden">
              ЗУМ
            </button>
            <button type="button" id="tBtnAbility" className="tbtn tbtn-sec tbtn-ability hidden" />
            <button type="button" id="tBtnAbility2" className="tbtn tbtn-sec tbtn-ability hidden" />
            <button type="button" id="tBtnKstamLock" className="tbtn tbtn-sec tbtn-ability hidden" />
            <button type="button" id="tBtnMgReload" className="tbtn tbtn-sec">
              ЛЕНТА
            </button>
          </div>
          <div className="touch-main-row">
            <button type="button" id="tBtnMg" className="tbtn tbtn-mg">
              <div className="touch-mg-cross" />
              <div id="tMgJoyKnob" className="touch-mg-knob">
                <span className="tbtn-label">ПУЛЕМЁТ</span>
                <span id="tMgAmmoTxt" className="tbtn-sub">150/600</span>
              </div>
            </button>
            <button type="button" id="tBtnFire" className="tbtn tbtn-fire">
              <span className="tbtn-label">ОГОНЬ</span>
              <span id="tFireReloadTxt" className="tbtn-sub">ГОТОВ</span>
            </button>
          </div>
        </div>
      </div>

      <div id="console">
        <div id="conLog" />
        <input id="conIn" type="text" autoComplete="off" spellCheck={false} />
      </div>
      <div id="err" />

      <div id="menu">
        <div id="languageSelectPanel" className="panel hidden">
          <h1>IRON &amp; SKY</h1>
          <div id="langTag" className="tag">ВЫБОР ЯЗЫКА</div>
          <div id="langIntro" className="lang-intro" />
          <div className="lang-cards">
            <button type="button" id="bLangRu" className="lang-card">
              <span className="lang-card-title">Русский</span>
              <span id="badgeLangRu" className="lang-card-badge hidden">ВЫБРАНО</span>
            </button>
            <button type="button" id="bLangSr" className="lang-card">
              <span className="lang-card-title">Srpski</span>
              <span id="badgeLangSr" className="lang-card-badge hidden">IZABRANO</span>
            </button>
            <button type="button" id="bLangEn" className="lang-card">
              <span className="lang-card-title">English</span>
              <span id="badgeLangEn" className="lang-card-badge hidden">SELECTED</span>
            </button>
          </div>
          <button type="button" id="bLangBack" className="btn dim">
            ГОТОВО
          </button>
        </div>

        <div id="rulesAcceptPanel" className="panel hidden" data-testid="rules-accept-panel">
          <h2 id="rulesTitle">ПРАВИЛА ИГРЫ В ТАНЧИКИ</h2>
          <div id="rulesTag" className="tag" />
          <div id="rulesScrollBox" className="rules-scroll-box" tabIndex={0} data-testid="rules-scroll-box">
            <div id="rulesSecChat" className="rules-sec-title" />
            <div id="rulesChatBody" className="rules-sec-body" />
            <div id="rulesSecStrict" className="rules-sec-title" />
            <div id="rulesStrictBody" className="rules-sec-body" />
            <div id="rulesSecFairPlay" className="rules-sec-title" />
            <div id="rulesFairPlayBody" className="rules-sec-body" />
            <div id="rulesOutro" className="rules-outro" />
          </div>
          <div id="rulesScrollStatus" className="rules-scroll-status" />
          <button type="button" id="bRulesOk" className="btn" disabled data-testid="btn-rules-ok">
            ОК
          </button>
        </div>

        <div id="controlSelectPanel" className="panel hidden">
          <h1>IRON &amp; SKY</h1>
          <div className="tag">ВЫБОР УПРАВЛЕНИЯ</div>
          <div className="ctrl-intro" />
          <div className="ctrl-cards">
            <button type="button" id="bChoosePc" className="ctrl-card">
              <div className="ctrl-card-head">
                <div className="ctrl-card-title">ПК (клавиатура и мышь)</div>
                <span id="ctrlRecPc" className="ctrl-rec hidden">РЕКОМЕНДУЕТСЯ</span>
              </div>
              <div className="ctrl-card-desc" />
            </button>
            <button type="button" id="bChooseTouch" className="ctrl-card">
              <div className="ctrl-card-head">
                <div className="ctrl-card-title">Сенсорный экран</div>
                <span id="ctrlRecTouch" className="ctrl-rec hidden">РЕКОМЕНДУЕТСЯ</span>
              </div>
              <div className="ctrl-card-desc" />
            </button>
          </div>
        </div>

        <div id="benchmarkHintPanel" className="panel hidden" data-testid="benchmark-hint-panel">
          <h2 id="benchHintTitle">НАСТРОЙКА ГРАФИКИ И ТЕСТ ПК</h2>
          <div id="benchHintTag" className="tag" />
          <div className="bench-hint-card">
            <div id="benchHintDesc" className="bench-hint-desc" />
          </div>
          <div className="me-actions">
            <button type="button" id="bBenchHintGoSettings" className="btn" data-testid="btn-bench-hint-settings">
              ОТКРЫТЬ НАСТРОЙКИ ГРАФИКИ
            </button>
            <button type="button" id="bBenchHintNext" className="btn dim" data-testid="btn-bench-hint-next">
              ДАЛЕЕ
            </button>
          </div>
        </div>

        <div id="mainPanel" className="main-hud">
          <div className="menu-top-bar">
            <div className="menu-brand">
              <h1>IRON &amp; SKY</h1>
              <div className="tag">ТАНКОВЫЙ БОЙ</div>
            </div>
            <div className="menu-top-actions">
              <div className="play-btn-col">
                <div id="playEaster" className="play-easter" />
                <button type="button" id="bPlay" className="btn menu-play-btn">
                  ИГРАТЬ
                </button>
              </div>
              <button type="button" id="bNew" className="btn menu-new-btn" style={{ display: 'none' }}>
                НОВЫЙ БОЙ
              </button>
            </div>
            <div id="mapName" className="mapline" />
          </div>

          <div className="menu-flanks">
            <div className="menu-rail menu-rail-left">
              <button type="button" id="bHangar" className="btn menu-edge-btn primary-edge">
                АНГАР
              </button>
              <button type="button" id="bHistory" className="btn menu-edge-btn">
                ИСТОРИЯ БОЁВ
              </button>
              <button type="button" id="bTutorialMain" className="btn menu-edge-btn">
                ОБУЧЕНИЕ
              </button>
            </div>
            <div className="menu-rail menu-rail-right">
              <button type="button" id="bSet" className="btn menu-edge-btn">
                НАСТРОЙКИ
              </button>
              <button type="button" id="bCtl" className="btn menu-edge-btn">
                УПРАВЛЕНИЕ
              </button>
              <button type="button" id="bCredits" className="btn menu-edge-btn">
                ТИТРЫ
              </button>
              <button type="button" id="bLang" className="btn menu-edge-btn">
                Язык/Language/Jezik
              </button>
            </div>
          </div>

          <div className="menu-bottom-bar">
            <div id="menuOrbitHint" className="menu-orbit-hint" />
            <div id="menuModeInfo" className="info" />
          </div>
        </div>

        <div id="matchSelectScreen" className="hidden" data-testid="match-select-screen">
          <div className="ms-shell">
            <div className="ms-header">
              <div className="ms-title-block">
                <h2 id="msTitle">ВЫБОР МАТЧА</h2>
                <div id="msHeaderSummary" className="ms-header-summary" />
              </div>
              <button type="button" id="bMatchClose" className="btn dim ms-close-btn" data-testid="btn-match-close">
                В МЕНЮ
              </button>
            </div>

            <div className="ms-layers">
              <section className="ms-layer" data-testid="ms-layer-type">
                <div className="ms-layer-head">
                  <span id="msStepTypeLbl" className="ms-layer-step">СЛОЙ 1 · ТИП ИГРЫ</span>
                  <span id="msStepTypeVal" className="ms-layer-val" />
                </div>
                <div className="ms-seg-grid two-col" id="msTypeCards" />
              </section>

              <section id="msLayerFormat" className="ms-layer hidden" data-testid="ms-layer-format">
                <div className="ms-layer-head">
                  <span id="msStepFormatLbl" className="ms-layer-step">СЛОЙ 2 · ФОРМАТ</span>
                  <span id="msStepFormatVal" className="ms-layer-val" />
                </div>
                <div className="ms-seg-grid two-col" id="msFormatCards" />
                <div id="msGuestNotice" className="ms-guest-notice hidden">
                  <span id="msGuestNoticeText" />
                  <button type="button" id="bMatchSignIn" className="btn ms-signin-btn">
                    ВОЙТИ В АККАУНТ
                  </button>
                </div>
              </section>

              <section className="ms-layer" data-testid="ms-layer-mode">
                <div className="ms-layer-head">
                  <span id="msStepModeLbl" className="ms-layer-step">СЛОЙ 2 · РЕЖИМ</span>
                  <span id="msStepModeVal" className="ms-layer-val" />
                </div>
                <div className="ms-mode-grid" id="msModeCards" />
              </section>

              <section className="ms-layer" data-testid="ms-layer-map">
                <div className="ms-layer-head">
                  <span id="msStepMapLbl" className="ms-layer-step">СЛОЙ 3 · КАРТА</span>
                  <span id="msStepMapVal" className="ms-layer-val" />
                </div>
                <div className="ms-map-strip" id="msMapCards" />
              </section>
            </div>

            <div className="ms-footer">
              <div className="ms-footer-meta">
                <div id="msTankReadout" className="ms-tank-readout" />
                <div id="msStatusHint" className="ms-status-hint" />
              </div>
              <div className="ms-footer-actions">
                <button type="button" id="bMatchFriends" className="btn dim ms-friends-btn hidden" data-testid="btn-match-friends">
                  ДРУЗЬЯ И ОТРЯД
                </button>
                <button type="button" id="bMatchLaunch" className="btn ms-launch-btn" data-testid="btn-match-launch">
                  В БОЙ
                </button>
              </div>
            </div>
          </div>
        </div>

        <div id="hangarScreen" className="hidden">
          <div className="hangar-top">
            <div className="hangar-title-wrap">
              <div className="hangar-title-block">
                <h2 className="hangar-title">АНГАР</h2>
                <div className="hangar-sub">БРОНЕТЕХНИКА</div>
              </div>
              <div className="hangar-cat-tabs">
                <button type="button" id="bHangarTabTanks" className="hangar-cat-tab active">
                  ТАНКИ
                </button>
                <button type="button" id="bHangarTabArtillery" className="hangar-cat-tab">
                  АРТИЛЛЕРИЯ
                </button>
              </div>
            </div>
            <div className="hangar-top-actions">
              <div id="hangarSilver" className="hangar-silver">
                <span className="hs-label">СЕРЕБРО</span>
                <b id="hangarSilverVal" className="hs-val">0</b>
              </div>
              <button type="button" id="bHangarBack" className="btn dim hangar-back-btn">
                НАЗАД
              </button>
            </div>
          </div>
          <div className="hangar-body">
            <div className="hangar-left">
              <div className="hangar-sec-label">ПАРК ТЕХНИКИ</div>
              <div id="hangarList" />
            </div>
            <div className="hangar-right-wrap">
              <div id="hangarHint" className="hangar-hint" />
              <div id="hangarInfo" className="hangar-info hidden">
                <div className="hangar-info-head">
                  <h3 id="hangarTankTitle" />
                  <div id="hangarTankRole" className="hangar-info-role" />
                </div>
                <div className="hangar-info-scroll">
                  <div id="hangarTankDesc" className="hangar-info-desc" />
                  <div id="hangarStats" className="hangar-stats" />
                  <div id="hangarAbilities" className="hangar-abilities" />
                </div>
                <div className="hangar-info-foot">
                  <div id="hangarEquipStatus" className="hangar-equip-status" />
                  <button type="button" id="bHangarSelect" className="btn hangar-select-btn">
                    ВЫБРАТЬ
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div id="historyPanel" className="panel hidden">
          <h2>ИСТОРИЯ БОЁВ</h2>
          <div id="historySummary" className="hist-summary" />
          <div id="historyList" className="hist-list" />
          <div id="historyEmpty" className="hist-empty hidden">
            История боёв пока пуста.
          </div>
          <div className="foot">
            <button type="button" id="bHistoryClear" className="btn dim">
              ОЧИСТИТЬ
            </button>
            <button type="button" id="bHistoryBack" className="btn">
              НАЗАД
            </button>
          </div>
        </div>

        <div id="creditsPanel" className="panel hidden">
          <h2>ТИТРЫ</h2>
          <div id="creditsTag" className="tag" />
          <div className="credits-card">
            <div className="credits-row">
              <span id="creditsArbuzName" className="credits-name" />
              <span id="creditsArbuzRole" className="credits-role" />
            </div>
            <div className="credits-row">
              <span id="creditsMandarinName" className="credits-name" />
              <span id="creditsMandarinRole" className="credits-role" />
            </div>
            <div className="credits-tools-box">
              <div id="creditsMadeWithLabel" className="credits-tools-label" />
              <div id="creditsToolsList" className="credits-tools-list" />
            </div>
          </div>
          <div className="foot">
            <button type="button" id="bCreditsBack" className="btn">
              НАЗАД
            </button>
          </div>
        </div>

        <div id="pausePanel" className="panel hidden">
          <h2>ПАУЗА</h2>
          <button type="button" id="bResume" className="btn">
            ПРОДОЛЖИТЬ
          </button>
          <button type="button" id="bPauseSet" className="btn">
            НАСТРОЙКИ
          </button>
          <button type="button" id="bTutorialPause" className="btn">
            ОБУЧЕНИЕ
          </button>
          <button type="button" id="bToMenu" className="btn dim">
            В МЕНЮ
          </button>
        </div>

        <div id="settingsPanel" className="panel hidden">
          <h2>НАСТРОЙКИ</h2>
          <div id="tabs" />
          <div id="tabBody" />
          <div className="foot">
            <button type="button" id="bReset" className="btn dim">
              СБРОС
            </button>
            <button type="button" id="bBack" className="btn">
              НАЗАД
            </button>
          </div>
        </div>

        <div id="matchEndPanel" className="panel hidden">
          <h2 id="meTitle">БОЙ ЗАВЕРШЁН</h2>
          <div id="meSub" className="tag" />
          <div id="meSummary" className="me-summary" />
          <div className="me-actions">
            <button type="button" id="bMeAgain" className="btn">
              НОВЫЙ БОЙ
            </button>
            <button type="button" id="bMeHangar" className="btn dim">
              В АНГАР
            </button>
            <button type="button" id="bMeMenu" className="btn dim">
              В МЕНЮ
            </button>
          </div>
        </div>

        <div id="benchmarkResultPanel" className="panel hidden">
          <h2 id="benchResultTitle">РЕЗУЛЬТАТ БЕНЧМАРКА</h2>
          <div id="benchResultTag" className="tag" />
          <div id="benchResultMetrics" className="bench-metrics-grid" />
          <div id="benchRecommendTxt" className="bench-recommend" />
          <div className="bench-profiles">
            <button type="button" id="bBenchMaxFps" className="bench-prof-btn">
              <div className="bench-prof-head">
                <span id="benchTitleMaxFps" className="bench-prof-title" />
                <span id="benchRecMaxFps" className="bench-prof-badge hidden" />
              </div>
              <div id="benchDescMaxFps" className="bench-prof-desc" />
            </button>
            <button type="button" id="bBenchMaxGfx" className="bench-prof-btn">
              <div className="bench-prof-head">
                <span id="benchTitleMaxGfx" className="bench-prof-title" />
                <span id="benchRecMaxGfx" className="bench-prof-badge hidden" />
              </div>
              <div id="benchDescMaxGfx" className="bench-prof-desc" />
            </button>
            <button type="button" id="bBench60Fps" className="bench-prof-btn">
              <div className="bench-prof-head">
                <span id="benchTitle60Fps" className="bench-prof-title" />
                <span id="benchRec60Fps" className="bench-prof-badge hidden" />
              </div>
              <div id="benchDesc60Fps" className="bench-prof-desc" />
            </button>
          </div>
          <div className="foot">
            <button type="button" id="bBenchBack" className="btn dim">
              НАЗАД В НАСТРОЙКИ
            </button>
          </div>
        </div>

        <div id="tutorialOfferPanel" className="panel hidden">
          <h2 id="tutOfferTitle">КУРС МОЛОДОГО ТАНКИСТА</h2>
          <div id="tutOfferTag" className="tag" />
          <div className="tut-offer-commander">
            <div className="tut-offer-avatar">
              <img src={COMMANDER_IMG_SRC} alt="Командир" />
            </div>
            <div id="tutOfferIntro" className="tut-offer-intro" />
          </div>
          <div className="me-actions">
            <button type="button" id="bTutOfferStart" className="btn">
              НАЧАТЬ ОБУЧЕНИЕ
            </button>
            <button type="button" id="bTutOfferSkipOrBack" className="btn dim">
              ПРОПУСТИТЬ
            </button>
          </div>
        </div>

        <div id="tutorialCompletePanel" className="panel hidden">
          <h2 id="tutCompleteTitle">ОБУЧЕНИЕ ЗАВЕРШЕНО</h2>
          <div id="tutCompleteTag" className="tag" />
          <div id="tutCompleteMsg" className="tut-complete-msg" />
          <div id="tutCompleteRewardBox" className="tut-complete-reward" />
          <div className="me-actions">
            <button type="button" id="bTutCompleteReplay" className="btn">
              ПРОЙТИ СНОВА
            </button>
            <button type="button" id="bTutCompleteMenu" className="btn dim">
              В МЕНЮ
            </button>
          </div>
        </div>
      </div>

      <AccountOverlay />
      <MultiplayerOverlay />
      <StartupAnnouncementModal />
    </ErrorBoundary>
  );
}
