import { useEffect, useState, type FormEvent } from 'react';
import {
  checkEmailVerificationStatus,
  claimInitialOwner,
  completeMissingProfile,
  deleteUnfinishedAccount,
  demoteAdminByNickname,
  enterGuestMode,
  fetchAdminsList,
  getAccountSnapshot,
  getSavedAccounts,
  initAccountStore,
  loginWithIdentifier,
  logoutAccount,
  promoteAdminByNickname,
  registerAccount,
  removeSavedAccount,
  requestPasswordReset,
  resendVerificationEmail,
  runAdminCommand,
  subscribeAccount,
  type AccountSnapshot,
  type AdminListEntry,
  type AdminTargetSummary,
  type SavedAccountEntry,
} from '../firebase/accountStore';
import { buildPlusAliasEmail, OWNER_DEVELOPER_EMAIL } from '../firebase/accountValidation';
import { getAllTanks } from '../game/tanks';
import { getLanguage, setLanguage, t } from '../game/i18n';
import { onSettings, type SupportedLanguage } from '../game/settings';

type AuthViewMode = 'login' | 'register' | 'reset';
type AdminTab = 'admins' | 'commands';
type AdminCmdAction = 'lookup_player' | 'grant_silver' | 'set_level' | 'grant_tank' | 'reset_stats' | 'set_ban';

function formatRoleLabel(role: string): string {
  if (role === 'owner') return t('authRoleOwnerLabel');
  if (role === 'admin') return t('authRoleAdminLabel');
  return t('authRolePlayerLabel');
}

