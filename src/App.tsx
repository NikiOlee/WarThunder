import { useEffect, useRef } from 'react';
import { initGame } from './game/engine';
import { t } from './game/i18n';
import { createNetHooks } from './net/battleNet';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AccountOverlay } from './components/AccountOverlay';
import { MultiplayerOverlay } from './components/MultiplayerOverlay';
import { StartupAnnouncementModal } from './components/StartupAnnouncementModal';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let cleanup: (() => void) | undefined;
    const errEl = document.getElementById('err');
    if (errEl) {
      errEl.style.display = 'none';
      errEl.textContent = '';
    }
    try {
      cleanup = initGame(el, createNetHooks());
    } catch (err) {
      console.error('Game initialization failed:', err);
      const message = err instanceof Error && err.message ? err.message : t('errUiFallback');
      if (errEl) {
        errEl.textContent = `${t('errAppTag')}: ${message}`;
        errEl.style.display = 'block';
      }
    }
    return () => {
      cleanup?.();
    };
  }, []);

  return (
    <ErrorBoundary>
      <div id="app" ref={mountRef} data-testid="game-canvas" />
      <canvas id="scope" />
      <div id="vignette" />
      <div id="thermalOverlay" aria-hidden="true">
        <span className="th-corner tl" />
        <span className="th-corner tr" />
        <span className="th-corner bl" />
        <span className="th-corner br" />
        <span id="thermalHudTag">FLIR GEN-2 · 8–12 µm</span>
      </div>
      <div id="crosshair" />
      <div id="gunMark" />
      <div id="mgMark" data-testid="mg-mark" />
      <div id="cutsceneOverlay" className="hidden" data-testid="cutscene-overlay" aria-live="polite">
        <div id="cutsceneTopCaption" data-testid="cutscene-top-caption" />
        <div id="cutsceneCenterCaption" data-testid="cutscene-center-caption" />
      </div>
      <div id="kstamReticle" className="hud hidden" data-testid="kstam-reticle">
        <div id="kstamRing" />
        <div id="kstamTxt">KSTAM · ЗАХВАТ</div>
      </div>
      <canvas id="hitcam" />
      <canvas id="minimap" className="hud" width={156} height={156} data-testid="minimap" />
      <div id="mgHud" className="hud" data-testid="mg-hud">
        <div className="mg-head">
          <span id="mgKeyLabel">ПУЛЕМЁТ [F]</span>
          <span id="mgAmmo" data-testid="mg-ammo">
            100 / 300
          </span>
        </div>
        <div className="mg-bar">
          <div id="mgBarFill" />
        </div>
        <div id="mgStateTxt" className="mg-state">
          ГОТОВ
        </div>
      </div>
      <div id="apsBadge" className="hud hidden" data-testid="aps-badge">
        <span id="apsBadgeLbl">КАЗ «TROPHY»</span>
        <b id="apsBadgeState">ГОТОВ</b>
      </div>
      <div id="abilityBadge" className="hud hidden" data-testid="ability-badge">
        <span id="abilityBadgeLbl">GALIX [E]</span>
        <b id="abilityBadgeState">ГОТОВ</b>
      </div>
      <div id="ability2Badge" className="hud hidden" data-testid="ability2-badge">
        <span id="ability2BadgeLbl">ШКВАЛ [G]</span>
        <b id="ability2BadgeState">ГОТОВ</b>
      </div>

      <div id="help" className="hud" />
      <div id="modeLabel" className="hud">
        ОТ ТРЕТЬЕГО ЛИЦА
      </div>
      <div id="modeScore" className="hud" data-testid="mode-score">
        <span id="modeTitleHud">БОЙ ДО 100 КИЛЛОВ</span>
        <span className="ms-sep">·</span>
        <span id="modeScoreTeams">
          <span className="ms-ally">
            <span id="msAllyLbl">МЫ</span> <b id="teamAKills">0</b>
          </span>{' '}
          <span className="ms-vs">:</span>{' '}
          <span className="ms-enemy">
            <b id="teamBKills">0</b> <span id="msEnemyLbl">ВРАГИ</span>
          </span>{' '}
          <span className="ms-goal" id="modeGoalHud">
            / 100
          </span>
        </span>
        <span id="modeScoreSurvival" className="hidden">
          <span className="ms-timer-lbl" id="msTimerLbl">ОСТАЛОСЬ</span>{' '}
          <b id="survivalTimerHud" className="ms-timer-val" data-testid="survival-timer">
            05:00
          </b>
          <span className="ms-sep">·</span>
          <span className="ms-goal" id="survivalKillsHud">
            ФРАГИ: 0
          </span>
        </span>
      </div>
      <div id="silverToasts" className="hud" data-testid="silver-toasts" />
      <div id="rangeBox" className="hud">
        <div className="lbl" id="rbRangeLbl">ДИСТАНЦИЯ</div>
        <div className="big" id="range">
          ---
        </div>
        <div>
          <span id="rbZoomLbl">ЗУМ</span> <span id="zoom">x1.0</span>
        </div>
        <div>
          <span id="rbCompLbl">БАЛЛИСТ. КОМП.</span> <span id="comp">ВЫКЛ</span>
        </div>
        <div>
          <span id="rbMvLbl">СКОРОСТЬ СНАРЯДА</span> <span id="mv">500</span> <span id="rbMvUnit">м/с</span>
        </div>
      </div>
      <div id="fps" className="hud">
        FPS
      </div>
      <div id="feed" className="hud" />
      <div id="status" className="hud">
        <div className="cell">
          <div className="big" id="speed">
            0
          </div>
          <div className="lbl" id="statusSpeedLbl">КМ/Ч</div>
        </div>
        <div className="cell">
          <div className="big" id="gear">
            N
          </div>
          <div className="lbl" id="statusGearLbl">ПЕРЕДАЧА</div>
        </div>
        <div id="reloadRing">
          <span id="reloadTxt">ГОТОВ</span>
        </div>
        <div className="cell">
          <div className="big" id="hullBrg">
            000
          </div>
          <div className="lbl" id="statusHullLbl">КОРПУС</div>
        </div>
        <div className="cell">
          <div className="big" id="turBrg">
            000
          </div>
          <div className="lbl" id="statusTurretLbl">БАШНЯ</div>
        </div>
      </div>
      <div id="hp" className="hud">
        <div className="hp-head">
          <span id="hpLbl">ПРОЧНОСТЬ</span>
          <span id="tankTag" style={{ color: '#ffd27a' }}>
            Т-55 · 120/120
          </span>
        </div>
        <div className="bar">
          <div id="hpFill" />
        </div>
        <span id="hpKillsLbl">УБИТО</span>{' '}
        <b id="kills" style={{ color: '#fff' }}>
          0
        </b>{' '}
        &nbsp; <span id="hpAliveLbl">В СТРОЮ</span>{' '}
        <b id="alive" style={{ color: '#fff' }}>
          4 v 4
        </b>
      </div>
      <div id="weakspotHud" className="hud hidden" data-testid="weakspot-hud">
        <div className="ws-title">
          <span id="weakspotHdr">УЯЗВИМЫЕ ЗОНЫ</span>
          <b id="weakspotTarget">—</b>
        </div>
        <div id="weakspotRows" className="ws-rows" />
      </div>
      <div id="dmgStat" className="hud" />
      <div
        id="tutorialCard"
        className="hud hidden"
        data-testid="tutorial-card"
        data-touch-control="true"
        aria-live="polite"
      >
        <div className="tut-head">
          <div className="tut-head-left">
            <span id="tutStepBadge" className="tut-step-badge">
              ШАГ 1 / 5
            </span>
            <span id="tutVehicleBadge" className="tut-vehicle-badge" />
          </div>
          <div className="tut-head-actions">
            <button
              type="button"
              className="tut-mini-btn"
              id="bTutCollapse"
              data-touch-control="true"
              data-testid="btn-tut-collapse"
            >
              Свернуть
            </button>
            <button
              type="button"
              className="tut-mini-btn danger"
              id="bTutExit"
              data-touch-control="true"
              data-testid="btn-tut-exit"
            >
              В меню
            </button>
          </div>
        </div>
        <div className="tut-depth-bar" role="group" aria-label="Уровень подробности">
          <button
            type="button"
            className="tut-depth-btn"
            id="bTutDepthBrief"
            data-touch-control="true"
            data-testid="btn-tut-depth-brief"
          >
            Кратк.
          </button>
          <button
            type="button"
            className="tut-depth-btn"
            id="bTutDepthStd"
            data-touch-control="true"
            data-testid="btn-tut-depth-std"
          >
            Станд.
          </button>
          <button
            type="button"
            className="tut-depth-btn"
            id="bTutDepthFull"
            data-touch-control="true"
            data-testid="btn-tut-depth-full"
          >
            Подроб.
          </button>
        </div>
        <div id="tutTitle" className="tut-title" />
        <div id="tutBodyWrap" className="tut-body-wrap">
          <div id="tutDesc" className="tut-desc" />
          <div id="tutHintBox" className="tut-hint" />
          <div className="tut-progress-row">
            <div className="tut-progress-track">
              <div id="tutProgressFill" className="tut-progress-fill" />
            </div>
            <span id="tutProgressTxt" className="tut-progress-txt">
              0 / 2
            </span>
          </div>
          <div className="tut-foot-actions">
            <button
              type="button"
              className="tut-foot-btn"
              id="bTutHint"
              data-touch-control="true"
              data-testid="btn-tut-hint"
            >
              Подсказка HUD
            </button>
            <button
              type="button"
              className="tut-foot-btn"
              id="bTutSkipStep"
              data-touch-control="true"
              data-testid="btn-tut-skip-step"
            >
              Пропустить шаг
            </button>
          </div>
        </div>
      </div>
      <div id="msg" className="hud" />
      <div id="roundBanner" className="hud hidden" data-testid="round-banner" />
      <div id="bossBar" className="hud hidden" data-testid="boss-bar">
        <div className="boss-name">МАУС</div>
        <div className="boss-track">
          <div id="bossFill" />
          <div id="bossHpText" className="boss-hp" />
        </div>
        <div className="boss-flame-wrap">
          <div id="bossFlameFill" />
          <div id="bossFlameText" className="boss-flame-txt">
            ОГНЕМЁТ
          </div>
        </div>
      </div>
      <div id="victoryBanner" className="hud hidden" data-testid="victory-banner" />
      <div id="spectatorBar" className="hud hidden" data-testid="spectator-bar">
        <div className="spec-title">РЕЖИМ НАБЛЮДАТЕЛЯ</div>
        <div className="spec-target">
          <span id="specTargetLbl">Наблюдение:</span> <b id="specTargetName">—</b> <span id="specTargetHp" />
        </div>
        <div className="spec-actions">
          <button type="button" className="spec-nav-btn" id="bSpecPrev" aria-label="Предыдущий союзник">
            ◀ ПРЕД
          </button>
          <span className="spec-hint">ЛКМ / ← / A — назад · ПКМ / → / D — вперёд · МЫШЬ — обзор</span>
          <button type="button" className="spec-nav-btn" id="bSpecNext" aria-label="Следующий союзник">
            СЛЕД ▶
          </button>
        </div>
      </div>
      <div id="dead" />

      <div id="benchmarkHud" className="hidden" data-testid="benchmark-hud" aria-live="polite">
        <div className="bench-hud-top">
          <span id="benchHudTitle" className="bench-hud-title">
            ТЕСТ МОЩНОСТИ ПК · УЛЬТРА
          </span>
          <span id="benchTimerTxt" className="bench-hud-timer">
            0.0 / 16 с
          </span>
          <button type="button" className="bench-stop-btn" id="bBenchStop" data-testid="btn-bench-stop">
            ОСТАНОВИТЬ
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

      <div id="touchHud" className="hud" data-testid="touch-hud">
        <div className="touch-top-bar">
          <button type="button" className="tbtn tbtn-top" id="tBtnScore" data-touch-control="true" data-testid="touch-btn-score">
            СЧЁТ
          </button>
          <button type="button" className="tbtn tbtn-top" id="tBtnPause" data-touch-control="true" data-testid="touch-btn-pause">
            ПАУЗА
          </button>
        </div>

        <div id="touchJoyBase" className="touch-joy-base" data-touch-control="true" data-testid="touch-joystick">
          <div className="touch-joy-cross" aria-hidden="true" />
          <div id="touchJoyKnob" className="touch-joy-knob" />
        </div>

        <div className="touch-actions">
          <div className="touch-sec-row">
            <button type="button" className="tbtn tbtn-sec hidden" id="tBtnZoom" data-touch-control="true" data-testid="touch-btn-zoom">
              ЗУМ x1.0
            </button>
            <button type="button" className="tbtn tbtn-sec" id="tBtnBinoc" data-touch-control="true" data-testid="touch-btn-binoc">
              БИНОКЛЬ
            </button>
            <button type="button" className="tbtn tbtn-sec" id="tBtnSniper" data-touch-control="true" data-testid="touch-btn-sniper">
              ПРИЦЕЛ
            </button>
            <button type="button" className="tbtn tbtn-sec tbtn-ability hidden" id="tBtnAbility" data-touch-control="true" data-testid="touch-btn-ability">
              GALIX · ГОТОВ
            </button>
            <button type="button" className="tbtn tbtn-sec tbtn-ability hidden" id="tBtnAbility2" data-touch-control="true" data-testid="touch-btn-ability2">
              ШКВАЛ · ГОТОВ
            </button>
            <button type="button" className="tbtn tbtn-sec tbtn-ability hidden" id="tBtnKstamLock" data-touch-control="true" data-testid="touch-btn-kstam-lock">
              ПКМ · ЗАХВАТ
            </button>
            <button type="button" className="tbtn tbtn-sec tbtn-reload" id="tBtnMgReload" data-touch-control="true" data-testid="touch-btn-mg-reload">
              ЛЕНТА R
            </button>
          </div>
          <div className="touch-main-row">
            <div
              role="button"
              tabIndex={0}
              aria-label="Джойстик пулемёта: удерживайте для огня и ведите для наведения"
              className="tbtn tbtn-mg touch-mg-pad"
              id="tBtnMg"
              data-touch-control="true"
              data-testid="touch-btn-mg"
            >
              <div className="touch-mg-cross" aria-hidden="true" />
              <div id="tMgJoyKnob" className="touch-mg-knob">
                <span className="tbtn-label">ПУЛЕМЁТ</span>
                <span id="tMgAmmoTxt" className="tbtn-sub">
                  100/400
                </span>
              </div>
            </div>
            <button type="button" className="tbtn tbtn-fire" id="tBtnFire" data-touch-control="true" data-testid="touch-btn-fire">
              <span className="tbtn-label">ОГОНЬ</span>
              <span id="tFireReloadTxt" className="tbtn-sub">
                ГОТОВ
              </span>
            </button>
          </div>
        </div>
      </div>

      <div id="scoreboard" className="hidden" data-testid="scoreboard">
        <div className="sb-card">
          <div className="sb-head">
            <div>
              <div className="sb-mode" id="sbModeName">
                БОЙ ДО 100 КИЛЛОВ
              </div>
              <div className="sb-sub">Таблица счёта · удерживайте TAB или нажмите СЧЁТ</div>
            </div>
            <div className="sb-head-right">
              <div className="sb-score" id="sbTeamScore">
                МЫ 0 : 0 ВРАГИ (цель: 100)
              </div>
              <button type="button" className="sb-close-btn" id="bSbClose" aria-label="Закрыть счёт">
                ЗАКРЫТЬ
              </button>
            </div>
          </div>
          <div className="sb-cols">
            <div className="sb-col">
              <div className="sb-col-title ally">СОЮЗНИКИ</div>
              <div id="sbTeamA" className="sb-list" />
            </div>
            <div className="sb-col">
              <div className="sb-col-title enemy">ПРОТИВНИКИ</div>
              <div id="sbTeamB" className="sb-list" />
            </div>
          </div>
        </div>
      </div>

      <div id="console">
        <div id="conLog" />
        <input id="conIn" type="text" autoComplete="off" spellCheck={false} placeholder="команда... (help)" />
      </div>

      <div id="menu">
        <div id="languageSelectPanel" className="panel hidden" data-testid="language-select-panel">
          <h1>IRON &amp; SKY</h1>
          <div className="tag" id="langTag">ВЫБЕРИТЕ ЯЗЫК</div>
          <div className="lang-intro" id="langIntro">
            Выберите удобный язык интерфейса игры. Вы всегда сможете переключить его в главном меню кнопкой «Язык/Language/Jezik».
          </div>
          <div className="lang-cards" id="langCards">
            <button type="button" className="lang-card" id="bLangRu" data-lang="ru" data-testid="lang-card-ru">
              <span className="lang-card-title">Русский (Россия)</span>
              <span className="lang-card-badge hidden" id="badgeLangRu">
                ВЫБРАН
              </span>
            </button>
            <button type="button" className="lang-card" id="bLangSr" data-lang="sr" data-testid="lang-card-sr">
              <span className="lang-card-title">Srpski (latinica) (Srbija)</span>
              <span className="lang-card-badge hidden" id="badgeLangSr">
                IZABRANO
              </span>
            </button>
            <button type="button" className="lang-card" id="bLangEn" data-lang="en" data-testid="lang-card-en">
              <span className="lang-card-title">English (USA)</span>
              <span className="lang-card-badge hidden" id="badgeLangEn">
                SELECTED
              </span>
            </button>
          </div>
          <div className="foot" style={{ marginTop: '16px' }}>
            <button type="button" className="btn dim" id="bLangBack" data-testid="btn-lang-back">
              ГОТОВО
            </button>
          </div>
        </div>

        <div id="controlSelectPanel" className="panel hidden" data-testid="control-select-panel">
          <h1>IRON &amp; SKY</h1>
          <div className="tag">ВЫБЕРИТЕ УПРАВЛЕНИЕ</div>
          <div className="ctrl-intro">
            Выберите удобный способ управления перед началом игры. Вы всегда сможете переключить его позже в разделе «Управление».
          </div>
          <div className="ctrl-cards">
            <button type="button" className="ctrl-card" id="bChoosePc" data-testid="choose-pc">
              <div className="ctrl-card-head">
                <span className="ctrl-card-title">ПК (КЛАВИАТУРА И МЫШЬ)</span>
                <span id="ctrlRecPc" className="ctrl-rec hidden">
                  РЕКОМЕНДУЕТСЯ
                </span>
              </div>
              <div className="ctrl-card-desc">
                Движение на WASD, обзор и стрельба мышью, пулемёт на F, прицел на Shift, таблица счёта на TAB.
              </div>
            </button>
            <button type="button" className="ctrl-card" id="bChooseTouch" data-testid="choose-touch">
              <div className="ctrl-card-head">
                <span className="ctrl-card-title">ТЕЛЕФОН (СЕНСОР)</span>
                <span id="ctrlRecTouch" className="ctrl-rec hidden">
                  РЕКОМЕНДУЕТСЯ
                </span>
              </div>
              <div className="ctrl-card-desc">
                Джойстик движения слева, джойстик пулемёта (огонь + наведение) и кнопка выстрела справа, поворот камеры свайпом в любом месте экрана.
              </div>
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
                <div className="play-easter" id="playEaster">
                  Кто не одной каточки не сыграл тот пивасик весь пролил!
                </div>
                <button type="button" className="btn menu-play-btn" id="bPlay" data-start="true">
                  ИГРАТЬ
                </button>
              </div>
              <button type="button" className="btn dim menu-new-btn" id="bNew" style={{ display: 'none' }}>
                НОВАЯ БИТВА
              </button>
            </div>
            <div className="mapline" id="mapName">
              Режим: Бой до 100 киллов · Карта: Холмы · Танк: Т-55
            </div>
          </div>

          <div className="menu-flanks">
            <nav className="menu-rail menu-rail-left" aria-label="Бой и техника">
              <button type="button" className="btn menu-edge-btn primary-edge" id="bHangar">
                АНГАР
              </button>
              <button type="button" className="btn menu-edge-btn" id="bModes">
                РЕЖИМЫ
              </button>
              <button type="button" className="btn menu-edge-btn" id="bMaps">
                КАРТЫ
              </button>
              <button type="button" className="btn menu-edge-btn" id="bTutorialMain" data-testid="btn-tutorial-main">
                ОБУЧЕНИЕ
              </button>
            </nav>

            <nav className="menu-rail menu-rail-right" aria-label="Система и статистика">
              <button type="button" className="btn dim menu-edge-btn" id="bHistory" data-testid="btn-history">
                ИСТОРИЯ БОЁВ
              </button>
              <button type="button" className="btn dim menu-edge-btn" id="bSet">
                НАСТРОЙКИ
              </button>
              <button type="button" className="btn dim menu-edge-btn" id="bCtl">
                УПРАВЛЕНИЕ
              </button>
              <button type="button" className="btn dim menu-edge-btn" id="bCredits" data-testid="btn-credits">
                ТИТРЫ
              </button>
              <button type="button" className="btn dim menu-edge-btn" id="bLang" data-testid="btn-lang">
                Язык/Language/Jezik
              </button>
              <button type="button" className="btn menu-edge-btn menu-edge-net" id="bNet" data-testid="btn-net">
                СЕТЬ · ДРУЗЬЯ
              </button>
            </nav>
          </div>

          <div className="menu-bottom-bar">
            <div className="menu-orbit-hint" id="menuOrbitHint">
              ЛКМ + мышь — вращать камеру · Колёсико — приблизить
            </div>
            <div className="info" id="menuModeInfo">
              Режим «Бой до 100 киллов»: вы и 3 союзника против 4 ботов на танках Т-55.
              <br />
              +50 серебра за килл · +150 за 10 киллов · +300 за 20 киллов · +500 за победу. Читы (sv_cheats) отключены.
              <br />
              Консоль настроек: ~ · Таблица счёта: TAB · Таран: -20 ХП
            </div>
          </div>
        </div>

        <div id="hangarScreen" className="hidden">
          <div className="hangar-top">
            <div className="hangar-title-wrap">
              <div className="hangar-title-block">
                <h2 className="hangar-title">АНГАР</h2>
                <span className="hangar-sub">БОЕВАЯ ТЕХНИКА</span>
              </div>
              <div className="hangar-cat-tabs" id="hangarCategoryTabs" role="tablist" aria-label="Категория техники">
                <button
                  type="button"
                  className="hangar-cat-tab active"
                  id="bHangarTabTanks"
                  data-category="tank"
                  role="tab"
                  aria-selected="true"
                >
                  Танки
                </button>
                <button
                  type="button"
                  className="hangar-cat-tab"
                  id="bHangarTabArtillery"
                  data-category="artillery"
                  role="tab"
                  aria-selected="false"
                >
                  Артиллерия
                </button>
              </div>
            </div>
            <div className="hangar-top-actions">
              <div className="hangar-silver" id="hangarSilver" data-testid="hangar-silver">
                <span className="hs-label">СЕРЕБРО</span>
                <b className="hs-val" id="hangarSilverVal">
                  0
                </b>
              </div>
              <button type="button" className="btn dim hangar-back-btn" id="bHangarBack">
                НАЗАД В МЕНЮ
              </button>
            </div>
          </div>

          <div className="hangar-body">
            <div className="hangar-left">
              <div className="hangar-sec-label">СПИСОК ТЕХНИКИ</div>
              <div id="hangarList" />
            </div>

            <div className="hangar-right-wrap">
              <div id="hangarHint" className="hangar-hint">
                Нажмите на танк в списке слева, чтобы открыть характеристики.
              </div>
              <div id="hangarInfo" className="hangar-info hidden" data-testid="hangar-info">
                <div className="hangar-info-head">
                  <h3 id="hangarTankTitle">Т-55</h3>
                  <span id="hangarTankRole" className="hangar-info-role" />
                </div>
                <div className="hangar-info-scroll">
                  <div id="hangarTankDesc" className="hangar-info-desc" />
                  <div id="hangarStats" className="hangar-stats" />
                  <div id="hangarAbilities" className="hangar-abilities hidden" data-testid="hangar-abilities" />
                </div>
                <div className="hangar-info-foot">
                  <div id="hangarEquipStatus" className="hangar-equip-status" />
                  <button type="button" className="btn hangar-select-btn" id="bHangarSelect">
                    ВЫБРАТЬ
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div id="mapPanel" className="panel hidden">
          <h2>ВЫБОР КАРТЫ</h2>
          <div id="mapCards" />
          <div className="foot">
            <button type="button" className="btn dim" id="bMapsBack">
              ГОТОВО
            </button>
          </div>
        </div>

        <div id="modePanel" className="panel hidden" data-testid="mode-panel">
          <h2>ВЫБОР РЕЖИМА</h2>
          <div id="modeCards" />
          <div className="foot">
            <button type="button" className="btn dim" id="bModesBack">
              ГОТОВО
            </button>
          </div>
        </div>

        <div id="historyPanel" className="panel hidden" data-testid="history-panel">
          <h2>ИСТОРИЯ БОЁВ</h2>
          <div id="historySummary" className="hist-summary" data-testid="history-summary" />
          <div id="historyEmpty" className="hist-empty hidden" data-testid="history-empty">
            История боёв пуста. Завершите матч в любом боевом режиме, чтобы увидеть статистику.
          </div>
          <div id="historyList" className="hist-list" data-testid="history-list" />
          <div className="foot">
            <button type="button" className="btn dim" id="bHistoryClear" data-testid="history-clear">
              ОЧИСТИТЬ ИСТОРИЮ
            </button>
            <button type="button" className="btn dim" id="bHistoryBack" data-testid="history-back">
              НАЗАД
            </button>
          </div>
        </div>

        <div id="pausePanel" className="panel hidden">
          <h2>ПАУЗА</h2>
          <button type="button" className="btn" id="bResume">
            ПРОДОЛЖИТЬ
          </button>
          <button type="button" className="btn dim" id="bPauseSet">
            НАСТРОЙКИ
          </button>
          <button type="button" className="btn dim" id="bTutorialPause" data-testid="btn-tutorial-pause">
            ОБУЧЕНИЕ
          </button>
          <button type="button" className="btn dim" id="bToMenu">
            В ГЛАВНОЕ МЕНЮ
          </button>
        </div>

        <div id="matchEndPanel" className="panel hidden" data-testid="match-end-panel">
          <h2 id="meTitle">ПОБЕДА!</h2>
          <div className="tag" id="meSub">
            БОЙ ДО 100 КИЛЛОВ
          </div>
          <div id="meSummary" className="me-summary" />
          <div className="me-actions">
            <button type="button" className="btn" id="bMeHangar">
              В АНГАР
            </button>
            <button type="button" className="btn dim" id="bMeMenu">
              В ГЛАВНОЕ МЕНЮ
            </button>
            <button type="button" className="btn dim" id="bMeAgain">
              НОВАЯ БИТВА
            </button>
          </div>
        </div>

        <div id="settingsPanel" className="panel hidden">
          <h2>НАСТРОЙКИ</h2>
          <div id="tabs" />
          <div id="tabBody" />
          <div className="foot">
            <button type="button" className="btn dim" id="bReset">
              СБРОС
            </button>
            <button type="button" className="btn dim" id="bBack">
              НАЗАД
            </button>
          </div>
        </div>

        <div id="creditsPanel" className="panel hidden" data-testid="credits-panel">
          <h2>ТИТРЫ</h2>
          <div className="tag" id="creditsTag">
            КОМАНДА ПРОЕКТА
          </div>
          <div className="credits-card">
            <div className="credits-row">
              <span className="credits-name" id="creditsArbuzName">
                Арбуз
              </span>
              <span className="credits-role" id="creditsArbuzRole">
                главный вайбкодер
              </span>
            </div>
            <div className="credits-row">
              <span className="credits-name" id="creditsMandarinName">
                Мандарин
              </span>
              <span className="credits-role" id="creditsMandarinRole">
                промптер (писатель промтов)
              </span>
            </div>
            <div className="credits-tools-box">
              <div className="credits-tools-label" id="creditsMadeWithLabel">
                Сделано при помощи:
              </div>
              <div className="credits-tools-list" id="creditsToolsList">
                Claude Sonnet 5.5 и Gemini 4 Hydrogen
              </div>
            </div>
          </div>
          <div className="foot">
            <button type="button" className="btn dim" id="bCreditsBack" data-testid="credits-back">
              НАЗАД
            </button>
          </div>
        </div>

        <div id="benchmarkResultPanel" className="panel hidden" data-testid="benchmark-result-panel">
          <h2 id="benchResultTitle">РЕЗУЛЬТАТЫ ТЕСТА ПК</h2>
          <div className="tag" id="benchResultTag">
            ПРОЛЁТ ЗАВЕРШЁН · ВЫБЕРИТЕ РЕЖИМ ГРАФИКИ
          </div>
          <div id="benchResultMetrics" className="bench-metrics-grid" />
          <div id="benchRecommendTxt" className="bench-recommend" />
          <div className="bench-profiles">
            <button type="button" className="bench-prof-btn" id="bBenchMaxFps" data-testid="btn-bench-max-fps">
              <div className="bench-prof-head">
                <span className="bench-prof-title" id="benchTitleMaxFps">
                  Максимум ФПС
                </span>
                <span className="bench-prof-badge hidden" id="benchRecMaxFps">
                  РЕКОМЕНДУЕМ
                </span>
              </div>
              <div className="bench-prof-desc" id="benchDescMaxFps">
                Лёгкие тени, отключённая трава и постобработка, масштаб 80%, без лимита FPS.
              </div>
            </button>
            <button type="button" className="bench-prof-btn" id="bBenchMaxGfx" data-testid="btn-bench-max-gfx">
              <div className="bench-prof-head">
                <span className="bench-prof-title" id="benchTitleMaxGfx">
                  Максимальная графика
                </span>
                <span className="bench-prof-badge hidden" id="benchRecMaxGfx">
                  РЕКОМЕНДУЕМ
                </span>
              </div>
              <div className="bench-prof-desc" id="benchDescMaxGfx">
                Ультра-тени 4096px, мягкая фильтрация, максимум травы, частиц, отражений и свечения.
              </div>
            </button>
            <button type="button" className="bench-prof-btn" id="bBench60Fps" data-testid="btn-bench-60-fps">
              <div className="bench-prof-head">
                <span className="bench-prof-title" id="benchTitle60Fps">
                  60 ФПС
                </span>
                <span className="bench-prof-badge hidden" id="benchRec60Fps">
                  РЕКОМЕНДУЕМ
                </span>
              </div>
              <div className="bench-prof-desc" id="benchDesc60Fps">
                Автоподбор качества под ваш ПК со стабильной фиксацией 60 кадров/с.
              </div>
            </button>
          </div>
          <div className="foot">
            <button type="button" className="btn dim" id="bBenchBack" data-testid="btn-bench-back">
              Назад в настройки
            </button>
          </div>
        </div>

        <div id="tutorialOfferPanel" className="panel hidden" data-testid="tutorial-offer-panel">
          <h2 id="tutOfferTitle">УЧЕБНЫЙ ПОЛИГОН</h2>
          <div className="tag" id="tutOfferTag">
            ИНТЕРАКТИВНОЕ ОБУЧЕНИЕ · ВЫБЕРИТЕ УРОВЕНЬ
          </div>
          <div id="tutOfferIntro" className="tut-offer-intro">
            Освойте управление, баллистику, зоны пробития и спецтехнику на безопасном полигоне. Уровень можно переключить прямо во время курса.
          </div>
          <div className="tut-depth-cards">
            <button
              type="button"
              className="tut-depth-card"
              id="bTutOfferBrief"
              data-depth="brief"
              data-testid="btn-tut-offer-brief"
            >
              <div className="tut-depth-card-title" id="tutOfferBriefTitle">
                Краткое (Быстрый старт)
              </div>
              <div className="tut-depth-card-desc" id="tutOfferBriefDesc" />
            </button>
            <button
              type="button"
              className="tut-depth-card"
              id="bTutOfferStandard"
              data-depth="standard"
              data-testid="btn-tut-offer-standard"
            >
              <div className="tut-depth-card-title" id="tutOfferStdTitle">
                Стандартное (Основной курс)
              </div>
              <div className="tut-depth-card-desc" id="tutOfferStdDesc" />
            </button>
            <button
              type="button"
              className="tut-depth-card"
              id="bTutOfferDetailed"
              data-depth="detailed"
              data-testid="btn-tut-offer-detailed"
            >
              <div className="tut-depth-card-title" id="tutOfferFullTitle">
                Подробное (Полный курс)
              </div>
              <div className="tut-depth-card-desc" id="tutOfferFullDesc" />
            </button>
          </div>
          <div className="foot">
            <button type="button" className="btn" id="bTutOfferStart" data-testid="btn-tut-offer-start">
              НАЧАТЬ ОБУЧЕНИЕ
            </button>
            <button type="button" className="btn dim" id="bTutOfferSkipOrBack" data-testid="btn-tut-offer-skip">
              ПРОПУСТИТЬ
            </button>
          </div>
        </div>

        <div id="tutorialCompletePanel" className="panel hidden" data-testid="tutorial-complete-panel">
          <h2 id="tutCompleteTitle">ОБУЧЕНИЕ ПРОЙДЕНО!</h2>
          <div className="tag" id="tutCompleteTag">
            УЧЕБНЫЙ ПОЛИГОН · КУРС ЗАВЕРШЁН
          </div>
          <div id="tutCompleteMsg" className="tut-complete-msg" />
          <div id="tutCompleteRewardBox" className="tut-complete-reward" />
          <div className="foot">
            <button type="button" className="btn" id="bTutCompleteReplay" data-testid="btn-tut-complete-replay">
              ПРОЙТИ ЕЩЁ РАЗ
            </button>
            <button type="button" className="btn dim" id="bTutCompleteMenu" data-testid="btn-tut-complete-menu">
              В ГЛАВНОЕ МЕНЮ
            </button>
          </div>
        </div>
      </div>

      <AccountOverlay />
      <MultiplayerOverlay />
      <StartupAnnouncementModal />
      <div id="err" />
    </ErrorBoundary>
  );
}
