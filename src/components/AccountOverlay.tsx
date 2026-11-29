import { useEffect, useState, type FormEvent } from 'react';
import {
  claimInitialOwner,
  completeMissingProfile,
  demoteAdminByNickname,
  fetchAdminsList,
  getAccountSnapshot,
  initAccountStore,
  loginWithEmail,
  logoutAccount,
  promoteAdminByNickname,
  registerAccount,
  requestPasswordReset,
  resendVerificationCode,
  runAdminCommand,
  subscribeAccount,
  submitVerificationCode,
  type AccountSnapshot,
  type AdminListEntry,
  type AdminTargetSummary,
} from '../firebase/accountStore';
import { getAllTanks } from '../game/tanks';
import { getLanguage, setLanguage } from '../game/i18n';
import type { SupportedLanguage } from '../game/settings';

type AuthViewMode = 'login' | 'register' | 'reset';
type AdminTab = 'admins' | 'commands';
type AdminCmdAction = 'lookup_player' | 'grant_silver' | 'set_level' | 'grant_tank' | 'reset_stats' | 'set_ban';

function formatRoleLabel(role: string): string {
  if (role === 'owner') return 'ГЛАВНЫЙ АДМИНИСТРАТОР (OWNER)';
  if (role === 'admin') return 'АДМИНИСТРАТОР';
  return 'ИГРОК';
}

function formatRoleBadge(role: string): string {
  if (role === 'owner') return 'ВЛАДЕЛЕЦ';
  if (role === 'admin') return 'АДМИН';
  return 'ИГРОК';
}

