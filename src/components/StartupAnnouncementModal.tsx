import { useEffect, useRef, useState } from 'react';
import { subscribeAccount, type AccountSnapshot } from '../firebase/accountStore';
import {
  fetchUnseenAnnouncements,
  markAnnouncementSeen,
  type AnnouncementItem,
} from '../firebase/moderationStore';
import { t } from '../game/i18n';
import { formatRoleBadge, roleTagStyle } from './roleFormat';

export function StartupAnnouncementModal() {
  const [snap, setSnap] = useState<AccountSnapshot | null>(null);
  const [inBattle, setInBattle] = useState(false);
  const [queue, setQueue] = useState<AnnouncementItem[]>([]);
  const [busy, setBusy] = useState(false);
  const checkedUidRef = useRef<string | null>(null);

  useEffect(() => {
    return subscribeAccount((next) => {
      setSnap(next);
      if (next.status !== 'authenticated' || !next.profile) {
        checkedUidRef.current = null;
        setQueue([]);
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
    const uid = snap?.status === 'authenticated' ? snap.profile?.uid || null : null;
    if (!uid || inBattle) return;
    if (checkedUidRef.current === uid) return;
    checkedUidRef.current = uid;

    let cancelled = false;
    void fetchUnseenAnnouncements(uid)
      .then((items) => {
        if (!cancelled && items.length > 0) {
          setQueue(items);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [snap, inBattle]);

  if (!snap || snap.status !== 'authenticated' || !snap.profile || inBattle || queue.length === 0) {
    return null;
  }

  const current = queue[0];
  const uid = snap.profile.uid;

  const handleDismiss = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await markAnnouncementSeen(uid, current.id);
    } catch {
      // Non-fatal: still dismiss modal locally if persistence fails
    } finally {
      setQueue((prev) => prev.slice(1));
      setBusy(false);
    }
  };

  return (
    <div className="auth-gate modal-layer" data-testid="startup-announcement-modal">
      <div className="panel auth-panel mod-ann-panel">
        <div className="mod-ann-top">
          <div className="tag" style={{ marginBottom: 0 }}>{t('annModalTag')}</div>
          {queue.length > 1 && (
            <span className="mod-ann-counter">1 / {queue.length}</span>
          )}
        </div>
        <h2 className="mod-ann-title">{current.title}</h2>
        <div className="mod-ann-meta">
          <span>{current.authorNick}</span>
          <span className="account-role-tag" style={roleTagStyle(current.authorRole)}>
            {formatRoleBadge(current.authorRole)}
          </span>
        </div>
        <div className="mod-ann-body">{current.body}</div>
        <div className="foot">
          <button
            type="button"
            className="btn"
            onClick={handleDismiss}
            disabled={busy}
            data-testid="btn-ann-dismiss"
          >
            {busy ? t('authSaving') : t('annBtnGotIt')}
          </button>
        </div>
      </div>
    </div>
  );
}
