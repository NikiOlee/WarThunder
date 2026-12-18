import { useEffect, useState, type FormEvent } from 'react';
import {
  checkEmailVerificationStatus,
  claimInitialOwner,
  completeMissingProfile,
  deleteUnfinishedAccount,
  enterGuestMode,
  getAccountSnapshot,
  getSavedAccounts,
  initAccountStore,
  isProfileMutedNow,
  loginWithIdentifier,
  logoutAccount,
  registerAccount,
  removeSavedAccount,
  requestPasswordReset,
  resendVerificationEmail,
  subscribeAccount,
  type AccountSnapshot,
  type SavedAccountEntry,
} from '../firebase/accountStore';
import { buildPlusAliasEmail, OWNER_DEVELOPER_UID } from '../firebase/accountValidation';
import {
  getIpBanSnapshot,
  initIpBanMonitor,
  refreshCurrentIpBan,
  subscribeCurrentIpBan,
  type CurrentIpBanSnapshot,
} from '../firebase/ipBanStore';
import { getRoleRank, type ModerationTabId } from '../firebase/roles';
import { getLanguage, setLanguage, t } from '../game/i18n';
import { onSettings, settings, type SupportedLanguage } from '../game/settings';
import { ModerationCenterOverlay } from './ModerationCenterOverlay';
import { formatRoleBadge, formatRoleLabel, roleTagStyle } from './roleFormat';

type AuthViewMode = 'login' | 'register' | 'reset';