export function AccountOverlay() {
  const [snap, setSnap] = useState<AccountSnapshot>(() => getAccountSnapshot());
  const [authMode, setAuthMode] = useState<AuthViewMode>('login');
  const [lang, setLang] = useState<SupportedLanguage>(() => getLanguage());
  const [inBattle, setInBattle] = useState(false);

  // Form fields
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [cooldownSec, setCooldownSec] = useState(0);

  // Feedback & loading
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Profile & Admin modals
  const [profileOpen, setProfileOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminTab, setAdminTab] = useState<AdminTab>('admins');

  // Owner bootstrap
  const [ownerSecret, setOwnerSecret] = useState('');
  const [ownerPanelExpanded, setOwnerPanelExpanded] = useState(false);

  // Admin panel state
  const [adminsList, setAdminsList] = useState<AdminListEntry[]>([]);
  const [adminsLoading, setAdminsLoading] = useState(false);
  const [promoteNickname, setPromoteNickname] = useState('');
  const [cmdAction, setCmdAction] = useState<AdminCmdAction>('lookup_player');
  const [cmdTargetNick, setCmdTargetNick] = useState('');
  const [cmdAmount, setCmdAmount] = useState('1000');
  const [cmdLevel, setCmdLevel] = useState('1');
  const [cmdTankId, setCmdTankId] = useState('t90m');
  const [cmdBanState, setCmdBanState] = useState<'ban' | 'unban'>('ban');
  const [cmdTargetResult, setCmdTargetResult] = useState<AdminTargetSummary | null>(null);
  const [adminMsg, setAdminMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    initAccountStore();
    return subscribeAccount((next) => {
      setSnap(next);
      document.body.dataset.auth = next.status;
      if (next.status === 'authenticated') {
        setErrorMsg(null);
      }
      if (next.status !== 'authenticated') {
        setProfileOpen(false);
        setAdminOpen(false);
      }
    });
  }, []);

  useEffect(() => {
    const syncBodyClass = () => {
      const stateAttr = document.body.dataset.state;
      const isMenuShowcase =
        document.body.classList.contains('menu') &&
        document.body.dataset.screen === 'main' &&
        stateAttr !== 'playing';
      setInBattle(!isMenuShowcase);
    };
    syncBodyClass();
    const obs = new MutationObserver(syncBodyClass);
    obs.observe(document.body, {
      attributes: true,
      attributeFilter: ['class', 'data-state', 'data-screen'],
    });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const id = setInterval(() => {
      setCooldownSec((c) => (c > 1 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [cooldownSec]);

  const clearAlerts = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const switchLang = (next: SupportedLanguage) => {
    setLanguage(next);
    setLang(next);
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      await loginWithEmail(email, password);
      setPassword('');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      const res = await registerAccount({
        nickname,
        email,
        password,
        confirmPassword,
      });
      setPassword('');
      setConfirmPassword('');
      if (res.verificationEmailSent) {
        setCooldownSec(60);
        setSuccessMsg('Аккаунт создан! 6-значный код подтверждения отправлен на вашу почту.');
      } else {
        setErrorMsg(
          res.warning ||
            'Аккаунт создан, но отправка письма не выполнена. Проверьте настройки почтового сервиса (SMTP).',
        );
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteProfile = async (e: FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      const res = await completeMissingProfile(nickname);
      if (res.verificationEmailSent) {
        setCooldownSec(60);
        setSuccessMsg('Профиль создан! Код подтверждения отправлен на почту.');
      } else {
        setErrorMsg(res.warning || 'Профиль создан. Нажмите «Отправить код повторно».');
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyCode = async (e: FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      await submitVerificationCode(otpCode);
      setOtpCode('');
      setSuccessMsg('Почта успешно подтверждена!');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleResendCode = async () => {
    if (cooldownSec > 0 || busy) return;
    clearAlerts();
    setBusy(true);
    try {
      const res = await resendVerificationCode();
      setCooldownSec(res.cooldownSeconds);
      setSuccessMsg('Новый 6-значный код отправлен на вашу электронную почту.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      await requestPasswordReset(email);
      setSuccessMsg('Письмо для сброса пароля отправлено на указанную почту (проверьте «Спам»).');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    clearAlerts();
    setBusy(true);
    try {
      await logoutAccount();
      setProfileOpen(false);
      setAdminOpen(false);
      setOtpCode('');
      setAuthMode('login');
    } finally {
      setBusy(false);
    }
  };

  const loadAdmins = async () => {
    setAdminsLoading(true);
    setAdminMsg(null);
    try {
      const list = await fetchAdminsList();
      setAdminsList(list);
    } catch (err) {
      setAdminMsg({ type: 'err', text: (err as Error).message });
    } finally {
      setAdminsLoading(false);
    }
  };

  const openAdminModal = () => {
    setAdminOpen(true);
    setProfileOpen(false);
    setAdminMsg(null);
    void loadAdmins();
  };

  const handlePromoteAdmin = async (e: FormEvent) => {
    e.preventDefault();
    if (!promoteNickname.trim()) return;
    setAdminMsg(null);
    setBusy(true);
    try {
      const res = await promoteAdminByNickname(promoteNickname);
      setPromoteNickname('');
      setAdminMsg({ type: 'ok', text: `Игрок ${res.nickname} назначен администратором.` });
      await loadAdmins();
    } catch (err) {
      setAdminMsg({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleDemoteAdmin = async (targetNick: string) => {
    setAdminMsg(null);
    setBusy(true);
    try {
      const res = await demoteAdminByNickname(targetNick);
      setAdminMsg({ type: 'ok', text: `С игрока ${res.nickname} сняты права администратора.` });
      await loadAdmins();
    } catch (err) {
      setAdminMsg({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleAdminCommand = async (e: FormEvent) => {
    e.preventDefault();
    setAdminMsg(null);
    setBusy(true);
    try {
      const target = await runAdminCommand({
        action: cmdAction,
        targetNickname: cmdTargetNick,
        amount: cmdAction === 'grant_silver' ? Number(cmdAmount) : undefined,
        level: cmdAction === 'set_level' ? Number(cmdLevel) : undefined,
        tankId: cmdAction === 'grant_tank' ? cmdTankId : undefined,
        banned: cmdAction === 'set_ban' ? cmdBanState === 'ban' : undefined,
      });
      setCmdTargetResult(target);
      setAdminMsg({ type: 'ok', text: `Команда выполнена для игрока ${target.nickname}.` });
    } catch (err) {
      setAdminMsg({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleClaimOwner = async (e: FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      const res = await claimInitialOwner(ownerSecret);
      setOwnerSecret('');
      setOwnerPanelExpanded(false);
      setSuccessMsg(`Права главного администратора (${res.role}) успешно активированы!`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // 1. Unauthenticated / Verification / Loading gate
  if (snap.status !== 'authenticated') {
    return (
      <div className="auth-gate" data-testid="auth-gate">
        <div className="panel auth-panel" data-testid="auth-panel">
          <div className="auth-lang-bar" role="group" aria-label="Язык интерфейса">
            {(['ru', 'sr', 'en'] as SupportedLanguage[]).map((code) => (
              <button
                key={code}
                type="button"
                className={'auth-lang-btn' + (lang === code ? ' on' : '')}
                onClick={() => switchLang(code)}
              >
                {code.toUpperCase()}
              </button>
            ))}
          </div>

          <h1>IRON &amp; SKY</h1>

          {snap.status === 'loading' && (
            <div className="auth-loading-box" data-testid="auth-loading">
              <div className="tag">ПРОВЕРКА СЕССИИ</div>
              <div className="auth-spinner" aria-hidden="true" />
              <div className="auth-sub">Подключение к аккаунту игрока...</div>
            </div>
          )}

          {snap.status === 'banned' && (
            <div data-testid="auth-banned">
              <div className="tag">ДОСТУП ОГРАНИЧЕН</div>
              <div className="auth-alert auth-alert-err">
                Ваш аккаунт ({snap.profile?.nickname || snap.email}) заблокирован администратором.
              </div>
              <button type="button" className="btn dim" onClick={handleLogout} disabled={busy}>
                {busy ? 'ВЫХОД...' : 'ВЫЙТИ ИЗ АККАУНТА'}
              </button>
            </div>
          )}

          {snap.status === 'needs_profile' && (
            <form onSubmit={handleCompleteProfile} data-testid="auth-complete-profile">
              <div className="tag">ЗАВЕРШЕНИЕ РЕГИСТРАЦИИ</div>
              <div className="auth-sub">
                Почта: <b>{snap.email}</b>. Выберите уникальный игровой никнейм.
              </div>
              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}
              <label className="auth-field">
                <span>НИКНЕЙМ (3–20 СИМВОЛОВ)</span>
                <input
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="Например: TankCommander"
                  minLength={3}
                  maxLength={20}
                  required
                  disabled={busy}
                />
              </label>
              <button type="submit" className="btn" disabled={busy}>
                {busy ? 'СОХРАНЕНИЕ...' : 'СОЗДАТЬ ПРОФИЛЬ'}
              </button>
              <button type="button" className="btn dim" onClick={handleLogout} disabled={busy}>
                ВЫЙТИ ИЗ АККАУНТА
              </button>
            </form>
          )}

          {snap.status === 'needs_verification' && (
            <form onSubmit={handleVerifyCode} data-testid="auth-verify-panel">
              <div className="tag">ПОДТВЕРЖДЕНИЕ ПОЧТЫ</div>
              <div className="auth-sub">
                Аккаунт: <b>{snap.profile?.nickname || 'Боец'}</b> ({snap.email})
                <br />
                Введите 6-значный код, отправленный на вашу электронную почту. Код действует 10 минут.
              </div>

              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

              <label className="auth-field">
                <span>ШЕСТИЗНАЧНЫЙ КОД ИЗ ПИСЬМА</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="auth-otp-input"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  required
                  disabled={busy}
                  data-testid="input-otp-code"
                />
              </label>

              <button type="submit" className="btn" disabled={busy} data-testid="btn-verify-code">
                {busy ? 'ПРОВЕРКА КОДА...' : 'ПОДТВЕРДИТЬ ПОЧТУ'}
              </button>

              <div className="auth-actions-row">
                <button
                  type="button"
                  className="btn dim"
                  onClick={handleResendCode}
                  disabled={busy || cooldownSec > 0}
                  data-testid="btn-resend-code"
                >
                  {cooldownSec > 0 ? `ПОВТОРНО ЧЕРЕЗ ${cooldownSec} С` : 'ОТПРАВИТЬ КОД ПОВТОРНО'}
                </button>
                <button type="button" className="btn dim" onClick={handleLogout} disabled={busy}>
                  ВЫЙТИ
                </button>
              </div>
            </form>
          )}

          {snap.status === 'unauthenticated' && authMode === 'login' && (
            <form onSubmit={handleLogin} data-testid="auth-login-form">
              <div className="tag">ВХОД В АККАУНТ</div>

              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

              <label className="auth-field">
                <span>ЭЛЕКТРОННАЯ ПОЧТА</span>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="commander@example.com"
                  required
                  disabled={busy}
                  data-testid="login-email"
                />
              </label>

              <label className="auth-field">
                <span>ПАРОЛЬ</span>
                <div className="auth-pass-wrap">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Введите пароль"
                    required
                    disabled={busy}
                    data-testid="login-password"
                  />
                  <button
                    type="button"
                    className="auth-eye-btn"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                  >
                    {showPassword ? 'СКРЫТЬ' : 'ПОКАЗАТЬ'}
                  </button>
                </div>
              </label>

              <button type="submit" className="btn" disabled={busy} data-testid="btn-login-submit">
                {busy ? 'ВХОД...' : 'ВОЙТИ'}
              </button>

              <div className="auth-actions-row">
                <button
                  type="button"
                  className="btn dim"
                  onClick={() => {
                    clearAlerts();
                    setAuthMode('register');
                  }}
                  disabled={busy}
                  data-testid="btn-goto-register"
                >
                  РЕГИСТРАЦИЯ
                </button>
                <button
                  type="button"
                  className="btn dim"
                  onClick={() => {
                    clearAlerts();
                    setAuthMode('reset');
                  }}
                  disabled={busy}
                  data-testid="btn-goto-reset"
                >
                  ЗАБЫЛИ ПАРОЛЬ?
                </button>
              </div>
            </form>
          )}

          {snap.status === 'unauthenticated' && authMode === 'register' && (
            <form onSubmit={handleRegister} data-testid="auth-register-form">
              <div className="tag">РЕГИСТРАЦИЯ ИГРОКА</div>

              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

              <label className="auth-field">
                <span>НИКНЕЙМ (3–20 СИМВОЛОВ)</span>
                <input
                  type="text"
                  autoComplete="username"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="Уникальный игровой ник"
                  minLength={3}
                  maxLength={20}
                  required
                  disabled={busy}
                  data-testid="reg-nickname"
                />
              </label>

              <label className="auth-field">
                <span>ЭЛЕКТРОННАЯ ПОЧТА</span>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="commander@example.com"
                  required
                  disabled={busy}
                  data-testid="reg-email"
                />
              </label>

              <label className="auth-field">
                <span>ПАРОЛЬ (МИНИМУМ 6 СИМВОЛОВ)</span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Придумайте пароль"
                  minLength={6}
                  required
                  disabled={busy}
                  data-testid="reg-password"
                />
              </label>

              <label className="auth-field">
                <span>ПОВТОР ПАРОЛЯ</span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Повторите пароль"
                  minLength={6}
                  required
                  disabled={busy}
                  data-testid="reg-confirm-password"
                />
              </label>

              <button type="submit" className="btn" disabled={busy} data-testid="btn-register-submit">
                {busy ? 'РЕГИСТРАЦИЯ...' : 'СОЗДАТЬ АККАУНТ'}
              </button>

              <button
                type="button"
                className="btn dim"
                onClick={() => {
                  clearAlerts();
                  setAuthMode('login');
                }}
                disabled={busy}
                data-testid="btn-goto-login"
              >
                УЖЕ ЕСТЬ АККАУНТ · ВОЙТИ
              </button>
            </form>
          )}

          {snap.status === 'unauthenticated' && authMode === 'reset' && (
            <form onSubmit={handleResetPassword} data-testid="auth-reset-form">
              <div className="tag">ВОССТАНОВЛЕНИЕ ПАРОЛЯ</div>
              <div className="auth-sub">
                Укажите электронную почту аккаунта. Мы отправим письмо со ссылкой для смены пароля.
              </div>

              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

              <label className="auth-field">
                <span>ЭЛЕКТРОННАЯ ПОЧТА</span>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="commander@example.com"
                  required
                  disabled={busy}
                  data-testid="reset-email"
                />
              </label>

              <button type="submit" className="btn" disabled={busy} data-testid="btn-reset-submit">
                {busy ? 'ОТПРАВКА...' : 'ОТПРАВИТЬ ПИСЬМО'}
              </button>

              <button
                type="button"
                className="btn dim"
                onClick={() => {
                  clearAlerts();
                  setAuthMode('login');
                }}
                disabled={busy}
                data-testid="btn-reset-back"
              >
                НАЗАД КО ВХОДУ
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const profile = snap.profile;
  if (!profile) return null;

  const isPrivileged = profile.role === 'owner' || profile.role === 'admin';
  const allTanks = getAllTanks();

  return (
    <>
      {/* Compact Account Chip in Main Menu */}
      {!inBattle && (
        <div className="account-hud-chip" data-testid="account-chip">
          <div className="account-chip-info">
            <span className="account-chip-nick" data-testid="account-nickname">
              {profile.nickname}
            </span>
            {profile.role !== 'player' && (
              <span className={'account-role-tag role-' + profile.role} data-testid="account-role-badge">
                {formatRoleBadge(profile.role)}
              </span>
            )}
            <span className="account-chip-meta">
              Ур. {profile.level} · {profile.money} сер.
            </span>
          </div>
          <div className="account-chip-actions">
            <button
              type="button"
              className="account-chip-btn"
              onClick={() => {
                clearAlerts();
                setProfileOpen(true);
                setAdminOpen(false);
              }}
              data-testid="btn-open-profile"
            >
              ПРОФИЛЬ
            </button>
            {isPrivileged && (
              <button
                type="button"
                className="account-chip-btn admin"
                onClick={openAdminModal}
                data-testid="btn-open-admin"
              >
                АДМИН
              </button>
            )}
            <button
              type="button"
              className="account-chip-btn logout"
              onClick={handleLogout}
              disabled={busy}
              data-testid="btn-logout-chip"
            >
              ВЫХОД
            </button>
          </div>
        </div>
      )}

      {/* Player Profile Modal */}
      {profileOpen && (
        <div className="auth-gate modal-layer" data-testid="profile-modal">
          <div className="panel auth-panel profile-panel">
            <h2>ПРОФИЛЬ БОЙЦА</h2>
            <div className="tag">
              {profile.nickname} · {formatRoleLabel(profile.role)}
            </div>

            {errorMsg && <div className="auth-alert auth-alert-err">{errorMsg}</div>}
            {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

            <div className="profile-grid">
              <div className="profile-stat">
                <span>ПОЧТА</span>
                <b>{snap.email}</b>
              </div>
              <div className="profile-stat">
                <span>СТАТУС ПОЧТЫ</span>
                <b className="ok-txt">{profile.emailVerified ? 'Подтверждена' : 'Не подтверждена'}</b>
              </div>
              <div className="profile-stat">
                <span>УРОВЕНЬ / ОПЫТ</span>
                <b>Ур. {profile.level} ({profile.xp} XP)</b>
              </div>
              <div className="profile-stat">
                <span>БАЛАНС СЕРЕБРА</span>
                <b className="gold-txt">{profile.money} сер.</b>
              </div>
              <div className="profile-stat">
                <span>ТЕХНИКИ В АНГАРЕ</span>
                <b>{profile.ownedTanks.length} ед.</b>
              </div>
              <div className="profile-stat">
                <span>МАТЧИ / ПОБЕДЫ</span>
                <b>{profile.stats.matches} / {profile.stats.wins}</b>
              </div>
              <div className="profile-stat">
                <span>ФРАГИ / СМЕРТИ</span>
                <b>{profile.stats.kills} / {profile.stats.deaths}</b>
              </div>
              <div className="profile-stat">
                <span>НАНЕСЁННЫЙ УРОН</span>
                <b>{profile.stats.damageDealt}</b>
              </div>
            </div>

            {profile.nickname === 'TheTrueAdmin' && profile.role === 'player' && (
              <div className="owner-claim-box">
                <button
                  type="button"
                  className="btn dim"
                  onClick={() => setOwnerPanelExpanded((v) => !v)}
                >
                  {ownerPanelExpanded ? 'СКРЫТЬ АКТИВАЦИЮ ВЛАДЕЛЬЦА' : 'АКТИВИРОВАТЬ ПРАВА ВЛАДЕЛЬЦА'}
                </button>
                {ownerPanelExpanded && (
                  <form onSubmit={handleClaimOwner} className="owner-claim-form">
                    <label className="auth-field">
                      <span>КЛЮЧ ПЕРВОНАЧАЛЬНОЙ АКТИВАЦИИ (OWNER_BOOTSTRAP_SECRET)</span>
                      <input
                        type="password"
                        value={ownerSecret}
                        onChange={(e) => setOwnerSecret(e.target.value)}
                        placeholder="Введите серверный секретный ключ"
                        required
                        disabled={busy}
                      />
                    </label>
                    <button type="submit" className="btn" disabled={busy}>
                      {busy ? 'ПРОВЕРКА...' : 'ПОДТВЕРДИТЬ ПРАВА ВЛАДЕЛЬЦА'}
                    </button>
                  </form>
                )}
              </div>
            )}

            <div className="foot">
              <button
                type="button"
                className="btn dim"
                onClick={handleLogout}
                disabled={busy}
                data-testid="btn-profile-logout"
              >
                {busy ? 'ВЫХОД...' : 'ВЫЙТИ ИЗ АККАУНТА'}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setProfileOpen(false)}
                data-testid="btn-profile-close"
              >
                ЗАКРЫТЬ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Management Modal */}
      {adminOpen && isPrivileged && (
        <div className="auth-gate modal-layer" data-testid="admin-modal">
          <div className="panel auth-panel admin-panel">
            <h2>ПАНЕЛЬ АДМИНИСТРАТОРА</h2>
            <div className="tag">
              {profile.nickname} · {formatRoleLabel(profile.role)}
            </div>

            <div className="admin-tabs">
              <button
                type="button"
                className={'tab' + (adminTab === 'admins' ? ' on' : '')}
                onClick={() => {
                  setAdminTab('admins');
                  void loadAdmins();
                }}
              >
                СПИСОК АДМИНИСТРАТОРОВ
              </button>
              <button
                type="button"
                className={'tab' + (adminTab === 'commands' ? ' on' : '')}
                onClick={() => setAdminTab('commands')}
              >
                КОМАНДЫ УПРАВЛЕНИЯ
              </button>
            </div>

            {adminMsg && (
              <div
                className={'auth-alert ' + (adminMsg.type === 'ok' ? 'auth-alert-ok' : 'auth-alert-err')}
                role="alert"
              >
                {adminMsg.text}
              </div>
            )}

            {adminTab === 'admins' && (
              <div className="admin-tab-body">
                {profile.role === 'owner' ? (
                  <form onSubmit={handlePromoteAdmin} className="admin-inline-form">
                    <input
                      type="text"
                      value={promoteNickname}
                      onChange={(e) => setPromoteNickname(e.target.value)}
                      placeholder="Никнейм игрока для назначения админом"
                      minLength={3}
                      maxLength={20}
                      required
                      disabled={busy}
                      data-testid="admin-promote-input"
                    />
                    <button type="submit" className="btn" disabled={busy} data-testid="admin-promote-btn">
                      {busy ? '...' : 'НАЗНАЧИТЬ'}
                    </button>
                  </form>
                ) : (
                  <div className="auth-sub">
                    Назначение и снятие администраторов доступно только главному администратору (owner).
                  </div>
                )}

                <div className="admin-list" data-testid="admin-roster-list">
                  {adminsLoading && <div className="auth-sub">Загрузка списка администраторов...</div>}
                  {!adminsLoading && adminsList.length === 0 && (
                    <div className="auth-sub">Список администраторов пуст.</div>
                  )}
                  {!adminsLoading &&
                    adminsList.map((entry) => (
                      <div key={entry.uid} className="admin-row">
                        <div className="admin-row-info">
                          <b>{entry.nickname}</b>
                          <span className={'account-role-tag role-' + entry.role}>
                            {formatRoleBadge(entry.role)}
                          </span>
                          <span className="admin-row-meta">Назначил: {entry.assignedBy || 'system'}</span>
                        </div>
                        {profile.role === 'owner' && entry.role === 'admin' && (
                          <button
                            type="button"
                            className="admin-demote-btn"
                            onClick={() => handleDemoteAdmin(entry.nickname)}
                            disabled={busy}
                          >
                            СНЯТЬ ПРАВА
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              </div>
            )}

            {adminTab === 'commands' && (
              <form onSubmit={handleAdminCommand} className="admin-tab-body">
                <label className="auth-field">
                  <span>НИКНЕЙМ ЦЕЛЕВОГО ИГРОКА</span>
                  <input
                    type="text"
                    value={cmdTargetNick}
                    onChange={(e) => setCmdTargetNick(e.target.value)}
                    placeholder="Введите никнейм игрока"
                    minLength={3}
                    maxLength={20}
                    required
                    disabled={busy}
                  />
                </label>

                <label className="auth-field">
                  <span>АДМИНИСТРАТИВНАЯ КОМАНДА</span>
                  <select
                    value={cmdAction}
                    onChange={(e) => setCmdAction(e.target.value as AdminCmdAction)}
                    disabled={busy}
                  >
                    <option value="lookup_player">Найти профиль игрока</option>
                    <option value="grant_silver">Начислить / списать серебро</option>
                    <option value="set_level">Установить уровень (1–100)</option>
                    <option value="grant_tank">Выдать танк в ангар</option>
                    <option value="reset_stats">Сбросить боевую статистику</option>
                    <option value="set_ban">Блокировка / разблокировка</option>
                  </select>
                </label>

                {cmdAction === 'grant_silver' && (
                  <label className="auth-field">
                    <span>СУММА СЕРЕБРА (МОЖНО ОТРИЦАТЕЛЬНУЮ)</span>
                    <input
                      type="number"
                      value={cmdAmount}
                      onChange={(e) => setCmdAmount(e.target.value)}
                      required
                      disabled={busy}
                    />
                  </label>
                )}

                {cmdAction === 'set_level' && (
                  <label className="auth-field">
                    <span>НОВЫЙ УРОВЕНЬ (1–100)</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={cmdLevel}
                      onChange={(e) => setCmdLevel(e.target.value)}
                      required
                      disabled={busy}
                    />
                  </label>
                )}

                {cmdAction === 'grant_tank' && (
                  <label className="auth-field">
                    <span>ТАНК ДЛЯ ВЫДАЧИ</span>
                    <select value={cmdTankId} onChange={(e) => setCmdTankId(e.target.value)} disabled={busy}>
                      {allTanks.map((tank) => (
                        <option key={tank.id} value={tank.id}>
                          {tank.name} ({tank.id})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {cmdAction === 'set_ban' && (
                  <label className="auth-field">
                    <span>ДЕЙСТВИЕ</span>
                    <select
                      value={cmdBanState}
                      onChange={(e) => setCmdBanState(e.target.value as 'ban' | 'unban')}
                      disabled={busy}
                    >
                      <option value="ban">Заблокировать аккаунт</option>
                      <option value="unban">Разблокировать аккаунт</option>
                    </select>
                  </label>
                )}

                <button type="submit" className="btn" disabled={busy}>
                  {busy ? 'ВЫПОЛНЕНИЕ...' : 'ВЫПОЛНИТЬ КОМАНДУ'}
                </button>

                {cmdTargetResult && (
                  <div className="admin-target-card">
                    <div><b>Никнейм:</b> {cmdTargetResult.nickname} ({cmdTargetResult.role})</div>
                    <div><b>Уровень:</b> {cmdTargetResult.level} · <b>Серебро:</b> {cmdTargetResult.money}</div>
                    <div><b>Почта подтверждена:</b> {cmdTargetResult.emailVerified ? 'Да' : 'Нет'} · <b>Бан:</b> {cmdTargetResult.banned ? 'Да' : 'Нет'}</div>
                    <div><b>Танки ({cmdTargetResult.ownedTanks.length}):</b> {cmdTargetResult.ownedTanks.join(', ')}</div>
                  </div>
                )}
              </form>
            )}

            <div className="foot">
              <button
                type="button"
                className="btn dim"
                onClick={() => setAdminOpen(false)}
                data-testid="btn-admin-close"
              >
                ЗАКРЫТЬ
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