function formatRoleBadge(role: string): string {
  if (role === 'owner') return t('authRoleOwnerBadge');
  if (role === 'admin') return t('authRoleAdminBadge');
  return t('authRolePlayerBadge');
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
  const [cooldownSec, setCooldownSec] = useState(0);

  // Feedback & loading
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountEntry[]>(() => getSavedAccounts());
  const [usePlusAlias, setUsePlusAlias] = useState(false);

  // Profile & Admin modals
  const [profileOpen, setProfileOpen] = useState(false);
  const [switchTarget, setSwitchTarget] = useState<SavedAccountEntry | null>(null);
  const [switchPassword, setSwitchPassword] = useState('');
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminTab, setAdminTab] = useState<AdminTab>('admins');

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
      setSavedAccounts(getSavedAccounts());
      document.body.dataset.auth = next.status;
      if (next.status === 'authenticated' || next.status === 'guest') {
        setErrorMsg(null);
      }
      if (next.status !== 'authenticated') {
        setProfileOpen(false);
        setSwitchTarget(null);
        setSwitchPassword('');
        setAdminOpen(false);
      }
    });
  }, []);

  useEffect(() => {
    return onSettings((k) => {
      if (k === 'language' || k === '*') setLang(getLanguage());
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
      await loginWithIdentifier(email, password);
      setPassword('');
      setSavedAccounts(getSavedAccounts());
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleGuestEnter = async () => {
    clearAlerts();
    setBusy(true);
    try {
      await enterGuestMode();
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchAccountSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!switchTarget) return;
    clearAlerts();
    setBusy(true);
    try {
      await loginWithIdentifier(switchTarget.email, switchPassword);
      setSwitchTarget(null);
      setSwitchPassword('');
      setProfileOpen(false);
      setSavedAccounts(getSavedAccounts());
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleStartTwinOnSameEmail = async () => {
    const baseEmail = snap.email || '';
    let idx = Math.max(2, savedAccounts.length + 1);
    while (savedAccounts.some((a) => a.email.toLowerCase().includes(`+alt${idx}@`))) {
      idx++;
    }
    const alias = buildPlusAliasEmail(baseEmail, 'alt' + idx);
    clearAlerts();
    setBusy(true);
    try {
      await logoutAccount();
      setProfileOpen(false);
      setAdminOpen(false);
      setAuthMode('register');
      setEmail(alias || baseEmail);
      setNickname('');
      setPassword('');
      setConfirmPassword('');
      setUsePlusAlias(false);
    } finally {
      setBusy(false);
    }
  };

  const handleForgetSavedAccount = (targetUid: string) => {
    const next = removeSavedAccount(targetUid);
    setSavedAccounts(next);
    if (switchTarget?.uid === targetUid) {
      setSwitchTarget(null);
      setSwitchPassword('');
    }
  };

  const effectiveRegEmail = usePlusAlias ? buildPlusAliasEmail(email, nickname || 'alt') || email : email;

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      const res = await registerAccount({
        nickname,
        email: effectiveRegEmail,
        password,
        confirmPassword,
      });
      setPassword('');
      setConfirmPassword('');
      setUsePlusAlias(false);
      setSavedAccounts(getSavedAccounts());
      if (res.verificationEmailSent) {
        setCooldownSec(60);
        setSuccessMsg(t('authMsgRegCreatedSent'));
      } else {
        setErrorMsg(res.warning || t('authMsgRegCreatedFail'));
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
        setSuccessMsg(t('authMsgProfileCreatedSent'));
      } else {
        setErrorMsg(res.warning || t('authMsgProfileCreated'));
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteUnfinished = async () => {
    clearAlerts();
    setBusy(true);
    try {
      await deleteUnfinishedAccount();
      setSavedAccounts(getSavedAccounts());
      setAuthMode('register');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCheckVerification = async () => {
    clearAlerts();
    setBusy(true);
    try {
      const res = await checkEmailVerificationStatus();
      if (res.verified) {
        setSuccessMsg(t('authMsgEmailVerifiedOk'));
      } else {
        setErrorMsg(t('authMsgEmailNotVerifiedYet'));
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleResendEmail = async () => {
    if (cooldownSec > 0 || busy) return;
    clearAlerts();
    setBusy(true);
    try {
      const res = await resendVerificationEmail();
      setCooldownSec(res.cooldownSeconds);
      setSuccessMsg(t('authMsgResent'));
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
      setSuccessMsg(t('authMsgResetSent'));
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
      setAdminMsg({ type: 'ok', text: t('authMsgAdminPromoted', { nick: res.nickname }) });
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
      setAdminMsg({ type: 'ok', text: t('authMsgAdminDemoted', { nick: res.nickname }) });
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
      setAdminMsg({ type: 'ok', text: t('authMsgCmdDone', { nick: target.nickname }) });
    } catch (err) {
      setAdminMsg({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleClaimOwner = async () => {
    clearAlerts();
    setBusy(true);
    try {
      const res = await claimInitialOwner();
      setSuccessMsg(t('authMsgOwnerClaimed', { role: res.role }));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // 1. Unauthenticated / Verification / Loading gate (Guest skips gate and plays offline)
  if (snap.status !== 'authenticated' && snap.status !== 'guest') {
    return (
      <div className="auth-gate" data-testid="auth-gate">
        <div className="panel auth-panel" data-testid="auth-panel">
          <div className="auth-lang-bar" role="group" aria-label={t('authLangAria')}>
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
              <div className="tag">{t('authTagLoading')}</div>
              <div className="auth-spinner" aria-hidden="true" />
              <div className="auth-sub">{t('authSubLoading')}</div>
            </div>
          )}

          {snap.status === 'banned' && (
            <div data-testid="auth-banned">
              <div className="tag">{t('authTagBanned')}</div>
              <div className="auth-alert auth-alert-err">
                {t('authBannedText', { user: snap.profile?.nickname || snap.email })}
              </div>
              <button type="button" className="btn dim" onClick={handleLogout} disabled={busy}>
                {busy ? t('authLoggingOut') : t('authBtnLogoutFull')}
              </button>
            </div>
          )}

          {snap.status === 'needs_profile' && (
            <form onSubmit={handleCompleteProfile} data-testid="auth-complete-profile">
              <div className="tag">{t('authTagCompleteProfile')}</div>
              <div className="auth-sub">
                {t('authCompleteProfileSub', { email: snap.email })}
              </div>
              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}
              <label className="auth-field">
                <span>{t('authFieldNick')}</span>
                <input
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder={t('authNickExample')}
                  minLength={3}
                  maxLength={20}
                  required
                  disabled={busy}
                />
              </label>
              <button type="submit" className="btn" disabled={busy}>
                {busy ? t('authSaving') : t('authBtnCreateProfile')}
              </button>
              <div className="auth-actions-row">
                <button
                  type="button"
                  className="btn dim"
                  onClick={handleDeleteUnfinished}
                  disabled={busy}
                  data-testid="btn-delete-unfinished"
                >
                  {t('authBtnDeleteUnfinished')}
                </button>
                <button type="button" className="btn dim" onClick={handleLogout} disabled={busy}>
                  {t('authBtnLogoutShort')}
                </button>
              </div>
            </form>
          )}

          {snap.status === 'needs_verification' && (
            <div data-testid="auth-verify-panel">
              <div className="tag">{t('authTagVerify')}</div>
              <div className="auth-sub">
                {t('authVerifyAccount', { nick: snap.profile?.nickname || t('authDefaultFighter'), email: snap.email })}
                <br />
                {t('authVerifyBody')}
              </div>

              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

              <button
                type="button"
                className="btn"
                onClick={handleCheckVerification}
                disabled={busy}
                data-testid="btn-check-verification"
              >
                {busy ? t('authChecking') : t('authBtnCheckVerify')}
              </button>

              <div className="auth-actions-row">
                <button
                  type="button"
                  className="btn dim"
                  onClick={handleResendEmail}
                  disabled={busy || cooldownSec > 0}
                  data-testid="btn-resend-email"
                >
                  {cooldownSec > 0 ? t('authResendCooldown', { sec: cooldownSec }) : t('authBtnResend')}
                </button>
                <button type="button" className="btn dim" onClick={handleLogout} disabled={busy}>
                  {t('authBtnLogoutShort')}
                </button>
              </div>
            </div>
          )}

          {snap.status === 'unauthenticated' && authMode === 'login' && (
            <form onSubmit={handleLogin} data-testid="auth-login-form">
              <div className="tag">{t('authTagLogin')}</div>

              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

              {savedAccounts.length > 0 && (
                <div className="auth-saved-box" data-testid="auth-saved-list">
                  <div className="auth-saved-label">{t('authSavedAccountsTitle')}</div>
                  <div className="auth-saved-chips">
                    {savedAccounts.map((acc) => {
                      const selected =
                        email.trim().toLowerCase() === acc.nicknameLower ||
                        email.trim().toLowerCase() === acc.email.toLowerCase();
                      return (
                        <div key={acc.uid} className={'auth-saved-chip' + (selected ? ' on' : '')}>
                          <button
                            type="button"
                            className="auth-saved-pick"
                            onClick={() => {
                              clearAlerts();
                              setEmail(acc.nickname);
                            }}
                            disabled={busy}
                            data-testid={`saved-acc-${acc.nicknameLower}`}
                          >
                            <b>{acc.nickname}</b>
                            <span>{acc.email}</span>
                          </button>
                          <button
                            type="button"
                            className="auth-saved-del"
                            aria-label={t('netBtnRemove')}
                            onClick={() => handleForgetSavedAccount(acc.uid)}
                            disabled={busy}
                          >
                            ✕
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className="auth-field">
                <span>{t('authFieldLoginId')}</span>
                <input
                  type="text"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('authLoginIdPlaceholder')}
                  required
                  disabled={busy}
                  data-testid="login-email"
                />
              </label>

              <label className="auth-field">
                <span>{t('authFieldPassword')}</span>
                <div className="auth-pass-wrap">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('authPassPlaceholder')}
                    required
                    disabled={busy}
                    data-testid="login-password"
                  />
                  <button
                    type="button"
                    className="auth-eye-btn"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t('authPassHideAria') : t('authPassShowAria')}
                  >
                    {showPassword ? t('authPassHideBtn') : t('authPassShowBtn')}
                  </button>
                </div>
              </label>

              <button type="submit" className="btn" disabled={busy} data-testid="btn-login-submit">
                {busy ? t('authLoggingIn') : t('authBtnLogin')}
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
                  {t('authBtnGotoRegister')}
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
                  {t('authBtnForgotPass')}
                </button>
              </div>

              <div className="auth-guest-divider">
                <button
                  type="button"
                  className="btn dim auth-guest-btn"
                  onClick={handleGuestEnter}
                  disabled={busy}
                  data-testid="btn-guest-login"
                >
                  {t('authBtnGuestLogin')}
                </button>
                <div className="auth-guest-note">{t('authGuestLoginHint')}</div>
              </div>
            </form>
          )}

          {snap.status === 'unauthenticated' && authMode === 'register' && (
            <form onSubmit={handleRegister} data-testid="auth-register-form">
              <div className="tag">{t('authTagRegister')}</div>

              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

              <label className="auth-field">
                <span>{t('authFieldNick')}</span>
                <input
                  type="text"
                  autoComplete="username"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder={t('authRegNickPlaceholder')}
                  minLength={3}
                  maxLength={20}
                  required
                  disabled={busy}
                  data-testid="reg-nickname"
                />
              </label>

              <label className="auth-field">
                <span>{t('authFieldEmail')}</span>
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

              <label className="auth-alias-check">
                <input
                  type="checkbox"
                  checked={usePlusAlias}
                  onChange={(e) => setUsePlusAlias(e.target.checked)}
                  disabled={busy}
                  data-testid="reg-plus-alias"
                />
                <span>{t('authRegPlusAliasToggle')}</span>
              </label>
              {usePlusAlias && email.includes('@') && (
                <div className="auth-alias-preview">
                  {t('authRegPlusAliasPreview', { email: effectiveRegEmail })}
                </div>
              )}

              <label className="auth-field">
                <span>{t('authRegPassLabel')}</span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('authRegPassPlaceholder')}
                  minLength={6}
                  required
                  disabled={busy}
                  data-testid="reg-password"
                />
              </label>

              <label className="auth-field">
                <span>{t('authRegConfirmLabel')}</span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t('authRegConfirmPlaceholder')}
                  minLength={6}
                  required
                  disabled={busy}
                  data-testid="reg-confirm-password"
                />
              </label>

              <button type="submit" className="btn" disabled={busy} data-testid="btn-register-submit">
                {busy ? t('authRegistering') : t('authBtnCreateAccount')}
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
                {t('authBtnHaveAccount')}
              </button>
            </form>
          )}

          {snap.status === 'unauthenticated' && authMode === 'reset' && (
            <form onSubmit={handleResetPassword} data-testid="auth-reset-form">
              <div className="tag">{t('authTagReset')}</div>
              <div className="auth-sub">
                {t('authResetSub')}
              </div>

              {errorMsg && <div className="auth-alert auth-alert-err" role="alert">{errorMsg}</div>}
              {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

              <label className="auth-field">
                <span>{t('authFieldEmail')}</span>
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
                {busy ? t('authSending') : t('authBtnSendEmail')}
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
                {t('authBtnBackToLogin')}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  if (snap.status === 'guest') {
    return (
      <>
        {!inBattle && (
          <div className="account-hud-chip guest" data-testid="guest-chip">
            <div className="account-chip-info">
              <span className="account-chip-nick" data-testid="guest-nickname">
                {t('authGuestTitle')}
              </span>
              <span className="account-role-tag role-guest">
                {t('authGuestNoSaveBadge')}
              </span>
            </div>
            <div className="account-chip-actions">
              <button
                type="button"
                className="account-chip-btn"
                onClick={handleLogout}
                disabled={busy}
                data-testid="btn-guest-signin"
              >
                {t('authGuestSignInBtn')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  const profile = snap.profile;
  if (!profile) return null;

  const isPrivileged = profile.role === 'owner' || profile.role === 'admin';
  const canClaimOwner =
    profile.role === 'player' &&
    profile.emailVerified &&
    snap.email.trim().toLowerCase() === OWNER_DEVELOPER_EMAIL;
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
              {t('authChipMeta', { lvl: profile.level, money: profile.money })}
            </span>
          </div>
          <div className="account-chip-actions">
            <button
              type="button"
              className="account-chip-btn"
              onClick={() => {
                clearAlerts();
                setSavedAccounts(getSavedAccounts());
                setSwitchTarget(null);
                setSwitchPassword('');
                setProfileOpen(true);
                setAdminOpen(false);
              }}
              data-testid="btn-open-profile"
            >
              {t('authChipProfile')}
            </button>
            {isPrivileged && (
              <button
                type="button"
                className="account-chip-btn admin"
                onClick={openAdminModal}
                data-testid="btn-open-admin"
              >
                {t('authChipAdmin')}
              </button>
            )}
            <button
              type="button"
              className="account-chip-btn logout"
              onClick={handleLogout}
              disabled={busy}
              data-testid="btn-logout-chip"
            >
              {t('authChipLogout')}
            </button>
          </div>
        </div>
      )}

      {/* Player Profile Modal */}
      {profileOpen && (
        <div className="auth-gate modal-layer" data-testid="profile-modal">
          <div className="panel auth-panel profile-panel">
            <h2>{t('authProfileTitle')}</h2>
            <div className="tag">
              {profile.nickname} · {formatRoleLabel(profile.role)}
            </div>

            {errorMsg && <div className="auth-alert auth-alert-err">{errorMsg}</div>}
            {successMsg && <div className="auth-alert auth-alert-ok">{successMsg}</div>}

            <div className="profile-grid">
              <div className="profile-stat">
                <span>{t('authStatEmail')}</span>
                <b>{snap.email}</b>
              </div>
              <div className="profile-stat">
                <span>{t('authStatEmailStatus')}</span>
                <b className="ok-txt">{profile.emailVerified ? t('authEmailVerifiedYes') : t('authEmailVerifiedNo')}</b>
              </div>
              <div className="profile-stat">
                <span>{t('authStatLevelXp')}</span>
                <b>{t('authLevelXpVal', { lvl: profile.level, xp: profile.xp })}</b>
              </div>
              <div className="profile-stat">
                <span>{t('authStatSilver')}</span>
                <b className="gold-txt">{t('authSilverVal', { n: profile.money })}</b>
              </div>
              <div className="profile-stat">
                <span>{t('authStatTanks')}</span>
                <b>{t('authTanksCountVal', { n: profile.ownedTanks.length })}</b>
              </div>
              <div className="profile-stat">
                <span>{t('authStatMatchesWins')}</span>
                <b>{profile.stats.matches} / {profile.stats.wins}</b>
              </div>
              <div className="profile-stat">
                <span>{t('authStatKillsDeaths')}</span>
                <b>{profile.stats.kills} / {profile.stats.deaths}</b>
              </div>
              <div className="profile-stat">
                <span>{t('authStatDamage')}</span>
                <b>{profile.stats.damageDealt}</b>
              </div>
            </div>

            <div className="profile-switcher-box" data-testid="profile-account-switcher">
              <div className="profile-switcher-head">{t('authSwitchSectionTitle')}</div>
              <div className="profile-switcher-list">
                {savedAccounts.map((acc) => {
                  const isCurrent = acc.uid === profile.uid;
                  const isPicking = switchTarget?.uid === acc.uid;
                  return (
                    <div key={acc.uid} className={'profile-switcher-row' + (isCurrent ? ' current' : '')}>
                      <div className="profile-switcher-info">
                        <b>{acc.nickname}</b>
                        <span>{acc.email}</span>
                      </div>
                      <div className="profile-switcher-actions">
                        {isCurrent ? (
                          <span className="profile-current-tag">{t('authSwitchActiveBadge')}</span>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="account-chip-btn"
                              onClick={() => {
                                clearAlerts();
                                setSwitchTarget(isPicking ? null : acc);
                                setSwitchPassword('');
                              }}
                              disabled={busy}
                              data-testid={`btn-switch-acc-${acc.nicknameLower}`}
                            >
                              {t('authSwitchBtn')}
                            </button>
                            <button
                              type="button"
                              className="auth-saved-del"
                              onClick={() => handleForgetSavedAccount(acc.uid)}
                              disabled={busy}
                              aria-label={t('netBtnRemove')}
                            >
                              ✕
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {switchTarget && (
                <form onSubmit={handleSwitchAccountSubmit} className="profile-switch-form" data-testid="profile-switch-form">
                  <div className="auth-sub" style={{ textAlign: 'left', marginBottom: 6 }}>
                    {t('authSwitchEnterPassFor', { nick: switchTarget.nickname })}
                  </div>
                  <div className="admin-inline-form">
                    <input
                      type="password"
                      value={switchPassword}
                      onChange={(e) => setSwitchPassword(e.target.value)}
                      placeholder={t('authPassPlaceholder')}
                      required
                      disabled={busy}
                      data-testid="switch-account-password"
                    />
                    <button type="submit" className="btn" disabled={busy} data-testid="btn-confirm-switch">
                      {busy ? t('authLoggingIn') : t('authBtnLogin')}
                    </button>
                  </div>
                </form>
              )}

              <div className="auth-actions-row">
                <button
                  type="button"
                  className="btn dim"
                  onClick={handleStartTwinOnSameEmail}
                  disabled={busy}
                  data-testid="btn-create-twin-account"
                >
                  {t('authCreateTwinBtn')}
                </button>
                <button
                  type="button"
                  className="btn dim"
                  onClick={handleLogout}
                  disabled={busy}
                  data-testid="btn-add-other-account"
                >
                  {t('authAddOtherBtn')}
                </button>
              </div>
            </div>

            {canClaimOwner && (
              <div className="owner-claim-box">
                <button
                  type="button"
                  className="btn"
                  onClick={handleClaimOwner}
                  disabled={busy}
                  data-testid="btn-claim-owner"
                >
                  {busy ? t('authActivating') : t('authBtnClaimOwner')}
                </button>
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
                {busy ? t('authLoggingOut') : t('authBtnLogoutFull')}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setProfileOpen(false)}
                data-testid="btn-profile-close"
              >
                {t('btnClose')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Management Modal */}
      {adminOpen && isPrivileged && (
        <div className="auth-gate modal-layer" data-testid="admin-modal">
          <div className="panel auth-panel admin-panel">
            <h2>{t('authAdminTitle')}</h2>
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
                {t('authAdminTabAdmins')}
              </button>
              <button
                type="button"
                className={'tab' + (adminTab === 'commands' ? ' on' : '')}
                onClick={() => setAdminTab('commands')}
              >
                {t('authAdminTabCmds')}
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
                      placeholder={t('authAdminPromotePlaceholder')}
                      minLength={3}
                      maxLength={20}
                      required
                      disabled={busy}
                      data-testid="admin-promote-input"
                    />
                    <button type="submit" className="btn" disabled={busy} data-testid="admin-promote-btn">
                      {busy ? '...' : t('authAdminBtnPromote')}
                    </button>
                  </form>
                ) : (
                  <div className="auth-sub">
                    {t('authAdminOnlyOwnerHint')}
                  </div>
                )}

                <div className="admin-list" data-testid="admin-roster-list">
                  {adminsLoading && <div className="auth-sub">{t('authAdminLoading')}</div>}
                  {!adminsLoading && adminsList.length === 0 && (
                    <div className="auth-sub">{t('authAdminEmpty')}</div>
                  )}
                  {!adminsLoading &&
                    adminsList.map((entry) => (
                      <div key={entry.uid} className="admin-row">
                        <div className="admin-row-info">
                          <b>{entry.nickname}</b>
                          <span className={'account-role-tag role-' + entry.role}>
                            {formatRoleBadge(entry.role)}
                          </span>
                          <span className="admin-row-meta">{t('authAdminAssignedBy', { by: entry.assignedBy || 'system' })}</span>
                        </div>
                        {profile.role === 'owner' && entry.role === 'admin' && (
                          <button
                            type="button"
                            className="admin-demote-btn"
                            onClick={() => handleDemoteAdmin(entry.nickname)}
                            disabled={busy}
                          >
                            {t('authAdminBtnDemote')}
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
                  <span>{t('authCmdTargetNick')}</span>
                  <input
                    type="text"
                    value={cmdTargetNick}
                    onChange={(e) => setCmdTargetNick(e.target.value)}
                    placeholder={t('authCmdTargetPlaceholder')}
                    minLength={3}
                    maxLength={20}
                    required
                    disabled={busy}
                  />
                </label>

                <label className="auth-field">
                  <span>{t('authCmdLabel')}</span>
                  <select
                    value={cmdAction}
                    onChange={(e) => setCmdAction(e.target.value as AdminCmdAction)}
                    disabled={busy}
                  >
                    <option value="lookup_player">{t('authCmdOptLookup')}</option>
                    <option value="grant_silver">{t('authCmdOptSilver')}</option>
                    <option value="set_level">{t('authCmdOptLevel')}</option>
                    <option value="grant_tank">{t('authCmdOptTank')}</option>
                    <option value="reset_stats">{t('authCmdOptResetStats')}</option>
                    <option value="set_ban">{t('authCmdOptBan')}</option>
                  </select>
                </label>

                {cmdAction === 'grant_silver' && (
                  <label className="auth-field">
                    <span>{t('authCmdSilverAmount')}</span>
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
                    <span>{t('authCmdNewLevel')}</span>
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
                    <span>{t('authCmdGrantTank')}</span>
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
                    <span>{t('authCmdAction')}</span>
                    <select
                      value={cmdBanState}
                      onChange={(e) => setCmdBanState(e.target.value as 'ban' | 'unban')}
                      disabled={busy}
                    >
                      <option value="ban">{t('authCmdBanOpt')}</option>
                      <option value="unban">{t('authCmdUnbanOpt')}</option>
                    </select>
                  </label>
                )}

                <button type="submit" className="btn" disabled={busy}>
                  {busy ? t('authCmdExecuting') : t('authCmdBtnExecute')}
                </button>

                {cmdTargetResult && (
                  <div className="admin-target-card">
                    <div><b>{t('authTargetNick')}</b> {cmdTargetResult.nickname} ({cmdTargetResult.role})</div>
                    <div><b>{t('authTargetLevel')}</b> {cmdTargetResult.level} · <b>{t('authTargetSilver')}</b> {cmdTargetResult.money}</div>
                    <div><b>{t('authTargetEmailVer')}</b> {cmdTargetResult.emailVerified ? t('authYes') : t('authNo')} · <b>{t('authTargetBan')}</b> {cmdTargetResult.banned ? t('authYes') : t('authNo')}</div>
                    <div><b>{t('authTargetTanks', { n: cmdTargetResult.ownedTanks.length })}</b> {cmdTargetResult.ownedTanks.join(', ')}</div>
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
                {t('btnClose')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
