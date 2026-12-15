import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './client';
import { normalizeNickname, validateNickname } from './accountValidation';
import {
  canAssignTaskTo,
  canCreateAnnouncement,
  canCreateContest,
  canReviewApplications,
  canReviewHighReports,
  canReviewStandardReports,
  canReviewTesterReports,
  canSubmitTesterReport,
  canViewAllAuditLogs,
  getRoleRank,
  hasPriorityReports,
  normalizeRole,
  type AccountRole,
} from './roles';
import { t } from '../game/i18n';

export type ReportCategory = 'player_abuse' | 'cheat' | 'staff_abuse' | 'other';
export type ReportStatus = 'open' | 'in_review' | 'resolved' | 'rejected';
export type ReportPriority = 'normal' | 'high';
export type ReportEscalation = 'moderation' | 'high_command';

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  authorUid: string;
  authorNick: string;
  authorRole: AccountRole;
  active: boolean;
  createdAtMs: number;
}

export interface ReportItem {
  id: string;
  reporterUid: string;
  reporterNick: string;
  reporterRole: AccountRole;
  targetNick: string;
  targetRole: AccountRole;
  category: ReportCategory;
  description: string;
  priority: ReportPriority;
  escalationLevel: ReportEscalation;
  status: ReportStatus;
  handledByUid?: string;
  handledByNick?: string;
  resolutionNote?: string;
  createdAtMs: number;
}

export type TesterVerdict = 'bug' | 'op_imba' | 'weak' | 'balanced';
export type TesterReportStatus = 'open' | 'confirmed' | 'fixed' | 'closed';

export interface TesterReportItem {
  id: string;
  authorUid: string;
  authorNick: string;
  tankId: string;
  verdict: TesterVerdict;
  title: string;
  description: string;
  status: TesterReportStatus;
  reviewedByNick?: string;
  reviewNote?: string;
  createdAtMs: number;
}

export type StaffTaskStatus = 'pending' | 'in_progress' | 'done' | 'cancelled';

export interface StaffTaskItem {
  id: string;
  assignerUid: string;
  assignerNick: string;
  assignerRole: AccountRole;
  assigneeUid: string;
  assigneeNick: string;
  assigneeRole: AccountRole;
  title: string;
  description: string;
  status: StaffTaskStatus;
  completionNote?: string;
  createdAtMs: number;
}

export type DesiredAppRole = 'tester' | 'jr_helper' | 'jr_admin';
export type AppStatus = 'pending' | 'approved' | 'rejected';

export interface ApplicationItem {
  id: string;
  applicantUid: string;
  applicantNick: string;
  desiredRole: DesiredAppRole;
  experience: string;
  motivation: string;
  status: AppStatus;
  reviewedByUid?: string;
  reviewedByNick?: string;
  reviewNote?: string;
  createdAtMs: number;
}

export type ContestGoalType =
  | 'most_kills'
  | 'most_wins'
  | 'most_damage'
  | 'target_kills'
  | 'target_wins'
  | 'custom_manual';

export type ContestStatus = 'active' | 'ended' | 'awarded';

export interface ContestItem {
  id: string;
  title: string;
  topic: string;
  goalType: ContestGoalType;
  goalLabel: string;
  goalTarget: number;
  prizeSilver: number;
  status: ContestStatus;
  startsAtMs: number;
  endsAtMs: number;
  winnerUid?: string;
  winnerNick?: string;
  createdByUid: string;
  createdAtMs: number;
}

export interface ContestEntryItem {
  uid: string;
  nickname: string;
  contestKills: number;
  contestWins: number;
  contestDamage: number;
  contestMatches: number;
  goalProgress: number;
  goalReachedAtMs: number;
  submissionNote?: string;
  awarded: boolean;
  awardedAmount?: number;
  joinedAtMs: number;
}

export interface AuditLogItem {
  id: string;
  actorUid: string;
  actorNick: string;
  actorRole: AccountRole;
  targetUid?: string;
  targetNick?: string;
  targetRole?: AccountRole;
  action: string;
  reasonCategory?: string;
  reason: string;
  details?: string;
  createdAtMs: number;
}

function toMs(ts: unknown): number {
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  return Date.now();
}

function isPermissionDenied(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { code?: string; message?: string };
  return (
    String(anyErr.code || '').toLowerCase() === 'permission-denied' ||
    String(anyErr.message || '').includes('Missing or insufficient permissions')
  );
}