export function AccountOverlay() {
  const [snap, setSnap] = useState<AccountSnapshot>(() => getAccountSnapshot());
  const [authMode, setAuthMode] = useState<AuthViewMode>(() =>
    getSavedAccounts().length > 0 ? 'login' : 'register',
  );
  const [lang, setLang] = useState<SupportedLanguage>(() => getLanguage());
  const [languageChosen, setLanguageChosen] = useState<boolean>(() => settings.languageChosen);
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

  // Profile & Moderation Center modals
  const [profileOpen, setProfileOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [switchTarget, setSwitchTarget] = useState<SavedAccountEntry | null>(null);
  const [switchPassword, setSwitchPassword] = useState('');
  const [modOpen, setModOpen] = useState(false);
  const [modTab, setModTab] = useState<ModerationTabId>('contests');
  const [ipBan, setIpBan] = useState<CurrentIpBanSnapshot>(() => getIpBanSnapshot());

  useEffect(() => {
    initAccountStore();
    initIpBanMonitor();
    const unsubIp = subscribeCurrentIpBan((nextIp) => {
      setIpBan(nextIp);
      if (nextIp.active) {
        setProfileOpen(false);
        setRulesOpen(false);
        setModOpen(false);
        document.body.dataset.auth = 'ip_banned';
      }
    });
    const unsubAcc = subscribeAccount((next) => {
      setSnap(next);
      setSavedAccounts(getSavedAccounts());
      document.body.dataset.auth = getIpBanSnapshot().active ? 'ip_banned' : next.status;
      if (next.status === 'authenticated' || next.status === 'guest') {
        setErrorMsg(null);
      }
      if (next.status !== 'authenticated') {
        setProfileOpen(false);
        setSwitchTarget(null);
        setSwitchPassword('');
        setModOpen(false);
        if (next.status !== 'guest') {
          setRulesOpen(false);
        }
      }
    });
    return () => {
      unsubIp();
      unsubAcc();
    };
  }, []);

  useEffect(() => {
    return onSettings((k) => {
      if (k === 'language' || k === '*') setLang(getLanguage());
      if (k === 'languageChosen' || k === '*') setLanguageChosen(settings.languageChosen);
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
      if (!isMenuShowcase) {
        setProfileOpen(false);
        setRulesOpen(false);
        setModOpen(false);
      }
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
    } catch (err) {
      setErrorMsg((err as Error).message);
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
      setModOpen(false);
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
      setModOpen(false);
      setAuthMode('login');
    } finally {
      setBusy(false);
    }
  };

  const openModerationCenter = (tab: ModerationTabId) => {
    setModTab(tab);
    setModOpen(true);
    setProfileOpen(false);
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

  const handleRecheckIpBan = async () => {
    clearAlerts();
    setBusy(true);
    try {
      await refreshCurrentIpBan();
    } finally {
      setBusy(false);
    }
  };

  if (ipBan.active) {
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

          <div data-testid="auth-ip-banned">
            <div className="tag">{t('authTagIpBanned')}</div>
            <div className="auth-alert auth-alert-err" role="alert">
              {t('authIpBannedText', { reason: ipBan.reason || '-' })}
            </div>
            <div className="auth-sub">
              {ipBan.permanent
                ? t('ipBanPermanentLabel')
                : t('ipBanUntilLabel', {
                    date: ipBan.expiresAtMs ? new Date(ipBan.expiresAtMs).toLocaleString() : '-',
                  })}
              {ipBan.maskedIp ? ` · ${ipBan.maskedIp}` : ''}
            </div>
            <div className="auth-actions-row">
              <button
                type="button"
                className="btn"
                onClick={handleRecheckIpBan}
                disabled={busy || ipBan.checking}
                data-testid="btn-recheck-ip-ban"
              >
                {busy || ipBan.checking ? t('authChecking') : t('ipBanRecheckBtn')}
              </button>
              {snap.user && (
                <button type="button" className="btn dim" onClick={handleLogout} disabled={busy}>
                  {busy ? t('authLoggingOut') : t('authBtnLogoutShort')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 1. Unauthenticated / Verification / Loading gate (wait until Step 1 language choice completes)
  if (snap.status !== 'authenticated' && snap.status !== 'guest') {
    if (!languageChosen) {
      return null;
    }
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

  const rulesModal =
    rulesOpen && !inBattle ? (
      <div className="auth-gate modal-layer" data-testid="rules-modal">
        <div className="panel auth-panel rules-modal-panel">
          <h2>{t('rulesTitle')}</h2>
          <div className="tag">{t('rulesModalTag')}</div>
          <div className="rules-scroll-box rules-modal-scroll" tabIndex={0}>
            <div className="rules-sec-title">{t('rulesSecChat')}</div>
            <div className="rules-sec-body">{t('rulesChatBody')}</div>
            <div className="rules-sec-title">{t('rulesSecStrict')}</div>
            <div className="rules-sec-body">{t('rulesStrictBody')}</div>
            <div className="rules-sec-title">{t('rulesSecFairPlay')}</div>
            <div className="rules-sec-body">{t('rulesFairPlayBody')}</div>
            <div className="rules-outro">{t('rulesOutro')}</div>
          </div>
          <div className="foot">
            <button
              type="button"
              className="btn"
              onClick={() => setRulesOpen(false)}
              data-testid="btn-rules-modal-close"
            >
              {t('btnClose')}
            </button>
          </div>
        </div>
      </div>
    ) : null;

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
                onClick={() => {
                  clearAlerts();
                  setProfileOpen(false);
                  setModOpen(false);
                  setRulesOpen(true);
                }}
                data-testid="btn-open-rules"
              >
                {t('authChipRules')}
              </button>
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
        {rulesModal}
      </>
    );
  }

  const profile = snap.profile;
  if (!profile) return null;

  const isModAccess = getRoleRank(profile.role) >= 5;
  const mutedNow = isProfileMutedNow(profile);
  const canClaimOwner =
    profile.role === 'player' &&
    profile.emailVerified &&
    (snap.user?.uid === OWNER_DEVELOPER_UID || profile.uid === OWNER_DEVELOPER_UID);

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
              <span
                className="account-role-tag"
                style={roleTagStyle(profile.role)}
                data-testid="account-role-badge"
              >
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
                setRulesOpen(false);
                setModOpen(false);
              }}
              data-testid="btn-open-profile"
            >
              {t('authChipProfile')}
            </button>
            <button
              type="button"
              className="account-chip-btn"
              onClick={() => {
                setRulesOpen(false);
                openModerationCenter('contests');
              }}
              data-testid="btn-open-center"
            >
              {t('authChipCenter')}
            </button>
            {isModAccess && (
              <button
                type="button"
                className="account-chip-btn admin"
                onClick={() => {
                  setRulesOpen(false);
                  openModerationCenter('moderation');
                }}
                data-testid="btn-open-admin"
              >
                {t('authChipAdmin')}
              </button>
            )}
            <button
              type="button"
              className="account-chip-btn"
              onClick={() => {
                clearAlerts();
                setProfileOpen(false);
                setModOpen(false);
                setRulesOpen(true);
              }}
              data-testid="btn-open-rules"
            >
              {t('authChipRules')}
            </button>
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
            <div className="mod-header-sub" style={{ justifyContent: 'center', marginBottom: 14 }}>
              <span>{profile.nickname}</span>
              <span className="account-role-tag" style={roleTagStyle(profile.role)}>
                {formatRoleLabel(profile.role)}
              </span>
            </div>

            {mutedNow && (
              <div className="auth-alert auth-alert-err">
                <b>{t('modProfileMutedTitle')}:</b>{' '}
                {profile.mutedPermanent
                  ? t('modMutePerm')
                  : new Date(profile.mutedUntilMs).toLocaleString()}
                {profile.muteReason ? ` — ${profile.muteReason}` : ''}
              </div>
            )}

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

      {rulesModal}

      <ModerationCenterOverlay
        open={modOpen}
        initialTab={modTab}
        profile={profile}
        onClose={() => setModOpen(false)}
      />
    </>
  );
}