/* ==================== STARTUP ANNOUNCEMENTS ==================== */

export async function fetchUnseenAnnouncements(uid: string): Promise<AnnouncementItem[]> {
  const user = auth.currentUser;
  if (!user || user.uid !== uid || !user.emailVerified) return [];
  const annPath = 'announcements';
  const loadOnce = async (): Promise<AnnouncementItem[]> => {
    const q = query(collection(db, annPath), where('active', '==', true), limit(10));
    const snap = await getDocs(q);
    if (snap.empty) return [];

    const activeItems: AnnouncementItem[] = snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          title: String(r.title || ''),
          body: String(r.body || ''),
          authorUid: String(r.authorUid || ''),
          authorNick: String(r.authorNick || ''),
          authorRole: normalizeRole(r.authorRole),
          active: Boolean(r.active),
          createdAtMs: toMs(r.createdAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 6);

    const seenChecks = await Promise.all(
      activeItems.map((item) =>
        getDoc(doc(db, 'users', uid, 'seenAnnouncements', item.id)).catch(() => null),
      ),
    );

    const unseen: AnnouncementItem[] = [];
    for (let i = 0; i < activeItems.length; i++) {
      const seenSnap = seenChecks[i];
      if (!seenSnap || !seenSnap.exists()) {
        unseen.push(activeItems[i]);
      }
    }
    return unseen;
  };

  try {
    return await loadOnce();
  } catch (err) {
    if (isPermissionDenied(err)) {
      try {
        await user.getIdToken(true);
        return await loadOnce();
      } catch (retryErr) {
        if (isPermissionDenied(retryErr)) {
          handleFirestoreError(retryErr, OperationType.LIST, annPath);
        }
      }
    }
    return [];
  }
}

export async function markAnnouncementSeen(uid: string, announcementId: string): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  const path = `users/${uid}/seenAnnouncements/${announcementId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'seenAnnouncements', announcementId), {
      announcementId,
      seenAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }
}

export async function fetchAllAnnouncements(role: AccountRole): Promise<AnnouncementItem[]> {
  if (!auth.currentUser) return [];
  const path = 'announcements';
  try {
    const q = canCreateAnnouncement(role)
      ? query(collection(db, path), limit(30))
      : query(collection(db, path), where('active', '==', true), limit(15));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          title: String(r.title || ''),
          body: String(r.body || ''),
          authorUid: String(r.authorUid || ''),
          authorNick: String(r.authorNick || ''),
          authorRole: normalizeRole(r.authorRole),
          active: Boolean(r.active),
          createdAtMs: toMs(r.createdAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}

export async function createAnnouncement(params: {
  authorUid: string;
  authorNick: string;
  authorRole: AccountRole;
  title: string;
  body: string;
}): Promise<void> {
  if (!canCreateAnnouncement(params.authorRole)) {
    throw new Error(t('modErrNoPerm'));
  }
  const title = params.title.trim().slice(0, 120);
  const body = params.body.trim().slice(0, 1500);
  if (title.length < 3 || body.length < 5) {
    throw new Error(t('modErrInvalidInput'));
  }
  const ref = doc(collection(db, 'announcements'));
  try {
    await setDoc(ref, {
      id: ref.id,
      title,
      body,
      authorUid: params.authorUid,
      authorNick: params.authorNick,
      authorRole: params.authorRole,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.CREATE, `announcements/${ref.id}`);
    }
    throw err;
  }
}

export async function setAnnouncementActive(announcementId: string, active: boolean): Promise<void> {
  const path = `announcements/${announcementId}`;
  try {
    await updateDoc(doc(db, 'announcements', announcementId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

/* ==================== REPORTS / COMPLAINTS ==================== */

export async function fetchReportsForUser(uid: string, role: AccountRole): Promise<ReportItem[]> {
  if (!auth.currentUser) return [];
  const path = 'reports';
  try {
    const queries = [];
    if (canReviewHighReports(role)) {
      queries.push(getDocs(query(collection(db, path), limit(50))));
    } else if (canReviewStandardReports(role)) {
      queries.push(getDocs(query(collection(db, path), where('escalationLevel', '==', 'moderation'), limit(40))));
      queries.push(getDocs(query(collection(db, path), where('reporterUid', '==', uid), limit(25))));
    } else {
      queries.push(getDocs(query(collection(db, path), where('reporterUid', '==', uid), limit(30))));
    }

    const snaps = await Promise.all(queries);
    const map = new Map<string, ReportItem>();
    for (const s of snaps) {
      for (const d of s.docs) {
        const r = d.data();
        map.set(d.id, {
          id: String(r.id || d.id),
          reporterUid: String(r.reporterUid || ''),
          reporterNick: String(r.reporterNick || ''),
          reporterRole: normalizeRole(r.reporterRole),
          targetNick: String(r.targetNick || ''),
          targetRole: normalizeRole(r.targetRole),
          category: (r.category as ReportCategory) || 'other',
          description: String(r.description || ''),
          priority: r.priority === 'high' ? 'high' : 'normal',
          escalationLevel: r.escalationLevel === 'high_command' ? 'high_command' : 'moderation',
          status: (r.status as ReportStatus) || 'open',
          handledByUid: typeof r.handledByUid === 'string' ? r.handledByUid : undefined,
          handledByNick: typeof r.handledByNick === 'string' ? r.handledByNick : undefined,
          resolutionNote: typeof r.resolutionNote === 'string' ? r.resolutionNote : undefined,
          createdAtMs: toMs(r.createdAt),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1;
      return b.createdAtMs - a.createdAtMs;
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}

export async function submitReport(params: {
  reporterUid: string;
  reporterNick: string;
  reporterRole: AccountRole;
  targetNicknameRaw: string;
  targetRoleHint: AccountRole;
  category: ReportCategory;
  description: string;
}): Promise<void> {
  const nickCheck = validateNickname(params.targetNicknameRaw);
  if (!nickCheck.ok) throw new Error(nickCheck.error);
  const desc = params.description.trim().slice(0, 800);
  if (desc.length < 5) throw new Error(t('modErrReasonMin5'));

  const nickLower = normalizeNickname(params.targetNicknameRaw);
  const nickSnap = await getDoc(doc(db, 'nicknames', nickLower));
  if (!nickSnap.exists()) {
    throw new Error(t('storeErrTargetNotFound', { nick: params.targetNicknameRaw.trim() }));
  }
  const canonicalTargetNick = String(nickSnap.data()?.nickname || params.targetNicknameRaw.trim());
  const targetUid = String(nickSnap.data()?.uid || '');

  let resolvedTargetRole = params.targetRoleHint;
  if (getRoleRank(params.reporterRole) >= 5 && targetUid) {
    try {
      const targetSnap = await getDoc(doc(db, 'users', targetUid));
      if (targetSnap.exists()) {
        resolvedTargetRole = normalizeRole(targetSnap.data()?.role);
      }
    } catch {
      // keep hint if read unavailable
    }
  }

  const priority: ReportPriority = hasPriorityReports(params.reporterRole) ? 'high' : 'normal';
  const escalationLevel: ReportEscalation =
    getRoleRank(params.reporterRole) >= 10 ||
    getRoleRank(resolvedTargetRole) >= 8 ||
    params.category === 'staff_abuse'
      ? 'high_command'
      : 'moderation';

  const ref = doc(collection(db, 'reports'));
  try {
    await setDoc(ref, {
      id: ref.id,
      reporterUid: params.reporterUid,
      reporterNick: params.reporterNick,
      reporterRole: params.reporterRole,
      targetNick: canonicalTargetNick,
      targetRole: resolvedTargetRole,
      category: params.category,
      description: desc,
      priority,
      escalationLevel,
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.CREATE, `reports/${ref.id}`);
    }
    throw err;
  }
}

export async function updateReportStatus(params: {
  reportId: string;
  handlerUid: string;
  handlerNick: string;
  status: ReportStatus;
  resolutionNote: string;
}): Promise<void> {
  const note = params.resolutionNote.trim().slice(0, 500);
  if (note.length < 3) throw new Error(t('modErrReasonMin3'));
  const path = `reports/${params.reportId}`;
  try {
    await updateDoc(doc(db, 'reports', params.reportId), {
      status: params.status,
      handledByUid: params.handlerUid,
      handledByNick: params.handlerNick,
      resolutionNote: note,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

/* ==================== TESTER REPORTS ==================== */

export async function fetchTesterReports(uid: string, role: AccountRole): Promise<TesterReportItem[]> {
  if (!auth.currentUser) return [];
  if (!canSubmitTesterReport(role)) return [];
  const path = 'testerReports';
  try {
    const q = canReviewTesterReports(role)
      ? query(collection(db, path), limit(45))
      : query(collection(db, path), where('authorUid', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          authorUid: String(r.authorUid || ''),
          authorNick: String(r.authorNick || ''),
          tankId: String(r.tankId || 't55'),
          verdict: (r.verdict as TesterVerdict) || 'bug',
          title: String(r.title || ''),
          description: String(r.description || ''),
          status: (r.status as TesterReportStatus) || 'open',
          reviewedByNick: typeof r.reviewedByNick === 'string' ? r.reviewedByNick : undefined,
          reviewNote: typeof r.reviewNote === 'string' ? r.reviewNote : undefined,
          createdAtMs: toMs(r.createdAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}

export async function submitTesterReport(params: {
  authorUid: string;
  authorNick: string;
  authorRole: AccountRole;
  tankId: string;
  verdict: TesterVerdict;
  title: string;
  description: string;
}): Promise<void> {
  if (!canSubmitTesterReport(params.authorRole)) {
    throw new Error(t('modErrNoPerm'));
  }
  const title = params.title.trim().slice(0, 120);
  const description = params.description.trim().slice(0, 1000);
  if (title.length < 3 || description.length < 5) throw new Error(t('modErrInvalidInput'));
  const ref = doc(collection(db, 'testerReports'));
  try {
    await setDoc(ref, {
      id: ref.id,
      authorUid: params.authorUid,
      authorNick: params.authorNick,
      tankId: params.tankId.trim().slice(0, 40) || 't55',
      verdict: params.verdict,
      title,
      description,
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.CREATE, `testerReports/${ref.id}`);
    }
    throw err;
  }
}

export async function updateTesterReportStatus(params: {
  reportId: string;
  reviewerNick: string;
  status: TesterReportStatus;
  reviewNote: string;
}): Promise<void> {
  const path = `testerReports/${params.reportId}`;
  try {
    await updateDoc(doc(db, 'testerReports', params.reportId), {
      status: params.status,
      reviewedByNick: params.reviewerNick,
      reviewNote: params.reviewNote.trim().slice(0, 500) || '-',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

/* ==================== STAFF TASKS ==================== */

export async function fetchStaffTasks(uid: string, role: AccountRole): Promise<StaffTaskItem[]> {
  if (!auth.currentUser || getRoleRank(role) < 2) return [];
  const path = 'staffTasks';
  try {
    const queries = [getDocs(query(collection(db, path), where('assigneeUid', '==', uid), limit(30)))];
    if (getRoleRank(role) >= 5) {
      queries.push(getDocs(query(collection(db, path), where('assignerUid', '==', uid), limit(30))));
    }
    if (getRoleRank(role) >= 8) {
      queries.push(getDocs(query(collection(db, path), limit(45))));
    }
    const snaps = await Promise.all(queries);
    const map = new Map<string, StaffTaskItem>();
    for (const s of snaps) {
      for (const d of s.docs) {
        const r = d.data();
        map.set(d.id, {
          id: String(r.id || d.id),
          assignerUid: String(r.assignerUid || ''),
          assignerNick: String(r.assignerNick || ''),
          assignerRole: normalizeRole(r.assignerRole),
          assigneeUid: String(r.assigneeUid || ''),
          assigneeNick: String(r.assigneeNick || ''),
          assigneeRole: normalizeRole(r.assigneeRole),
          title: String(r.title || ''),
          description: String(r.description || ''),
          status: (r.status as StaffTaskStatus) || 'pending',
          completionNote: typeof r.completionNote === 'string' ? r.completionNote : undefined,
          createdAtMs: toMs(r.createdAt),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}

export async function createStaffTask(params: {
  assignerUid: string;
  assignerNick: string;
  assignerRole: AccountRole;
  assigneeNicknameRaw: string;
  title: string;
  description: string;
}): Promise<void> {
  const nickCheck = validateNickname(params.assigneeNicknameRaw);
  if (!nickCheck.ok) throw new Error(nickCheck.error);
  const title = params.title.trim().slice(0, 120);
  const desc = params.description.trim().slice(0, 800);
  if (title.length < 3 || desc.length < 5) throw new Error(t('modErrInvalidInput'));

  const nickLower = normalizeNickname(params.assigneeNicknameRaw);
  const nickSnap = await getDoc(doc(db, 'nicknames', nickLower));
  if (!nickSnap.exists()) {
    throw new Error(t('storeErrTargetNotFound', { nick: params.assigneeNicknameRaw.trim() }));
  }
  const assigneeUid = String(nickSnap.data()?.uid || '');
  const userSnap = await getDoc(doc(db, 'users', assigneeUid));
  if (!userSnap.exists()) throw new Error(t('storeErrTargetProfileMissing'));
  const assigneeRole = normalizeRole(userSnap.data()?.role);
  const assigneeNick = String(userSnap.data()?.nickname || params.assigneeNicknameRaw.trim());

  if (assigneeRole === 'player') {
    throw new Error(t('modErrNoCommandPlayer'));
  }
  if (!canAssignTaskTo(params.assignerRole, assigneeRole)) {
    throw new Error(t('modErrTaskRankDenied'));
  }

  const ref = doc(collection(db, 'staffTasks'));
  try {
    await setDoc(ref, {
      id: ref.id,
      assignerUid: params.assignerUid,
      assignerNick: params.assignerNick,
      assignerRole: params.assignerRole,
      assigneeUid,
      assigneeNick,
      assigneeRole,
      title,
      description: desc,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.CREATE, `staffTasks/${ref.id}`);
    }
    throw err;
  }
}

export async function updateStaffTaskStatus(params: {
  taskId: string;
  status: StaffTaskStatus;
  completionNote?: string;
}): Promise<void> {
  const path = `staffTasks/${params.taskId}`;
  try {
    await updateDoc(doc(db, 'staffTasks', params.taskId), {
      status: params.status,
      completionNote: (params.completionNote || '').trim().slice(0, 500) || '-',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

/* ==================== STAFF APPLICATIONS ==================== */

export async function fetchApplications(uid: string, role: AccountRole): Promise<ApplicationItem[]> {
  if (!auth.currentUser) return [];
  const path = 'applications';
  try {
    const q = canReviewApplications(role)
      ? query(collection(db, path), limit(45))
      : query(collection(db, path), where('applicantUid', '==', uid), limit(20));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          applicantUid: String(r.applicantUid || ''),
          applicantNick: String(r.applicantNick || ''),
          desiredRole: (r.desiredRole as DesiredAppRole) || 'jr_helper',
          experience: String(r.experience || ''),
          motivation: String(r.motivation || ''),
          status: (r.status as AppStatus) || 'pending',
          reviewedByUid: typeof r.reviewedByUid === 'string' ? r.reviewedByUid : undefined,
          reviewedByNick: typeof r.reviewedByNick === 'string' ? r.reviewedByNick : undefined,
          reviewNote: typeof r.reviewNote === 'string' ? r.reviewNote : undefined,
          createdAtMs: toMs(r.createdAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}

export async function submitApplication(params: {
  applicantUid: string;
  applicantNick: string;
  desiredRole: DesiredAppRole;
  experience: string;
  motivation: string;
}): Promise<void> {
  const exp = params.experience.trim().slice(0, 400);
  const mot = params.motivation.trim().slice(0, 800);
  if (exp.length < 3 || mot.length < 5) throw new Error(t('modErrInvalidInput'));
  const ref = doc(collection(db, 'applications'));
  try {
    await setDoc(ref, {
      id: ref.id,
      applicantUid: params.applicantUid,
      applicantNick: params.applicantNick,
      desiredRole: params.desiredRole,
      experience: exp,
      motivation: mot,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.CREATE, `applications/${ref.id}`);
    }
    throw err;
  }
}

export async function reviewApplicationDoc(params: {
  appId: string;
  reviewerUid: string;
  reviewerNick: string;
  decision: 'approved' | 'rejected';
  reviewNote: string;
}): Promise<void> {
  const path = `applications/${params.appId}`;
  try {
    await updateDoc(doc(db, 'applications', params.appId), {
      status: params.decision,
      reviewedByUid: params.reviewerUid,
      reviewedByNick: params.reviewerNick,
      reviewNote: params.reviewNote.trim().slice(0, 500) || '-',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

/* ==================== OWNER CONTESTS & WINNER DETECTION ==================== */

export async function fetchContests(role: AccountRole): Promise<ContestItem[]> {
  if (!auth.currentUser) return [];
  const path = 'contests';
  try {
    const q = canCreateContest(role)
      ? query(collection(db, path), limit(30))
      : query(collection(db, path), where('status', 'in', ['active', 'ended', 'awarded']), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          title: String(r.title || ''),
          topic: String(r.topic || ''),
          goalType: (r.goalType as ContestGoalType) || 'most_kills',
          goalLabel: String(r.goalLabel || ''),
          goalTarget: Math.max(0, Math.floor(Number(r.goalTarget) || 0)),
          prizeSilver: Math.max(1, Math.floor(Number(r.prizeSilver) || 1)),
          status: (r.status as ContestStatus) || 'active',
          startsAtMs: Math.floor(Number(r.startsAtMs) || 0),
          endsAtMs: Math.floor(Number(r.endsAtMs) || 0),
          winnerUid: typeof r.winnerUid === 'string' ? r.winnerUid : undefined,
          winnerNick: typeof r.winnerNick === 'string' ? r.winnerNick : undefined,
          createdByUid: String(r.createdByUid || ''),
          createdAtMs: toMs(r.createdAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}

export async function createContest(params: {
  ownerUid: string;
  ownerRole: AccountRole;
  title: string;
  topic: string;
  goalType: ContestGoalType;
  goalLabel: string;
  goalTarget: number;
  prizeSilver: number;
  durationHours: number;
}): Promise<void> {
  if (!canCreateContest(params.ownerRole)) {
    throw new Error(t('modErrOwnerContestOnly'));
  }
  const title = params.title.trim().slice(0, 120);
  const topic = params.topic.trim().slice(0, 1200);
  const goalLabel = params.goalLabel.trim().slice(0, 160);
  const goalTarget = Math.max(0, Math.floor(Number(params.goalTarget) || 0));
  const prizeSilver = Math.max(1, Math.floor(Number(params.prizeSilver) || 0));
  const hours = Math.max(1, Math.min(24 * 60, Math.floor(Number(params.durationHours) || 24)));
  if (title.length < 3 || topic.length < 5 || goalLabel.length < 3) {
    throw new Error(t('modErrInvalidInput'));
  }
  const now = Date.now();
  const ref = doc(collection(db, 'contests'));
  try {
    await setDoc(ref, {
      id: ref.id,
      title,
      topic,
      goalType: params.goalType,
      goalLabel,
      goalTarget,
      prizeSilver,
      status: 'active',
      startsAtMs: now,
      endsAtMs: now + hours * 3600_000,
      createdByUid: params.ownerUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.CREATE, `contests/${ref.id}`);
    }
    throw err;
  }
}

export async function updateContestStatus(contestId: string, status: ContestStatus): Promise<void> {
  const path = `contests/${contestId}`;
  try {
    await updateDoc(doc(db, 'contests', contestId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

export async function fetchContestEntries(contestId: string): Promise<ContestEntryItem[]> {
  const path = `contests/${contestId}/entries`;
  try {
    const snap = await getDocs(query(collection(db, 'contests', contestId, 'entries'), limit(60)));
    return snap.docs.map((d) => {
      const r = d.data();
      return {
        uid: String(r.uid || d.id),
        nickname: String(r.nickname || ''),
        contestKills: Math.max(0, Math.floor(Number(r.contestKills) || 0)),
        contestWins: Math.max(0, Math.floor(Number(r.contestWins) || 0)),
        contestDamage: Math.max(0, Math.floor(Number(r.contestDamage) || 0)),
        contestMatches: Math.max(0, Math.floor(Number(r.contestMatches) || 0)),
        goalProgress: Math.max(0, Math.floor(Number(r.goalProgress) || 0)),
        goalReachedAtMs: Math.max(0, Math.floor(Number(r.goalReachedAtMs) || 0)),
        submissionNote: typeof r.submissionNote === 'string' ? r.submissionNote : undefined,
        awarded: Boolean(r.awarded),
        awardedAmount: typeof r.awardedAmount === 'number' ? r.awardedAmount : undefined,
        joinedAtMs: toMs(r.joinedAt),
      };
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}

export function sortContestStandings(
  contest: ContestItem,
  entries: ContestEntryItem[],
): { sorted: ContestEntryItem[]; recommendedWinner: ContestEntryItem | null; goalReached: boolean } {
  if (entries.length === 0) {
    return { sorted: [], recommendedWinner: null, goalReached: false };
  }
  const sorted = [...entries].sort((a, b) => {
    if (contest.goalType === 'target_kills' || contest.goalType === 'target_wins') {
      const aDone = a.goalReachedAtMs > 0 && a.goalProgress >= contest.goalTarget;
      const bDone = b.goalReachedAtMs > 0 && b.goalProgress >= contest.goalTarget;
      if (aDone !== bDone) return aDone ? -1 : 1;
      if (aDone && bDone && a.goalReachedAtMs !== b.goalReachedAtMs) {
        return a.goalReachedAtMs - b.goalReachedAtMs;
      }
    }
    if (b.goalProgress !== a.goalProgress) return b.goalProgress - a.goalProgress;
    if (b.contestWins !== a.contestWins) return b.contestWins - a.contestWins;
    if (b.contestDamage !== a.contestDamage) return b.contestDamage - a.contestDamage;
    return a.joinedAtMs - b.joinedAtMs;
  });

  const awardedEntry = sorted.find((e) => e.awarded || e.uid === contest.winnerUid) || null;
  if (awardedEntry) {
    return { sorted, recommendedWinner: awardedEntry, goalReached: true };
  }

  const top = sorted[0];
  if (contest.goalType === 'target_kills' || contest.goalType === 'target_wins') {
    const reached = top.goalProgress >= contest.goalTarget && top.goalReachedAtMs > 0;
    return { sorted, recommendedWinner: reached ? top : top, goalReached: reached };
  }
  return {
    sorted,
    recommendedWinner: top,
    goalReached: contest.goalType === 'custom_manual' ? sorted.length > 0 : top.goalProgress > 0,
  };
}

export async function joinContest(params: {
  contestId: string;
  uid: string;
  nickname: string;
  submissionNote?: string;
}): Promise<void> {
  const path = `contests/${params.contestId}/entries/${params.uid}`;
  try {
    await setDoc(doc(db, 'contests', params.contestId, 'entries', params.uid), {
      uid: params.uid,
      nickname: params.nickname,
      contestKills: 0,
      contestWins: 0,
      contestDamage: 0,
      contestMatches: 0,
      goalProgress: 0,
      goalReachedAtMs: 0,
      submissionNote: (params.submissionNote || '').trim().slice(0, 400),
      awarded: false,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    throw err;
  }
}

export async function awardContestWinner(params: {
  contestId: string;
  winnerUid: string;
  ownerUid: string;
  ownerNick: string;
  ownerRole: AccountRole;
}): Promise<{ winnerNick: string; prizeSilver: number }> {
  if (!canCreateContest(params.ownerRole)) {
    throw new Error(t('modErrOwnerContestOnly'));
  }
  const contestRef = doc(db, 'contests', params.contestId);
  const entryRef = doc(db, 'contests', params.contestId, 'entries', params.winnerUid);
  const winnerUserRef = doc(db, 'users', params.winnerUid);

  const [cSnap, eSnap, uSnap] = await Promise.all([
    getDoc(contestRef),
    getDoc(entryRef),
    getDoc(winnerUserRef),
  ]);
  if (!cSnap.exists()) throw new Error(t('modErrInvalidInput'));
  if (!eSnap.exists() || !uSnap.exists()) throw new Error(t('storeErrTargetProfileMissing'));

  const cData = cSnap.data();
  const uData = uSnap.data();
  const prizeSilver = Math.max(1, Math.floor(Number(cData.prizeSilver) || 1));
  const currentMoney = Math.max(0, Math.floor(Number(uData.money) || 0));
  const winnerNick = String(uData.nickname || eSnap.data().nickname || 'Player');
  const targetRole = normalizeRole(uData.role);

  const logRef = doc(collection(db, 'auditLogs'));
  const batch = writeBatch(db);
  batch.update(winnerUserRef, {
    money: Math.min(Number.MAX_SAFE_INTEGER, currentMoney + prizeSilver),
    updatedAt: serverTimestamp(),
  });
  batch.update(entryRef, {
    awarded: true,
    awardedAmount: prizeSilver,
    updatedAt: serverTimestamp(),
  });
  batch.update(contestRef, {
    status: 'awarded',
    winnerUid: params.winnerUid,
    winnerNick,
    updatedAt: serverTimestamp(),
  });
  batch.set(logRef, {
    id: logRef.id,
    actorUid: params.ownerUid,
    actorNick: params.ownerNick,
    actorRole: params.ownerRole,
    targetUid: params.winnerUid,
    targetNick: winnerNick,
    targetRole,
    action: 'contest_award',
    reasonCategory: 'contest_reward',
    reason: `Конкурс «${String(cData.title || params.contestId)}»`,
    details: `+${prizeSilver}`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.WRITE, `contests/${params.contestId}`);
    }
    throw err;
  }
  return { winnerNick, prizeSilver };
}

export async function recordMatchProgressForContests(
  uid: string,
  delta: { kills: number; won: boolean; damage: number },
): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  try {
    const snap = await getDocs(query(collection(db, 'contests'), where('status', '==', 'active'), limit(10)));
    if (snap.empty) return;
    const now = Date.now();
    for (const cDoc of snap.docs) {
      const c = cDoc.data();
      const endsAtMs = Number(c.endsAtMs) || 0;
      if (endsAtMs > 0 && now > endsAtMs) continue;
      const entryRef = doc(db, 'contests', cDoc.id, 'entries', uid);
      const entrySnap = await getDoc(entryRef);
      if (!entrySnap.exists()) continue;
      const e = entrySnap.data();
      if (e.awarded) continue;

      const nextKills = Math.max(0, Math.floor(Number(e.contestKills) || 0)) + Math.max(0, Math.floor(delta.kills));
      const nextWins = Math.max(0, Math.floor(Number(e.contestWins) || 0)) + (delta.won ? 1 : 0);
      const nextDamage = Math.max(0, Math.floor(Number(e.contestDamage) || 0)) + Math.max(0, Math.floor(delta.damage));
      const nextMatches = Math.max(0, Math.floor(Number(e.contestMatches) || 0)) + 1;
      const goalType = String(c.goalType || 'most_kills') as ContestGoalType;
      const goalTarget = Math.max(0, Math.floor(Number(c.goalTarget) || 0));

      let goalProgress = 0;
      if (goalType === 'most_kills' || goalType === 'target_kills') goalProgress = nextKills;
      else if (goalType === 'most_wins' || goalType === 'target_wins') goalProgress = nextWins;
      else if (goalType === 'most_damage') goalProgress = nextDamage;
      else goalProgress = nextMatches;

      let goalReachedAtMs = Math.max(0, Math.floor(Number(e.goalReachedAtMs) || 0));
      if ((goalType === 'target_kills' || goalType === 'target_wins') && goalTarget > 0 && goalProgress >= goalTarget && goalReachedAtMs === 0) {
        goalReachedAtMs = now;
      }

      await updateDoc(entryRef, {
        contestKills: nextKills,
        contestWins: nextWins,
        contestDamage: nextDamage,
        contestMatches: nextMatches,
        goalProgress,
        goalReachedAtMs,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-critical background sync so match rewards never fail
  }
}

/* ==================== AUDIT LOGS ==================== */

export async function fetchAuditLogs(uid: string, role: AccountRole): Promise<AuditLogItem[]> {
  if (!auth.currentUser || getRoleRank(role) < 5) return [];
  const path = 'auditLogs';
  try {
    const q = canViewAllAuditLogs(role)
      ? query(collection(db, path), limit(50))
      : query(collection(db, path), where('actorUid', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const r = d.data();
        return {
          id: String(r.id || d.id),
          actorUid: String(r.actorUid || ''),
          actorNick: String(r.actorNick || ''),
          actorRole: normalizeRole(r.actorRole),
          targetUid: typeof r.targetUid === 'string' ? r.targetUid : undefined,
          targetNick: typeof r.targetNick === 'string' ? r.targetNick : undefined,
          targetRole: typeof r.targetRole === 'string' ? normalizeRole(r.targetRole) : undefined,
          action: String(r.action || ''),
          reasonCategory: typeof r.reasonCategory === 'string' ? r.reasonCategory : undefined,
          reason: String(r.reason || ''),
          details: typeof r.details === 'string' ? r.details : undefined,
          createdAtMs: toMs(r.createdAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    if (isPermissionDenied(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}
