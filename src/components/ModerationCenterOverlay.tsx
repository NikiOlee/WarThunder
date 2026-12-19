import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  deletePlayerAccountCompletely,
  fetchAdminsList,
  fetchAllPlayers,
  isProfileMutedNow,
  logoutAccount,
  runAdminCommand,
  setUserRoleByNickname,
  type AdminListEntry,
  type AdminTargetSummary,
  type PlayerProfile,
} from '../firebase/accountStore';
import { OWNER_DEVELOPER_UID } from '../firebase/accountValidation';
import {
  banIpAddress,
  fetchClientIpInfo,
  fetchIpBanAdminRecords,
  recordUserIpPrivate,
  unbanIpAddress,
  type ClientIpInfo,
  type IpBanAdminEntry,
} from '../firebase/ipBanStore';
import {
  IP_BAN_DURATIONS,
  isIpBanActive,
  type IpBanDurationId,
} from '../firebase/ipBanUtils';
import {
  awardContestWinner,
  createAnnouncement,
  createContest,
  createStaffTask,
  fetchAllAnnouncements,
  fetchApplications,
  fetchAuditLogs,
  fetchContestEntries,
  fetchContests,
  fetchReportsForUser,
  fetchStaffTasks,
  fetchTesterReports,
  joinContest,
  reviewApplicationDoc,
  setAnnouncementActive,
  sortContestStandings,
  submitApplication,
  submitReport,
  submitTesterReport,
  updateContestStatus,
  updateReportStatus,
  updateStaffTaskStatus,
  updateTesterReportStatus,
  type AnnouncementItem,
  type ApplicationItem,
  type AuditLogItem,
  type ContestEntryItem,
  type ContestGoalType,
  type ContestItem,
  type DesiredAppRole,
  type ReportCategory,
  type ReportItem,
  type StaffTaskItem,
  type TesterReportItem,
  type TesterVerdict,
} from '../firebase/moderationStore';
import {
  ALL_ROLES,
  canAssignRole,
  canBanTarget,
  canCreateAnnouncement,
  canCreateContest,
  canDeleteAccount,
  canGrantEconomyTo,
  canMuteTarget,
  canReviewApplications,
  canReviewHighReports,
  canReviewStandardReports,
  canReviewTesterReports,
  canViewAllAuditLogs,
  canViewAllPlayers,
  DEPUTY_PLAYER_REASON_CATEGORIES,
  getModerationTabsForRole,
  getRoleRank,
  hasPriorityReports,
  MUTE_DURATIONS,
  type AccountRole,
  type DeputyReasonCategory,
  type ModerationTabId,
  type MuteDurationId,
} from '../firebase/roles';
import { t } from '../game/i18n';
import { applySettingsPatch, settings } from '../game/settings';
import { getVehiclesByCategory } from '../game/tanks';
import { formatRoleBadge, formatRoleLabel, roleTagStyle } from './roleFormat';

export interface ModerationCenterOverlayProps {
  open: boolean;
  initialTab?: ModerationTabId;
  profile: PlayerProfile;
  onClose: () => void;
}

type AdminCmdAction =
  | 'lookup_player'
  | 'grant_silver'
  | 'set_level'
  | 'grant_tank'
  | 'reset_stats'
  | 'set_ban'
  | 'set_mute'
  | 'ban_ip'
  | 'unban_ip';

function tabLabel(tab: ModerationTabId): string {
  switch (tab) {
    case 'contests': return t('modTabContests');
    case 'reports': return t('modTabReports');
    case 'applications': return t('modTabApplications');
    case 'tester': return t('modTabTester');
    case 'tasks': return t('modTabTasks');
    case 'moderation': return t('modTabModeration');
    case 'announcements': return t('modTabAnnouncements');
    case 'roster': return t('modTabRoster');
    case 'contest_creator': return t('modTabContestCreator');
  }
}

function goalTypeLabel(goal: ContestGoalType): string {
  switch (goal) {
    case 'most_kills': return t('modGoalMostKills');
    case 'most_wins': return t('modGoalMostWins');
    case 'most_damage': return t('modGoalMostDamage');
    case 'target_kills': return t('modGoalTargetKills');
    case 'target_wins': return t('modGoalTargetWins');
    case 'custom_manual': return t('modGoalCustom');
  }
}

function deputyReasonLabel(cat: DeputyReasonCategory): string {
  switch (cat) {
    case 'contest_reward': return t('modDeputyCatContest');
    case 'bug_compensation': return t('modDeputyCatBug');
    case 'event_prize': return t('modDeputyCatEvent');
    case 'test_support': return t('modDeputyCatTest');
  }
}

function muteDurationLabel(id: MuteDurationId): string {
  switch (id) {
    case '15m': return t('modMute15m');
    case '1h': return t('modMute1h');
    case '24h': return t('modMute24h');
    case '7d': return t('modMute7d');
    case 'perm': return t('modMutePerm');
    case 'unmute': return t('modMuteUnmute');
  }
}

function ipBanDurationLabel(id: IpBanDurationId): string {
  switch (id) {
    case '1h': return t('modMute1h');
    case '24h': return t('modMute24h');
    case '7d': return t('modMute7d');
    case '30d': return t('modIpDur30d');
    case 'perm': return t('modMutePerm');
  }
}

function reportCatLabel(cat: ReportCategory): string {
  switch (cat) {
    case 'player_abuse': return t('modReportCatAbuse');
    case 'cheat': return t('modReportCatCheat');
    case 'staff_abuse': return t('modReportCatStaff');
    case 'other': return t('modReportCatOther');
  }
}

function verdictLabel(v: TesterVerdict): string {
  switch (v) {
    case 'bug': return t('modVerdictBug');
    case 'op_imba': return t('modVerdictImba');
    case 'weak': return t('modVerdictWeak');
    case 'balanced': return t('modVerdictBalanced');
  }
}

function formatDateTime(ms: number): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(ms);
  }
}

export function ModerationCenterOverlay({
  open,
  initialTab,
  profile,
  onClose,
}: ModerationCenterOverlayProps) {
  const availableTabs = useMemo(() => getModerationTabsForRole(profile.role), [profile.role]);
  const [activeTab, setActiveTab] = useState<ModerationTabId>(initialTab || availableTabs[0]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Contests state
  const [contests, setContests] = useState<ContestItem[]>([]);
  const [selectedContestId, setSelectedContestId] = useState<string | null>(null);
  const [contestEntries, setContestEntries] = useState<ContestEntryItem[]>([]);
  const [joinNote, setJoinNote] = useState('');
  const [winnerChoiceUid, setWinnerChoiceUid] = useState('');

  // Owner Contest Creator form
  const [cTitle, setCTitle] = useState('');
  const [cTopic, setCTopic] = useState('');
  const [cGoalType, setCGoalType] = useState<ContestGoalType>('most_kills');
  const [cGoalLabel, setCGoalLabel] = useState('');
  const [cGoalTarget, setCGoalTarget] = useState('25');
  const [cPrizeSilver, setCPrizeSilver] = useState('5000');
  const [cDurationHours, setCDurationHours] = useState('48');

  // Reports state
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [repTargetNick, setRepTargetNick] = useState('');
  const [repTargetRoleHint, setRepTargetRoleHint] = useState<AccountRole>('player');
  const [repCategory, setRepCategory] = useState<ReportCategory>('player_abuse');
  const [repDesc, setRepDesc] = useState('');
  const [repReviewNotes, setRepReviewNotes] = useState<Record<string, string>>({});

  // Applications state
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [appDesiredRole, setAppDesiredRole] = useState<DesiredAppRole>('jr_helper');
  const [appExperience, setAppExperience] = useState('');
  const [appMotivation, setAppMotivation] = useState('');
  const [appReviewNotes, setAppReviewNotes] = useState<Record<string, string>>({});
  const [appAutoPromote, setAppAutoPromote] = useState(true);

  // Tester Reports state
  const [testerReports, setTesterReports] = useState<TesterReportItem[]>([]);
  const [trTankId, setTrTankId] = useState('t55');
  const [trVerdict, setTrVerdict] = useState<TesterVerdict>('bug');
  const [trTitle, setTrTitle] = useState('');
  const [trDesc, setTrDesc] = useState('');
  const [trReviewNotes, setTrReviewNotes] = useState<Record<string, string>>({});

  // Staff Tasks state
  const [tasks, setTasks] = useState<StaffTaskItem[]>([]);
  const [taskAssigneeNick, setTaskAssigneeNick] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskDoneNotes, setTaskDoneNotes] = useState<Record<string, string>>({});

  // Moderation Commands state
  const [cmdTargetNick, setCmdTargetNick] = useState('');
  const [cmdAction, setCmdAction] = useState<AdminCmdAction>('lookup_player');
  const [cmdAmount, setCmdAmount] = useState('1000');
  const [cmdLevel, setCmdLevel] = useState('1');
  const [cmdTankId, setCmdTankId] = useState('t90m');
  const [cmdBanState, setCmdBanState] = useState<'ban' | 'unban'>('ban');
  const [cmdMuteDuration, setCmdMuteDuration] = useState<MuteDurationId>('1h');
  const [cmdReasonCategory, setCmdReasonCategory] = useState<DeputyReasonCategory>('contest_reward');
  const [cmdReason, setCmdReason] = useState('');
  const [cmdTargetResult, setCmdTargetResult] = useState<AdminTargetSummary | null>(null);
  const [deleteConfirmUid, setDeleteConfirmUid] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [cmdIpInput, setCmdIpInput] = useState('');
  const [cmdIpDuration, setCmdIpDuration] = useState<IpBanDurationId>('24h');
  const [ipBans, setIpBans] = useState<IpBanAdminEntry[]>([]);
  const [ipUnbanNotes, setIpUnbanNotes] = useState<Record<string, string>>({});
  const [ownIpInfo, setOwnIpInfo] = useState<ClientIpInfo | null>(null);

  // Announcements state
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');

  // Roster & Audit state
  const [roster, setRoster] = useState<AdminListEntry[]>([]);
  const [allPlayers, setAllPlayers] = useState<AdminTargetSummary[]>([]);
  const [playerSearch, setPlayerSearch] = useState('');
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [roleNick, setRoleNick] = useState('');
  const [roleNew, setRoleNew] = useState<AccountRole>('jr_helper');
  const [roleReason, setRoleReason] = useState('');

  const canListAllPlayers = canViewAllPlayers(profile.role);
  const filteredPlayers = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    if (!q) return allPlayers;
    return allPlayers.filter((p) => {
      const roleText = formatRoleLabel(p.role).toLowerCase();
      return (
        p.nickname.toLowerCase().includes(q) ||
        p.uid.toLowerCase().includes(q) ||
        roleText.includes(q)
      );
    });
  }, [allPlayers, playerSearch]);

  const tankCategoryVehicles = useMemo(() => getVehiclesByCategory('tank'), []);
  const artyCategoryVehicles = useMemo(() => getVehiclesByCategory('artillery'), []);
  const rank = getRoleRank(profile.role);

  useEffect(() => {
    if (!open) return;
    if (initialTab && availableTabs.includes(initialTab)) {
      setActiveTab(initialTab);
    } else if (!availableTabs.includes(activeTab)) {
      setActiveTab(availableTabs[0]);
    }
    setNotice(null);
  }, [open, initialTab, availableTabs]);

  const loadContestParticipants = useCallback(async (contestId: string, contestObj?: ContestItem) => {
    try {
      const entries = await fetchContestEntries(contestId);
      setContestEntries(entries);
      if (contestObj) {
        const res = sortContestStandings(contestObj, entries);
        setWinnerChoiceUid(res.recommendedWinner?.uid || '');
      }
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  }, []);

  const refreshTab = useCallback(
    async (tabToLoad: ModerationTabId) => {
      if (!open) return;
      setLoading(true);
      try {
        if (tabToLoad === 'contests' || tabToLoad === 'contest_creator') {
          const list = await fetchContests(profile.role);
          setContests(list);
          const target = list.find((c) => c.id === selectedContestId) || list[0] || null;
          if (target) {
            setSelectedContestId(target.id);
            await loadContestParticipants(target.id, target);
          } else {
            setSelectedContestId(null);
            setContestEntries([]);
          }
        } else if (tabToLoad === 'reports') {
          setReports(await fetchReportsForUser(profile.uid, profile.role));
        } else if (tabToLoad === 'applications') {
          setApps(await fetchApplications(profile.uid, profile.role));
        } else if (tabToLoad === 'tester') {
          setTesterReports(await fetchTesterReports(profile.uid, profile.role));
        } else if (tabToLoad === 'tasks') {
          const [tList, rList] = await Promise.all([
            fetchStaffTasks(profile.uid, profile.role),
            rank >= 5 ? fetchAdminsList().catch(() => []) : Promise.resolve([]),
          ]);
          setTasks(tList);
          if (rList.length > 0) setRoster(rList);
        } else if (tabToLoad === 'moderation') {
          if (rank >= 8) {
            const [bans, ownIp] = await Promise.all([
              fetchIpBanAdminRecords(),
              recordUserIpPrivate(profile.uid).catch(() => null),
            ]);
            setIpBans(bans);
            setOwnIpInfo(ownIp || (await fetchClientIpInfo(false)));
          }
        } else if (tabToLoad === 'announcements') {
          setAnnouncements(await fetchAllAnnouncements(profile.role));
        } else if (tabToLoad === 'roster') {
          const [rList, logs, pList] = await Promise.all([
            fetchAdminsList(),
            fetchAuditLogs(profile.uid, profile.role),
            canListAllPlayers ? fetchAllPlayers(100) : Promise.resolve([]),
          ]);
          setRoster(rList);
          setAuditLogs(logs);
          setAllPlayers(pList);
        }
      } catch (err) {
        setNotice({ type: 'err', text: (err as Error).message });
      } finally {
        setLoading(false);
      }
    },
    [open, profile.role, profile.uid, rank, canListAllPlayers, selectedContestId, loadContestParticipants],
  );

  useEffect(() => {
    if (!open) return;
    void refreshTab(activeTab);
  }, [open, activeTab]);

  if (!open) return null;

  const selectedContest = contests.find((c) => c.id === selectedContestId) || null;
  const standings = selectedContest
    ? sortContestStandings(selectedContest, contestEntries)
    : { sorted: [], recommendedWinner: null, goalReached: false };
  const myContestEntry = contestEntries.find((e) => e.uid === profile.uid) || null;

  const assignableRoles = ALL_ROLES.filter((r) => {
    if (profile.role === 'owner') return r !== 'owner';
    if (profile.role === 'chief_admin') return getRoleRank(r) <= 11;
    return false;
  });

  const handleJoinContest = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedContest) return;
    setNotice(null);
    setBusy(true);
    try {
      await joinContest({
        contestId: selectedContest.id,
        uid: profile.uid,
        nickname: profile.nickname,
        submissionNote: joinNote,
      });
      setJoinNote('');
      setNotice({ type: 'ok', text: t('modOkContestJoined') });
      await loadContestParticipants(selectedContest.id, selectedContest);
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReport = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      await submitReport({
        reporterUid: profile.uid,
        reporterNick: profile.nickname,
        reporterRole: profile.role,
        targetNicknameRaw: repTargetNick,
        targetRoleHint: repTargetRoleHint,
        category: repCategory,
        description: repDesc,
      });
      setRepTargetNick('');
      setRepDesc('');
      setNotice({ type: 'ok', text: t('modOkReportSent') });
      await refreshTab('reports');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleResolveReport = async (r: ReportItem, status: 'resolved' | 'rejected') => {
    setNotice(null);
    setBusy(true);
    try {
      await updateReportStatus({
        reportId: r.id,
        handlerUid: profile.uid,
        handlerNick: profile.nickname,
        status,
        resolutionNote: repReviewNotes[r.id] || '',
      });
      setNotice({ type: 'ok', text: t('modOkUpdated') });
      await refreshTab('reports');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitApplication = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      await submitApplication({
        applicantUid: profile.uid,
        applicantNick: profile.nickname,
        desiredRole: appDesiredRole,
        experience: appExperience,
        motivation: appMotivation,
      });
      setAppExperience('');
      setAppMotivation('');
      setNotice({ type: 'ok', text: t('modOkAppSent') });
      await refreshTab('applications');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleReviewApp = async (app: ApplicationItem, decision: 'approved' | 'rejected') => {
    setNotice(null);
    setBusy(true);
    try {
      const note = appReviewNotes[app.id] || (decision === 'approved' ? 'Approved' : 'Rejected');
      await reviewApplicationDoc({
        appId: app.id,
        reviewerUid: profile.uid,
        reviewerNick: profile.nickname,
        decision,
        reviewNote: note,
      });
      if (decision === 'approved' && appAutoPromote) {
        await setUserRoleByNickname({
          targetNickname: app.applicantNick,
          newRole: app.desiredRole,
          reason: `Одобрена анкета: ${note}`,
        });
      }
      setNotice({ type: 'ok', text: t('modOkUpdated') });
      await refreshTab('applications');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitTester = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      await submitTesterReport({
        authorUid: profile.uid,
        authorNick: profile.nickname,
        authorRole: profile.role,
        tankId: trTankId,
        verdict: trVerdict,
        title: trTitle,
        description: trDesc,
      });
      setTrTitle('');
      setTrDesc('');
      setNotice({ type: 'ok', text: t('modOkTesterSent') });
      await refreshTab('tester');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleReviewTester = async (item: TesterReportItem, status: 'confirmed' | 'fixed' | 'closed') => {
    setNotice(null);
    setBusy(true);
    try {
      await updateTesterReportStatus({
        reportId: item.id,
        reviewerNick: profile.nickname,
        status,
        reviewNote: trReviewNotes[item.id] || status,
      });
      setNotice({ type: 'ok', text: t('modOkUpdated') });
      await refreshTab('tester');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      await createStaffTask({
        assignerUid: profile.uid,
        assignerNick: profile.nickname,
        assignerRole: profile.role,
        assigneeNicknameRaw: taskAssigneeNick,
        title: taskTitle,
        description: taskDesc,
      });
      setTaskAssigneeNick('');
      setTaskTitle('');
      setTaskDesc('');
      setNotice({ type: 'ok', text: t('modOkTaskSent') });
      await refreshTab('tasks');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleTaskStatus = async (task: StaffTaskItem, status: 'in_progress' | 'done' | 'cancelled') => {
    setNotice(null);
    setBusy(true);
    try {
      await updateStaffTaskStatus({
        taskId: task.id,
        status,
        completionNote: taskDoneNotes[task.id] || '',
      });
      setNotice({ type: 'ok', text: t('modOkUpdated') });
      await refreshTab('tasks');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleAdminCommand = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      if (cmdAction === 'ban_ip') {
        let resolvedTarget = cmdTargetResult;
        if (cmdTargetNick.trim()) {
          resolvedTarget = await runAdminCommand({
            action: 'lookup_player',
            targetNickname: cmdTargetNick.trim(),
          });
          setCmdTargetResult(resolvedTarget);
        }
        const entry = await banIpAddress({
          actorUid: profile.uid,
          actorNick: profile.nickname,
          actorRole: profile.role,
          ip: cmdIpInput.trim() || resolvedTarget?.lastIp,
          targetUid: resolvedTarget?.uid,
          targetNick: resolvedTarget?.nickname,
          targetRole: resolvedTarget?.role,
          duration: cmdIpDuration,
          reason: cmdReason,
        });
        setCmdReason('');
        setCmdIpInput('');
        setNotice({ type: 'ok', text: t('modOkIpBanned', { ip: entry.maskedIp }) });
        if (rank >= 8) setIpBans(await fetchIpBanAdminRecords());
        return;
      }

      if (cmdAction === 'unban_ip') {
        let ipOrHash = cmdIpInput.trim();
        if (!ipOrHash && cmdTargetNick.trim()) {
          const resolvedTarget = await runAdminCommand({
            action: 'lookup_player',
            targetNickname: cmdTargetNick.trim(),
          });
          setCmdTargetResult(resolvedTarget);
          ipOrHash = resolvedTarget.lastIp || '';
        }
        const res = await unbanIpAddress({
          actorUid: profile.uid,
          actorNick: profile.nickname,
          actorRole: profile.role,
          ipOrHash,
          reason: cmdReason,
        });
        setCmdReason('');
        setCmdIpInput('');
        setNotice({ type: 'ok', text: t('modOkIpUnbanned', { ip: res.maskedIp }) });
        if (rank >= 8) setIpBans(await fetchIpBanAdminRecords());
        return;
      }

      const target = await runAdminCommand({
        action: cmdAction,
        targetNickname: cmdTargetNick,
        amount: cmdAction === 'grant_silver' ? Number(cmdAmount) : undefined,
        level: cmdAction === 'set_level' ? Number(cmdLevel) : undefined,
        tankId: cmdAction === 'grant_tank' ? cmdTankId : undefined,
        banned: cmdAction === 'set_ban' ? cmdBanState === 'ban' : undefined,
        muteDuration: cmdAction === 'set_mute' ? cmdMuteDuration : undefined,
        reasonCategory: cmdReasonCategory,
        reason: cmdReason,
      });
      setCmdTargetResult(target);
      if (cmdAction !== 'lookup_player') {
        setCmdReason('');
        setNotice({ type: 'ok', text: t('authMsgCmdDone', { nick: target.nickname }) });
      }
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshPlayers = async () => {
    if (!canListAllPlayers) return;
    setNotice(null);
    setBusy(true);
    try {
      setAllPlayers(await fetchAllPlayers(100));
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleInspectPlayer = async (nickname: string, openDeleteConfirm = false) => {
    setCmdTargetNick(nickname);
    setCmdAction('lookup_player');
    setDeleteConfirmUid(null);
    setDeleteReason('');
    setNotice(null);
    setActiveTab('moderation');
    setBusy(true);
    try {
      const target = await runAdminCommand({
        action: 'lookup_player',
        targetNickname: nickname,
      });
      setCmdTargetResult(target);
      if (
        openDeleteConfirm &&
        canDeleteAccount(profile.role, profile.uid, target.role, target.uid, OWNER_DEVELOPER_UID)
      ) {
        setDeleteConfirmUid(target.uid);
      }
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteAccount = async (target: AdminTargetSummary) => {
    if (!canDeleteAccount(profile.role, profile.uid, target.role, target.uid, OWNER_DEVELOPER_UID)) {
      setNotice({ type: 'err', text: t('modErrDeleteOwnerOnly') });
      return;
    }
    setNotice(null);
    setBusy(true);
    try {
      const res = await deletePlayerAccountCompletely({
        targetUid: target.uid,
        targetRole: target.role,
        reason: deleteReason,
      });
      setCmdTargetResult(null);
      setDeleteConfirmUid(null);
      setDeleteReason('');
      setCmdTargetNick('');
      setAllPlayers((prev) => prev.filter((p) => p.uid !== res.deletedUid));
      setRoster((prev) => prev.filter((r) => r.uid !== res.deletedUid));
      setNotice({ type: 'ok', text: t('modOkAccountDeleted', { nick: res.deletedNickname }) });
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleQuickUnbanIp = async (entry: IpBanAdminEntry) => {
    setNotice(null);
    setBusy(true);
    try {
      const reason = (ipUnbanNotes[entry.ipHash] || t('modIpDefaultUnbanReason')).trim();
      const res = await unbanIpAddress({
        actorUid: profile.uid,
        actorNick: profile.nickname,
        actorRole: profile.role,
        ipOrHash: entry.ipHash,
        reason,
      });
      setNotice({ type: 'ok', text: t('modOkIpUnbanned', { ip: res.maskedIp }) });
      setIpBans(await fetchIpBanAdminRecords());
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAnnouncement = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      await createAnnouncement({
        authorUid: profile.uid,
        authorNick: profile.nickname,
        authorRole: profile.role,
        title: annTitle,
        body: annBody,
      });
      setAnnTitle('');
      setAnnBody('');
      setNotice({ type: 'ok', text: t('modOkAnnCreated') });
      await refreshTab('announcements');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAnnouncement = async (ann: AnnouncementItem) => {
    setNotice(null);
    setBusy(true);
    try {
      await setAnnouncementActive(ann.id, !ann.active);
      await refreshTab('announcements');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleAssignRole = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      const res = await setUserRoleByNickname({
        targetNickname: roleNick,
        newRole: roleNew,
        reason: roleReason,
      });
      setRoleNick('');
      setRoleReason('');
      setNotice({ type: 'ok', text: t('modOkRoleUpdated', { nick: res.nickname, role: formatRoleBadge(res.role) }) });
      await refreshTab('roster');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateContest = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      await createContest({
        ownerUid: profile.uid,
        ownerRole: profile.role,
        title: cTitle,
        topic: cTopic,
        goalType: cGoalType,
        goalLabel: cGoalLabel.trim() || goalTypeLabel(cGoalType),
        goalTarget: Number(cGoalTarget) || 0,
        prizeSilver: Number(cPrizeSilver) || 1000,
        durationHours: Number(cDurationHours) || 24,
      });
      setCTitle('');
      setCTopic('');
      setCGoalLabel('');
      setNotice({ type: 'ok', text: t('modOkContestCreated') });
      await refreshTab('contest_creator');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleAwardWinner = async () => {
    if (!selectedContest || !winnerChoiceUid) return;
    setNotice(null);
    setBusy(true);
    try {
      const res = await awardContestWinner({
        contestId: selectedContest.id,
        winnerUid: winnerChoiceUid,
        ownerUid: profile.uid,
        ownerNick: profile.nickname,
        ownerRole: profile.role,
      });
      setNotice({
        type: 'ok',
        text: t('modOkContestAwarded', { nick: res.winnerNick, prize: res.prizeSilver }),
      });
      await refreshTab('contest_creator');
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const targetSummary = cmdTargetResult;
  const targetRole = targetSummary?.role || 'player';
  const targetIsSelf = targetSummary?.uid === profile.uid;
  const isEconomyCmd =
    cmdAction === 'grant_silver' || cmdAction === 'set_level' || cmdAction === 'grant_tank' || cmdAction === 'reset_stats';
  const needsDeputyCat =
    profile.role === 'deputy_chief_admin' &&
    isEconomyCmd &&
    cmdAction !== 'reset_stats' &&
    (!targetSummary || targetRole === 'player');

  return (
    <div className="auth-gate modal-layer" data-testid="moderation-center-modal">
      <div className="panel auth-panel mod-center-panel">
        <div className="mod-header">
          <div>
            <h2>{t('modCenterTitle')}</h2>
            <div className="mod-header-sub">
              <span>{profile.nickname}</span>
              <span className="account-role-tag" style={roleTagStyle(profile.role)}>
                {formatRoleLabel(profile.role)}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="net-close"
            onClick={onClose}
            aria-label={t('btnClose')}
            data-testid="btn-mod-close"
          >
            ✕
          </button>
        </div>

        <div className="mod-tabs" role="tablist">
          {availableTabs.map((tabId) => (
            <button
              key={tabId}
              type="button"
              role="tab"
              aria-selected={activeTab === tabId}
              className={'mod-tab-btn' + (activeTab === tabId ? ' on' : '')}
              onClick={() => {
                setNotice(null);
                setActiveTab(tabId);
              }}
              data-testid={`mod-tab-${tabId}`}
            >
              {tabLabel(tabId)}
            </button>
          ))}
        </div>

        {notice && (
          <div className={'auth-alert ' + (notice.type === 'ok' ? 'auth-alert-ok' : 'auth-alert-err')} role="alert">
            {notice.text}
          </div>
        )}

        {loading && <div className="auth-sub">{t('authAdminLoading')}</div>}

        <div className="mod-body">
          {/* ================ 1. CONTESTS (ALL AUTH USERS) ================ */}
          {activeTab === 'contests' && (
            <div className="mod-split">
              <div className="mod-list-col">
                <div className="mod-sec-title">{t('modContestsListTitle')}</div>
                {contests.length === 0 && <div className="mod-empty">{t('modContestsEmpty')}</div>}
                {contests.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={'mod-item-btn' + (c.id === selectedContestId ? ' on' : '')}
                    onClick={() => {
                      setSelectedContestId(c.id);
                      void loadContestParticipants(c.id, c);
                    }}
                  >
                    <div className="mod-item-top">
                      <b>{c.title}</b>
                      <span className="mod-status-txt">{c.status.toUpperCase()}</span>
                    </div>
                    <div className="mod-item-meta">
                      <span>{t('modContestPrize', { n: c.prizeSilver })}</span>
                      <span>{goalTypeLabel(c.goalType)}</span>
                    </div>
                  </button>
                ))}
              </div>

              <div className="mod-detail-col">
                {selectedContest ? (
                  <>
                    <div className="mod-card">
                      <h3>{selectedContest.title}</h3>
                      <p className="mod-copy">{selectedContest.topic}</p>
                      <div className="mod-kv-row">
                        <span>{t('modContestGoalLabel')}</span>
                        <b>
                          {selectedContest.goalLabel}
                          {selectedContest.goalTarget > 0 ? ` (${selectedContest.goalTarget})` : ''}
                        </b>
                      </div>
                      <div className="mod-kv-row">
                        <span>{t('modContestPrizeLabel')}</span>
                        <b className="gold-txt">{t('authSilverVal', { n: selectedContest.prizeSilver })}</b>
                      </div>
                      <div className="mod-kv-row">
                        <span>{t('modContestEndsLabel')}</span>
                        <b>{formatDateTime(selectedContest.endsAtMs)}</b>
                      </div>
                      {selectedContest.winnerNick && (
                        <div className="mod-winner-callout">
                          {t('modContestWinnerLabel')}: <b>{selectedContest.winnerNick}</b> (+{selectedContest.prizeSilver})
                        </div>
                      )}
                    </div>

                    {selectedContest.status === 'active' && !myContestEntry && (
                      <form onSubmit={handleJoinContest} className="mod-card">
                        <label className="auth-field">
                          <span>{t('modContestJoinNote')}</span>
                          <input
                            type="text"
                            value={joinNote}
                            onChange={(e) => setJoinNote(e.target.value)}
                            placeholder={t('modContestJoinPlaceholder')}
                            maxLength={400}
                            disabled={busy}
                          />
                        </label>
                        <button type="submit" className="btn" disabled={busy} data-testid="btn-join-contest">
                          {busy ? t('authSaving') : t('modContestJoinBtn')}
                        </button>
                      </form>
                    )}

                    <div className="mod-card">
                      <div className="mod-sec-title">
                        {t('modContestStandingsTitle')} ({standings.sorted.length})
                      </div>
                      {standings.sorted.length === 0 ? (
                        <div className="mod-empty">{t('modNoEntries')}</div>
                      ) : (
                        <div className="mod-table">
                          {standings.sorted.map((entry, idx) => (
                            <div
                              key={entry.uid}
                              className={
                                'mod-table-row' +
                                (entry.uid === profile.uid ? ' me' : '') +
                                (standings.recommendedWinner?.uid === entry.uid ? ' leader' : '')
                              }
                            >
                              <span>
                                #{idx + 1} <b>{entry.nickname}</b>
                              </span>
                              <span className="mod-nums">
                                K:{entry.contestKills} · W:{entry.contestWins} · D:{entry.contestDamage} · P:{entry.goalProgress}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="mod-empty">{t('modContestsEmpty')}</div>
                )}
              </div>
            </div>
          )}

          {/* ================ 2. REPORTS ================ */}
          {activeTab === 'reports' && (
            <div className="mod-stack">
              <form onSubmit={handleSubmitReport} className="mod-card">
                <div className="mod-sec-title">{t('modReportSubmitTitle')}</div>
                {hasPriorityReports(profile.role) && (
                  <div className="mod-hint-ok">{t('modSrAdminPriorityHint')}</div>
                )}
                <div className="mod-grid2">
                  <label className="auth-field">
                    <span>{t('authCmdTargetNick')}</span>
                    <input
                      type="text"
                      value={repTargetNick}
                      onChange={(e) => setRepTargetNick(e.target.value)}
                      placeholder={t('authCmdTargetPlaceholder')}
                      minLength={3}
                      maxLength={20}
                      required
                      disabled={busy}
                    />
                  </label>
                  <label className="auth-field">
                    <span>{t('modReportTargetRoleHint')}</span>
                    <select
                      value={repTargetRoleHint}
                      onChange={(e) => setRepTargetRoleHint(e.target.value as AccountRole)}
                      disabled={busy}
                    >
                      <option value="player">{formatRoleLabel('player')}</option>
                      <option value="tester">{formatRoleLabel('tester')}</option>
                      <option value="jr_helper">{formatRoleLabel('jr_helper')}</option>
                      <option value="admin">{formatRoleLabel('admin')}</option>
                      <option value="jr_administrator">{formatRoleLabel('jr_administrator')}</option>
                    </select>
                  </label>
                </div>
                <label className="auth-field">
                  <span>{t('modReportCatLabel')}</span>
                  <select
                    value={repCategory}
                    onChange={(e) => setRepCategory(e.target.value as ReportCategory)}
                    disabled={busy}
                  >
                    <option value="player_abuse">{reportCatLabel('player_abuse')}</option>
                    <option value="cheat">{reportCatLabel('cheat')}</option>
                    <option value="staff_abuse">{reportCatLabel('staff_abuse')}</option>
                    <option value="other">{reportCatLabel('other')}</option>
                  </select>
                </label>
                <label className="auth-field">
                  <span>{t('modReportDescLabel')}</span>
                  <textarea
                    rows={2}
                    value={repDesc}
                    onChange={(e) => setRepDesc(e.target.value)}
                    placeholder={t('modReportDescPlaceholder')}
                    minLength={5}
                    maxLength={800}
                    required
                    disabled={busy}
                  />
                </label>
                <button type="submit" className="btn" disabled={busy} data-testid="btn-submit-report">
                  {busy ? t('authSending') : t('modReportBtnSend')}
                </button>
              </form>

              <div className="mod-sec-title">{t('modReportListTitle')} ({reports.length})</div>
              {reports.length === 0 && <div className="mod-empty">{t('modListEmpty')}</div>}
              {reports.map((r) => {
                const canReviewThis =
                  (r.escalationLevel === 'moderation' && canReviewStandardReports(profile.role)) ||
                  (r.escalationLevel === 'high_command' && canReviewHighReports(profile.role));
                return (
                  <div key={r.id} className={'mod-card' + (r.priority === 'high' ? ' mod-high-prio' : '')}>
                    <div className="mod-item-top">
                      <div>
                        {r.priority === 'high' && (
                          <span className="mod-prio-tag">{t('modPriorityHigh')}</span>
                        )}{' '}
                        <b>{r.reporterNick}</b> → <b>{r.targetNick}</b> ({formatRoleBadge(r.targetRole)})
                      </div>
                      <span className="mod-status-txt">
                        {r.escalationLevel === 'high_command' ? t('modEscHigh') : t('modEscMod')} · {r.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="mod-copy">{reportCatLabel(r.category)}: {r.description}</div>
                    {r.resolutionNote && (
                      <div className="mod-note-line">
                        {t('modResolutionLabel')} ({r.handledByNick || 'staff'}): {r.resolutionNote}
                      </div>
                    )}
                    {canReviewThis && (r.status === 'open' || r.status === 'in_review') && (
                      <div className="mod-inline-actions">
                        <input
                          type="text"
                          value={repReviewNotes[r.id] || ''}
                          onChange={(e) => setRepReviewNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                          placeholder={t('modNotePlaceholder')}
                          disabled={busy}
                        />
                        <button
                          type="button"
                          className="account-chip-btn"
                          onClick={() => handleResolveReport(r, 'resolved')}
                          disabled={busy}
                        >
                          {t('modBtnResolve')}
                        </button>
                        <button
                          type="button"
                          className="admin-demote-btn"
                          onClick={() => handleResolveReport(r, 'rejected')}
                          disabled={busy}
                        >
                          {t('modBtnReject')}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* ================ 3. APPLICATIONS ================ */}
          {activeTab === 'applications' && (
            <div className="mod-stack">
              <form onSubmit={handleSubmitApplication} className="mod-card">
                <div className="mod-sec-title">{t('modAppSubmitTitle')}</div>
                <label className="auth-field">
                  <span>{t('modAppDesiredRole')}</span>
                  <select
                    value={appDesiredRole}
                    onChange={(e) => setAppDesiredRole(e.target.value as DesiredAppRole)}
                    disabled={busy}
                  >
                    <option value="tester">{formatRoleLabel('tester')}</option>
                    <option value="jr_helper">{formatRoleLabel('jr_helper')}</option>
                    <option value="jr_admin">{formatRoleLabel('jr_admin')}</option>
                  </select>
                </label>
                <label className="auth-field">
                  <span>{t('modAppExpLabel')}</span>
                  <input
                    type="text"
                    value={appExperience}
                    onChange={(e) => setAppExperience(e.target.value)}
                    placeholder={t('modAppExpPlaceholder')}
                    minLength={3}
                    maxLength={400}
                    required
                    disabled={busy}
                  />
                </label>
                <label className="auth-field">
                  <span>{t('modAppMotLabel')}</span>
                  <textarea
                    rows={2}
                    value={appMotivation}
                    onChange={(e) => setAppMotivation(e.target.value)}
                    placeholder={t('modAppMotPlaceholder')}
                    minLength={5}
                    maxLength={800}
                    required
                    disabled={busy}
                  />
                </label>
                <button type="submit" className="btn" disabled={busy} data-testid="btn-submit-app">
                  {busy ? t('authSending') : t('modAppBtnSend')}
                </button>
              </form>

              <div className="mod-sec-title">{t('modAppListTitle')} ({apps.length})</div>
              {canReviewApplications(profile.role) && (
                <label className="auth-alias-check">
                  <input
                    type="checkbox"
                    checked={appAutoPromote}
                    onChange={(e) => setAppAutoPromote(e.target.checked)}
                  />
                  <span>{t('modAppAutoPromote')}</span>
                </label>
              )}
              {apps.length === 0 && <div className="mod-empty">{t('modListEmpty')}</div>}
              {apps.map((app) => (
                <div key={app.id} className="mod-card">
                  <div className="mod-item-top">
                    <b>{app.applicantNick} → {formatRoleLabel(app.desiredRole)}</b>
                    <span className="mod-status-txt">{app.status.toUpperCase()}</span>
                  </div>
                  <div className="mod-copy">{app.experience} — {app.motivation}</div>
                  {app.reviewNote && (
                    <div className="mod-note-line">
                      {t('modResolutionLabel')} ({app.reviewedByNick || 'chief'}): {app.reviewNote}
                    </div>
                  )}
                  {canReviewApplications(profile.role) && app.status === 'pending' && (
                    <div className="mod-inline-actions">
                      <input
                        type="text"
                        value={appReviewNotes[app.id] || ''}
                        onChange={(e) => setAppReviewNotes((prev) => ({ ...prev, [app.id]: e.target.value }))}
                        placeholder={t('modNotePlaceholder')}
                        disabled={busy}
                      />
                      <button
                        type="button"
                        className="account-chip-btn"
                        onClick={() => handleReviewApp(app, 'approved')}
                        disabled={busy}
                      >
                        {t('modBtnApprove')}
                      </button>
                      <button
                        type="button"
                        className="admin-demote-btn"
                        onClick={() => handleReviewApp(app, 'rejected')}
                        disabled={busy}
                      >
                        {t('modBtnReject')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* ================ 4. TESTER REPORTS ================ */}
          {activeTab === 'tester' && (
            <div className="mod-stack">
              <form onSubmit={handleSubmitTester} className="mod-card">
                <div className="mod-sec-title">{t('modTesterSubmitTitle')}</div>
                <div className="mod-grid2">
                  <label className="auth-field">
                    <span>{t('authCmdGrantTank')}</span>
                    <select value={trTankId} onChange={(e) => setTrTankId(e.target.value)} disabled={busy}>
                      <optgroup label={t('hangarTabTanks')}>
                        {tankCategoryVehicles.map((tank) => (
                          <option key={tank.id} value={tank.id}>{tank.name}</option>
                        ))}
                      </optgroup>
                      <optgroup label={t('hangarTabArtillery')}>
                        {artyCategoryVehicles.map((tank) => (
                          <option key={tank.id} value={tank.id}>{tank.name}</option>
                        ))}
                      </optgroup>
                    </select>
                  </label>
                  <label className="auth-field">
                    <span>{t('modTesterVerdictLabel')}</span>
                    <select
                      value={trVerdict}
                      onChange={(e) => setTrVerdict(e.target.value as TesterVerdict)}
                      disabled={busy}
                    >
                      <option value="bug">{verdictLabel('bug')}</option>
                      <option value="op_imba">{verdictLabel('op_imba')}</option>
                      <option value="weak">{verdictLabel('weak')}</option>
                      <option value="balanced">{verdictLabel('balanced')}</option>
                    </select>
                  </label>
                </div>
                <label className="auth-field">
                  <span>{t('modFieldTitle')}</span>
                  <input
                    type="text"
                    value={trTitle}
                    onChange={(e) => setTrTitle(e.target.value)}
                    placeholder={t('modTesterTitlePlaceholder')}
                    minLength={3}
                    maxLength={120}
                    required
                    disabled={busy}
                  />
                </label>
                <label className="auth-field">
                  <span>{t('modFieldBody')}</span>
                  <textarea
                    rows={2}
                    value={trDesc}
                    onChange={(e) => setTrDesc(e.target.value)}
                    placeholder={t('modTesterDescPlaceholder')}
                    minLength={5}
                    maxLength={1000}
                    required
                    disabled={busy}
                  />
                </label>
                <button type="submit" className="btn" disabled={busy}>
                  {busy ? t('authSending') : t('modTesterBtnSend')}
                </button>
              </form>

              <div className="mod-sec-title">{t('modTesterListTitle')} ({testerReports.length})</div>
              {testerReports.length === 0 && <div className="mod-empty">{t('modListEmpty')}</div>}
              {testerReports.map((item) => (
                <div key={item.id} className="mod-card">
                  <div className="mod-item-top">
                    <b>{item.title} · [{item.tankId.toUpperCase()}] ({verdictLabel(item.verdict)})</b>
                    <span className="mod-status-txt">{item.status.toUpperCase()}</span>
                  </div>
                  <div className="mod-copy">{item.authorNick}: {item.description}</div>
                  {item.reviewNote && (
                    <div className="mod-note-line">{item.reviewedByNick}: {item.reviewNote}</div>
                  )}
                  {canReviewTesterReports(profile.role) && item.status !== 'closed' && (
                    <div className="mod-inline-actions">
                      <input
                        type="text"
                        value={trReviewNotes[item.id] || ''}
                        onChange={(e) => setTrReviewNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        placeholder={t('modNotePlaceholder')}
                        disabled={busy}
                      />
                      <button
                        type="button"
                        className="account-chip-btn"
                        onClick={() => handleReviewTester(item, 'confirmed')}
                        disabled={busy}
                      >
                        {t('modBtnConfirm')}
                      </button>
                      <button
                        type="button"
                        className="account-chip-btn"
                        onClick={() => handleReviewTester(item, 'fixed')}
                        disabled={busy}
                      >
                        {t('modBtnFixed')}
                      </button>
                      <button
                        type="button"
                        className="admin-demote-btn"
                        onClick={() => handleReviewTester(item, 'closed')}
                        disabled={busy}
                      >
                        {t('btnClose')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* ================ 5. STAFF TASKS ================ */}
          {activeTab === 'tasks' && (
            <div className="mod-stack">
              {rank >= 5 ? (
                <form onSubmit={handleCreateTask} className="mod-card">
                  <div className="mod-sec-title">{t('modTaskCreateTitle')}</div>
                  <div className="mod-hint-warn">{t('modTaskNoPlayerRule')}</div>
                  <label className="auth-field">
                    <span>{t('modTaskAssigneeNick')}</span>
                    <input
                      type="text"
                      value={taskAssigneeNick}
                      onChange={(e) => setTaskAssigneeNick(e.target.value)}
                      placeholder={t('authCmdTargetPlaceholder')}
                      minLength={3}
                      maxLength={20}
                      required
                      disabled={busy}
                    />
                  </label>
                  {roster.length > 0 && (
                    <div className="mod-quick-staff">
                      {roster
                        .filter((r) => getRoleRank(r.role) >= 2 && getRoleRank(r.role) < rank)
                        .slice(0, 8)
                        .map((r) => (
                          <button
                            key={r.uid}
                            type="button"
                            className="account-chip-btn"
                            onClick={() => setTaskAssigneeNick(r.nickname)}
                          >
                            {r.nickname} ({formatRoleBadge(r.role)})
                          </button>
                        ))}
                    </div>
                  )}
                  <label className="auth-field">
                    <span>{t('modFieldTitle')}</span>
                    <input
                      type="text"
                      value={taskTitle}
                      onChange={(e) => setTaskTitle(e.target.value)}
                      minLength={3}
                      maxLength={120}
                      required
                      disabled={busy}
                    />
                  </label>
                  <label className="auth-field">
                    <span>{t('modFieldBody')}</span>
                    <textarea
                      rows={2}
                      value={taskDesc}
                      onChange={(e) => setTaskDesc(e.target.value)}
                      minLength={5}
                      maxLength={800}
                      required
                      disabled={busy}
                    />
                  </label>
                  <button type="submit" className="btn" disabled={busy}>
                    {busy ? t('authSending') : t('modTaskBtnAssign')}
                  </button>
                </form>
              ) : (
                <div className="mod-hint-ok">{t('modTaskHelperHint')}</div>
              )}

              <div className="mod-sec-title">{t('modTaskListTitle')} ({tasks.length})</div>
              {tasks.length === 0 && <div className="mod-empty">{t('modListEmpty')}</div>}
              {tasks.map((task) => (
                <div key={task.id} className="mod-card">
                  <div className="mod-item-top">
                    <b>{task.title}</b>
                    <span className="mod-status-txt">{task.status.toUpperCase()}</span>
                  </div>
                  <div className="mod-item-meta">
                    <span>{task.assignerNick} ({formatRoleBadge(task.assignerRole)}) → {task.assigneeNick} ({formatRoleBadge(task.assigneeRole)})</span>
                  </div>
                  <div className="mod-copy">{task.description}</div>
                  {task.completionNote && <div className="mod-note-line">{task.completionNote}</div>}
                  {task.status !== 'done' && task.status !== 'cancelled' && (
                    <div className="mod-inline-actions">
                      {task.assigneeUid === profile.uid && (
                        <>
                          <input
                            type="text"
                            value={taskDoneNotes[task.id] || ''}
                            onChange={(e) => setTaskDoneNotes((prev) => ({ ...prev, [task.id]: e.target.value }))}
                            placeholder={t('modNotePlaceholder')}
                            disabled={busy}
                          />
                          {task.status === 'pending' && (
                            <button
                              type="button"
                              className="account-chip-btn"
                              onClick={() => handleTaskStatus(task, 'in_progress')}
                              disabled={busy}
                            >
                              {t('modBtnInProgress')}
                            </button>
                          )}
                          <button
                            type="button"
                            className="account-chip-btn"
                            onClick={() => handleTaskStatus(task, 'done')}
                            disabled={busy}
                          >
                            {t('modBtnDone')}
                          </button>
                        </>
                      )}
                      {(task.assignerUid === profile.uid || rank >= 8) && (
                        <button
                          type="button"
                          className="admin-demote-btn"
                          onClick={() => handleTaskStatus(task, 'cancelled')}
                          disabled={busy}
                        >
                          {t('netBtnCancel')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* ================ 6. MODERATION ACTIONS ================ */}
          {activeTab === 'moderation' && (
            <div className="mod-stack">
              <form onSubmit={handleAdminCommand} className="mod-card">
                <div className="mod-hint-ok">
                  {rank >= 13
                    ? t('modScopeOwner')
                    : rank === 12
                      ? t('modScopeChief')
                      : rank === 11
                        ? t('modScopeDeputy')
                        : rank >= 8
                          ? t('modScopeAdmin8')
                          : t('modScopeAdmin5')}
                </div>
                <div className="mod-ip-row" data-testid="mod-first-launch-row">
                  <span>{t('modTestFirstLaunchLabel')}</span>
                  <button
                    type="button"
                    className="account-chip-btn"
                    onClick={async () => {
                      setBusy(true);
                      try {
                        onClose();
                        await logoutAccount();
                        applySettingsPatch(
                          {
                            languageChosen: false,
                            rulesAccepted: false,
                            controlChosen: false,
                            benchmarkHintSeen: false,
                            tutorial: {
                              ...settings.tutorial,
                              completed: false,
                              skipped: false,
                            },
                          },
                          true,
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                    disabled={busy}
                    data-testid="mod-btn-test-first-launch"
                  >
                    {t('modTestFirstLaunchBtn')}
                  </button>
                </div>
                {rank >= 8 && (
                  <div className="mod-ip-row" data-testid="mod-own-ip-row">
                    <span>
                      <b>{t('modOwnIpLabel')}</b>{' '}
                      {ownIpInfo?.ip ? `${ownIpInfo.ip} (${ownIpInfo.maskedIp})` : t('modOwnIpDetecting')}
                    </span>
                    <button
                      type="button"
                      className="account-chip-btn"
                      onClick={() => {
                        setBusy(true);
                        void recordUserIpPrivate(profile.uid, true)
                          .then((info) => setOwnIpInfo(info))
                          .finally(() => setBusy(false));
                      }}
                      disabled={busy}
                      data-testid="mod-btn-refresh-own-ip"
                    >
                      {t('modOwnIpRefresh')}
                    </button>
                  </div>
                )}

                <label className="auth-field">
                  <span>{t('authCmdTargetNick')}</span>
                  <input
                    type="text"
                    value={cmdTargetNick}
                    onChange={(e) => setCmdTargetNick(e.target.value)}
                    placeholder={t('authCmdTargetPlaceholder')}
                    minLength={cmdAction === 'ban_ip' || cmdAction === 'unban_ip' ? undefined : 3}
                    maxLength={20}
                    required={cmdAction !== 'ban_ip' && cmdAction !== 'unban_ip'}
                    disabled={busy}
                    data-testid="mod-cmd-target"
                  />
                </label>

                <label className="auth-field">
                  <span>{t('authCmdLabel')}</span>
                  <select
                    value={cmdAction}
                    onChange={(e) => setCmdAction(e.target.value as AdminCmdAction)}
                    disabled={busy}
                    data-testid="mod-cmd-select"
                  >
                    <option value="lookup_player">{t('authCmdOptLookup')}</option>
                    <option value="set_mute">{t('modCmdOptMute')}</option>
                    {rank >= 8 && <option value="set_ban">{t('authCmdOptBan')}</option>}
                    {rank >= 8 && <option value="ban_ip">{t('modCmdOptBanIp')}</option>}
                    {rank >= 8 && <option value="unban_ip">{t('modCmdOptUnbanIp')}</option>}
                    {rank >= 9 && <option value="grant_silver">{t('authCmdOptSilver')}</option>}
                    {rank >= 9 && <option value="set_level">{t('authCmdOptLevel')}</option>}
                    {rank >= 9 && <option value="grant_tank">{t('authCmdOptTank')}</option>}
                    {rank >= 9 && <option value="reset_stats">{t('authCmdOptResetStats')}</option>}
                  </select>
                </label>

                {cmdAction === 'set_mute' && (
                  <label className="auth-field">
                    <span>{t('modMuteDurationLabel')}</span>
                    <select
                      value={cmdMuteDuration}
                      onChange={(e) => setCmdMuteDuration(e.target.value as MuteDurationId)}
                      disabled={busy}
                    >
                      {MUTE_DURATIONS.map((d) => (
                        <option key={d.id} value={d.id}>{muteDurationLabel(d.id)}</option>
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

                {(cmdAction === 'ban_ip' || cmdAction === 'unban_ip') && (
                  <label className="auth-field">
                    <span>{t('modIpInputLabel')}</span>
                    <input
                      type="text"
                      value={cmdIpInput}
                      onChange={(e) => setCmdIpInput(e.target.value)}
                      placeholder={t('modIpInputPlaceholder')}
                      maxLength={64}
                      required={!cmdTargetNick.trim()}
                      disabled={busy}
                      data-testid="mod-cmd-ip-input"
                    />
                  </label>
                )}

                {cmdAction === 'ban_ip' && (
                  <label className="auth-field">
                    <span>{t('modIpDurationLabel')}</span>
                    <select
                      value={cmdIpDuration}
                      onChange={(e) => setCmdIpDuration(e.target.value as IpBanDurationId)}
                      disabled={busy}
                      data-testid="mod-cmd-ip-duration"
                    >
                      {IP_BAN_DURATIONS.map((d) => (
                        <option key={d.id} value={d.id}>{ipBanDurationLabel(d.id)}</option>
                      ))}
                    </select>
                  </label>
                )}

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
                      <option value="__all_artillery__">{t('authCmdOptAllArtillery')}</option>
                      <optgroup label={t('hangarTabTanks')}>
                        {tankCategoryVehicles.map((tank) => (
                          <option key={tank.id} value={tank.id}>
                            {tank.name} ({tank.id})
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label={t('hangarTabArtillery')}>
                        {artyCategoryVehicles.map((tank) => (
                          <option key={tank.id} value={tank.id}>
                            {tank.name} ({tank.id})
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </label>
                )}

                {needsDeputyCat && (
                  <label className="auth-field">
                    <span>{t('modDeputyReasonCatLabel')}</span>
                    <select
                      value={cmdReasonCategory}
                      onChange={(e) => setCmdReasonCategory(e.target.value as DeputyReasonCategory)}
                      disabled={busy}
                    >
                      {DEPUTY_PLAYER_REASON_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>{deputyReasonLabel(cat)}</option>
                      ))}
                    </select>
                  </label>
                )}

                {cmdAction !== 'lookup_player' && (
                  <label className="auth-field">
                    <span>{t('modReasonFieldLabel')}</span>
                    <input
                      type="text"
                      value={cmdReason}
                      onChange={(e) => setCmdReason(e.target.value)}
                      placeholder={t('modReasonPlaceholder')}
                      minLength={needsDeputyCat ? 5 : 3}
                      maxLength={300}
                      required
                      disabled={busy}
                      data-testid="mod-cmd-reason"
                    />
                  </label>
                )}

                {targetSummary && cmdAction === 'set_mute' && !canMuteTarget(profile.role, targetRole, targetIsSelf) && (
                  <div className="auth-alert auth-alert-err">{t('modErrMuteScopeDenied')}</div>
                )}
                {targetSummary && cmdAction === 'set_ban' && !canBanTarget(profile.role, targetRole, targetIsSelf) && (
                  <div className="auth-alert auth-alert-err">{t('modErrBanScopeDenied')}</div>
                )}
                {targetSummary &&
                  isEconomyCmd &&
                  !canGrantEconomyTo(profile.role, targetRole, targetIsSelf, cmdAction as 'grant_silver').ok && (
                    <div className="auth-alert auth-alert-err">{t('modErrEconomyScopeDenied')}</div>
                  )}

                <button type="submit" className="btn" disabled={busy} data-testid="mod-cmd-exec">
                  {busy ? t('authCmdExecuting') : t('authCmdBtnExecute')}
                </button>
              </form>

              {targetSummary && (
                <div className="admin-target-card" data-testid="mod-target-card">
                  <div>
                    <b>{t('authTargetNick')}</b> {targetSummary.nickname}{' '}
                    <span className="account-role-tag" style={roleTagStyle(targetSummary.role)}>
                      {formatRoleLabel(targetSummary.role)}
                    </span>
                  </div>
                  <div>
                    <b>{t('authTargetLevel')}</b> {targetSummary.level} · <b>{t('authTargetSilver')}</b>{' '}
                    {targetSummary.money}
                  </div>
                  <div>
                    <b>{t('authTargetEmailVer')}</b> {targetSummary.emailVerified ? t('authYes') : t('authNo')} ·{' '}
                    <b>{t('authTargetBan')}</b> {targetSummary.banned ? t('authYes') : t('authNo')} ·{' '}
                    <b>{t('modTargetMute')}</b>{' '}
                    {isProfileMutedNow(targetSummary)
                      ? `${targetSummary.mutedPermanent ? t('modMutePerm') : formatDateTime(targetSummary.mutedUntilMs)} (${targetSummary.muteReason})`
                      : t('authNo')}
                  </div>
                  {rank >= 8 && (
                    <div className="mod-ip-row">
                      <b>{t('modTargetLastIp')}</b>{' '}
                      {targetSummary.lastIp
                        ? `${targetSummary.lastIp} (${targetSummary.maskedIp || ''})`
                        : t('modTargetIpNone')}
                      {targetSummary.lastIp && canBanTarget(profile.role, targetSummary.role, targetIsSelf) && (
                        <button
                          type="button"
                          className="admin-demote-btn"
                          onClick={() => {
                            setCmdAction('ban_ip');
                            setCmdTargetNick(targetSummary.nickname);
                            setCmdIpInput(targetSummary.lastIp || '');
                          }}
                          disabled={busy}
                          data-testid="btn-quick-ban-target-ip"
                        >
                          {t('modBtnQuickBanIp')}
                        </button>
                      )}
                    </div>
                  )}
                  <div>
                    <b>{t('authTargetTanks', { n: targetSummary.ownedTanks.length })}</b>{' '}
                    {targetSummary.ownedTanks.join(', ')}
                  </div>
                  {canDeleteAccount(
                    profile.role,
                    profile.uid,
                    targetSummary.role,
                    targetSummary.uid,
                    OWNER_DEVELOPER_UID,
                  ) && (
                    <div className="mod-delete-bar">
                      {deleteConfirmUid !== targetSummary.uid ? (
                        <button
                          type="button"
                          className="mod-delete-btn"
                          onClick={() => {
                            setDeleteConfirmUid(targetSummary.uid);
                            setDeleteReason('');
                          }}
                          disabled={busy}
                          data-testid="btn-delete-account-open"
                        >
                          {t('modBtnDeleteAccount')}
                        </button>
                      ) : (
                        <div className="mod-delete-confirm-box" data-testid="delete-account-confirm-box">
                          <div className="mod-delete-confirm-title">{t('modDeleteConfirmTitle')}</div>
                          <div className="mod-delete-confirm-hint">
                            {t('modDeleteConfirmHint', { nick: targetSummary.nickname })}
                          </div>
                          <input
                            type="text"
                            className="mod-players-search"
                            value={deleteReason}
                            onChange={(e) => setDeleteReason(e.target.value)}
                            placeholder={t('modDeleteReasonPlaceholder')}
                            maxLength={300}
                            disabled={busy}
                            data-testid="input-delete-account-reason"
                          />
                          <div className="mod-delete-confirm-actions">
                            <button
                              type="button"
                              className="mod-delete-btn is-solid"
                              onClick={() => handleConfirmDeleteAccount(targetSummary)}
                              disabled={busy || deleteReason.trim().length < 3}
                              data-testid="btn-delete-account-confirm"
                            >
                              {busy ? t('modDeletingAccount') : t('modDeleteBtnConfirm')}
                            </button>
                            <button
                              type="button"
                              className="mod-players-refresh-btn"
                              onClick={() => {
                                setDeleteConfirmUid(null);
                                setDeleteReason('');
                              }}
                              disabled={busy}
                              data-testid="btn-delete-account-cancel"
                            >
                              {t('modDeleteBtnCancel')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {rank >= 8 && (
                <div className="mod-card" data-testid="ip-bans-section">
                  <div className="mod-sec-title">{t('modIpBansTitle')} ({ipBans.length})</div>
                  {ipBans.length === 0 && <div className="mod-empty">{t('modListEmpty')}</div>}
                  {ipBans.map((entry) => {
                    const activeNow = isIpBanActive(entry);
                    return (
                      <div key={entry.ipHash} className="mod-audit-row">
                        <div className="mod-item-top">
                          <b>{entry.ip} ({entry.maskedIp})</b>
                          <span className="mod-status-txt">
                            {activeNow
                              ? entry.permanent
                                ? t('modMutePerm')
                                : formatDateTime(entry.expiresAtMs || 0)
                              : t('modIpStatusInactive')}
                          </span>
                        </div>
                        <div className="mod-item-meta">
                          <span>
                            {entry.targetNick ? `${entry.targetNick} · ` : ''}
                            {entry.reason} · {entry.bannedByNick}
                          </span>
                        </div>
                        {activeNow && (
                          <div className="mod-inline-actions">
                            <input
                              type="text"
                              value={ipUnbanNotes[entry.ipHash] || ''}
                              onChange={(e) =>
                                setIpUnbanNotes((prev) => ({ ...prev, [entry.ipHash]: e.target.value }))
                              }
                              placeholder={t('modReasonPlaceholder')}
                              maxLength={300}
                              disabled={busy}
                            />
                            <button
                              type="button"
                              className="account-chip-btn"
                              onClick={() => void handleQuickUnbanIp(entry)}
                              disabled={busy}
                              data-testid={`btn-unban-ip-${entry.ipHash.slice(0, 8)}`}
                            >
                              {t('modBtnUnbanIp')}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================ 7. ANNOUNCEMENTS ================ */}
          {activeTab === 'announcements' && canCreateAnnouncement(profile.role) && (
            <div className="mod-stack">
              <form onSubmit={handleCreateAnnouncement} className="mod-card">
                <div className="mod-sec-title">{t('modAnnCreateTitle')}</div>
                <div className="mod-hint-ok">{t('modAnnUnseenHint')}</div>
                <label className="auth-field">
                  <span>{t('modFieldTitle')}</span>
                  <input
                    type="text"
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    minLength={3}
                    maxLength={120}
                    required
                    disabled={busy}
                  />
                </label>
                <label className="auth-field">
                  <span>{t('modFieldBody')}</span>
                  <textarea
                    rows={3}
                    value={annBody}
                    onChange={(e) => setAnnBody(e.target.value)}
                    minLength={5}
                    maxLength={1500}
                    required
                    disabled={busy}
                  />
                </label>
                <button type="submit" className="btn" disabled={busy}>
                  {busy ? t('authSaving') : t('modAnnBtnPublish')}
                </button>
              </form>

              <div className="mod-sec-title">{t('modAnnListTitle')} ({announcements.length})</div>
              {announcements.map((ann) => (
                <div key={ann.id} className="mod-card">
                  <div className="mod-item-top">
                    <b>{ann.title}</b>
                    <button
                      type="button"
                      className="account-chip-btn"
                      onClick={() => handleToggleAnnouncement(ann)}
                      disabled={busy}
                    >
                      {ann.active ? t('modBtnArchive') : t('modBtnActivate')}
                    </button>
                  </div>
                  <div className="mod-item-meta">
                    <span>{ann.authorNick} ({formatRoleBadge(ann.authorRole)})</span>
                    <span>{ann.active ? 'ACTIVE' : 'ARCHIVED'}</span>
                  </div>
                  <div className="mod-copy">{ann.body}</div>
                </div>
              ))}
            </div>
          )}

          {/* ================ 8. ROSTER & AUDIT LOGS ================ */}
          {activeTab === 'roster' && (
            <div className="mod-stack">
              {assignableRoles.length > 0 && (
                <form onSubmit={handleAssignRole} className="mod-card">
                  <div className="mod-sec-title">{t('modRoleAssignTitle')}</div>
                  <div className="mod-grid2">
                    <label className="auth-field">
                      <span>{t('authCmdTargetNick')}</span>
                      <input
                        type="text"
                        value={roleNick}
                        onChange={(e) => setRoleNick(e.target.value)}
                        placeholder={t('authCmdTargetPlaceholder')}
                        minLength={3}
                        maxLength={20}
                        required
                        disabled={busy}
                      />
                    </label>
                    <label className="auth-field">
                      <span>{t('modRoleSelectLabel')}</span>
                      <select
                        value={roleNew}
                        onChange={(e) => setRoleNew(e.target.value as AccountRole)}
                        disabled={busy}
                      >
                        {assignableRoles.map((r) => (
                          <option key={r} value={r}>{formatRoleLabel(r)}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="auth-field">
                    <span>{t('modReasonFieldLabel')}</span>
                    <input
                      type="text"
                      value={roleReason}
                      onChange={(e) => setRoleReason(e.target.value)}
                      placeholder={t('modReasonPlaceholder')}
                      minLength={3}
                      maxLength={300}
                      required
                      disabled={busy}
                    />
                  </label>
                  <button type="submit" className="btn" disabled={busy}>
                    {busy ? t('authSaving') : t('modRoleBtnApply')}
                  </button>
                </form>
              )}

              <div className="mod-sec-title">{t('modRosterTitle')} ({roster.length})</div>
              <div className="admin-list" data-testid="admin-roster-list">
                {roster.length === 0 && <div className="mod-empty">{t('authAdminEmpty')}</div>}
                {roster.map((entry) => (
                  <div key={entry.uid} className="admin-row">
                    <div className="admin-row-info">
                      <b>{entry.nickname}</b>
                      <span className="account-role-tag" style={roleTagStyle(entry.role)}>
                        {formatRoleBadge(entry.role)}
                      </span>
                      <span className="admin-row-meta">
                        {t('authAdminAssignedBy', { by: entry.assignedBy || 'system' })}
                      </span>
                    </div>
                    {canAssignRole(profile.role, entry.role, 'player', entry.uid === profile.uid) && (
                      <button
                        type="button"
                        className="admin-demote-btn"
                        onClick={() => {
                          setRoleNick(entry.nickname);
                          setRoleNew('player');
                          setRoleReason('Снятие с должности');
                        }}
                        disabled={busy}
                      >
                        {t('authAdminBtnDemote')}
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {canListAllPlayers && (
                <div className="mod-players-section" data-testid="admin-all-players-section">
                  <div className="mod-sec-title">
                    {t('modPlayersTitle')} ({filteredPlayers.length} / {allPlayers.length})
                  </div>
                  <div className="mod-players-toolbar">
                    <input
                      type="text"
                      className="mod-players-search"
                      value={playerSearch}
                      onChange={(e) => setPlayerSearch(e.target.value)}
                      placeholder={t('modPlayersSearchPlaceholder')}
                      aria-label={t('modPlayersSearchPlaceholder')}
                    />
                    <button
                      type="button"
                      className="mod-players-refresh-btn"
                      onClick={handleRefreshPlayers}
                      disabled={busy || loading}
                    >
                      {t('modPlayersRefreshBtn')}
                    </button>
                  </div>
                  <div className="mod-players-meta-note">
                    {t('modPlayersCountNote', {
                      shown: filteredPlayers.length,
                      total: allPlayers.length,
                      limit: 100,
                    })}
                  </div>
                  <div className="mod-players-list" data-testid="admin-all-players-list">
                    {filteredPlayers.length === 0 && (
                      <div className="mod-empty">{t('modPlayersEmpty')}</div>
                    )}
                    {filteredPlayers.map((p) => {
                      const isMuted = isProfileMutedNow(p);
                      const statusKey = p.banned
                        ? 'modPlayersStatusBanned'
                        : isMuted
                          ? 'modPlayersStatusMuted'
                          : 'modPlayersStatusActive';
                      const statusClass = p.banned
                        ? 'is-banned'
                        : isMuted
                          ? 'is-muted'
                          : 'is-active';
                      return (
                        <div key={p.uid} className="mod-player-row">
                          <div className="mod-player-row-main">
                            <div className="mod-player-row-head">
                              <b className="mod-player-name">{p.nickname}</b>
                              <span className="account-role-tag" style={roleTagStyle(p.role)}>
                                {formatRoleBadge(p.role)}
                              </span>
                              <span className={`mod-player-status ${statusClass}`}>
                                {t(statusKey)}
                              </span>
                            </div>
                            <div className="mod-player-meta">
                              {t('modPlayersMetaLine', {
                                level: p.level,
                                silver: p.money,
                                tanks: p.ownedTanks.length,
                                matches: p.stats.matches,
                                kills: p.stats.kills,
                              })}
                            </div>
                          </div>
                          <div className="mod-player-row-actions">
                            <button
                              type="button"
                              className="mod-player-open-btn"
                              onClick={() => handleInspectPlayer(p.nickname, false)}
                              disabled={busy}
                            >
                              {t('modPlayersBtnSelect')}
                            </button>
                            {canDeleteAccount(
                              profile.role,
                              profile.uid,
                              p.role,
                              p.uid,
                              OWNER_DEVELOPER_UID,
                            ) && (
                              <button
                                type="button"
                                className="mod-delete-btn is-compact"
                                onClick={() => handleInspectPlayer(p.nickname, true)}
                                disabled={busy}
                                data-testid={`btn-delete-row-${p.uid}`}
                              >
                                {t('modBtnDeleteShort')}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="mod-sec-title">
                {t('modAuditTitle')} ({auditLogs.length})
                {!canViewAllAuditLogs(profile.role) && ` · ${t('modAuditOwnOnly')}`}
              </div>
              <div className="mod-audit-list">
                {auditLogs.length === 0 && <div className="mod-empty">{t('modListEmpty')}</div>}
                {auditLogs.slice(0, 35).map((log) => (
                  <div key={log.id} className="mod-audit-row">
                    <div className="mod-item-top">
                      <span>
                        <b>{log.actorNick}</b> ({formatRoleBadge(log.actorRole)}) →{' '}
                        <b>{log.targetNick || '—'}</b> · <code>{log.action}</code>{' '}
                        {log.details ? `[${log.details}]` : ''}
                      </span>
                      <span className="mod-nums">{formatDateTime(log.createdAtMs)}</span>
                    </div>
                    <div className="mod-note-line">
                      {log.reasonCategory ? `[${log.reasonCategory}] ` : ''}{log.reason}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ================ 9. OWNER CONTEST CREATOR ================ */}
          {activeTab === 'contest_creator' && canCreateContest(profile.role) && (
            <div className="mod-split">
              <form onSubmit={handleCreateContest} className="mod-list-col mod-card">
                <div className="mod-sec-title">{t('modCreatorFormTitle')}</div>
                <label className="auth-field">
                  <span>{t('modFieldTitle')}</span>
                  <input
                    type="text"
                    value={cTitle}
                    onChange={(e) => setCTitle(e.target.value)}
                    minLength={3}
                    maxLength={120}
                    required
                    disabled={busy}
                  />
                </label>
                <label className="auth-field">
                  <span>{t('modCreatorTopicLabel')}</span>
                  <textarea
                    rows={2}
                    value={cTopic}
                    onChange={(e) => setCTopic(e.target.value)}
                    minLength={5}
                    maxLength={1200}
                    required
                    disabled={busy}
                  />
                </label>
                <label className="auth-field">
                  <span>{t('modCreatorGoalTypeLabel')}</span>
                  <select
                    value={cGoalType}
                    onChange={(e) => setCGoalType(e.target.value as ContestGoalType)}
                    disabled={busy}
                  >
                    <option value="most_kills">{goalTypeLabel('most_kills')}</option>
                    <option value="most_wins">{goalTypeLabel('most_wins')}</option>
                    <option value="most_damage">{goalTypeLabel('most_damage')}</option>
                    <option value="target_kills">{goalTypeLabel('target_kills')}</option>
                    <option value="target_wins">{goalTypeLabel('target_wins')}</option>
                    <option value="custom_manual">{goalTypeLabel('custom_manual')}</option>
                  </select>
                </label>
                <label className="auth-field">
                  <span>{t('modCreatorGoalCustomLabel')}</span>
                  <input
                    type="text"
                    value={cGoalLabel}
                    onChange={(e) => setCGoalLabel(e.target.value)}
                    placeholder={goalTypeLabel(cGoalType)}
                    maxLength={160}
                    disabled={busy}
                  />
                </label>
                {(cGoalType === 'target_kills' || cGoalType === 'target_wins') && (
                  <label className="auth-field">
                    <span>{t('modCreatorTargetValLabel')}</span>
                    <input
                      type="number"
                      min={1}
                      value={cGoalTarget}
                      onChange={(e) => setCGoalTarget(e.target.value)}
                      required
                      disabled={busy}
                    />
                  </label>
                )}
                <div className="mod-grid2">
                  <label className="auth-field">
                    <span>{t('modCreatorPrizeLabel')}</span>
                    <input
                      type="number"
                      min={1}
                      value={cPrizeSilver}
                      onChange={(e) => setCPrizeSilver(e.target.value)}
                      required
                      disabled={busy}
                    />
                  </label>
                  <label className="auth-field">
                    <span>{t('modCreatorHoursLabel')}</span>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={cDurationHours}
                      onChange={(e) => setCDurationHours(e.target.value)}
                      required
                      disabled={busy}
                    />
                  </label>
                </div>
                <button type="submit" className="btn" disabled={busy}>
                  {busy ? t('authSaving') : t('modCreatorBtnLaunch')}
                </button>
              </form>

              <div className="mod-detail-col">
                <div className="mod-sec-title">{t('modCreatorManageTitle')}</div>
                {contests.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={'mod-item-btn' + (c.id === selectedContestId ? ' on' : '')}
                    onClick={() => {
                      setSelectedContestId(c.id);
                      void loadContestParticipants(c.id, c);
                    }}
                  >
                    <div className="mod-item-top">
                      <b>{c.title}</b>
                      <span className="mod-status-txt">{c.status.toUpperCase()}</span>
                    </div>
                    <div className="mod-item-meta">
                      <span>{goalTypeLabel(c.goalType)}</span>
                      <span>+{c.prizeSilver}</span>
                    </div>
                  </button>
                ))}

                {selectedContest && (
                  <div className="mod-card">
                    <div className="mod-sec-title">{t('modCreatorWinnerDetectTitle')}</div>
                    {standings.recommendedWinner ? (
                      <div className="mod-winner-callout">
                        {t('modCreatorRecWinner')}: <b>{standings.recommendedWinner.nickname}</b> (
                        {t('modContestScoreSummary', {
                          kills: standings.recommendedWinner.contestKills,
                          wins: standings.recommendedWinner.contestWins,
                          dmg: standings.recommendedWinner.contestDamage,
                        })}
                        )
                      </div>
                    ) : (
                      <div className="mod-empty">{t('modNoEntries')}</div>
                    )}

                    {selectedContest.status !== 'awarded' && standings.sorted.length > 0 && (
                      <>
                        <label className="auth-field">
                          <span>{t('modCreatorPickWinner')}</span>
                          <select
                            value={winnerChoiceUid}
                            onChange={(e) => setWinnerChoiceUid(e.target.value)}
                            disabled={busy}
                          >
                            {standings.sorted.map((entry) => (
                              <option key={entry.uid} value={entry.uid}>
                                {entry.nickname} — P:{entry.goalProgress} (K:{entry.contestKills}, W:{entry.contestWins}, D:{entry.contestDamage})
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="mod-inline-actions">
                          <button
                            type="button"
                            className="btn"
                            onClick={handleAwardWinner}
                            disabled={busy || !winnerChoiceUid}
                          >
                            {t('modCreatorBtnAward')}
                          </button>
                          {selectedContest.status === 'active' && (
                            <button
                              type="button"
                              className="btn dim"
                              onClick={() => void updateContestStatus(selectedContest.id, 'ended').then(() => refreshTab('contest_creator'))}
                              disabled={busy}
                            >
                              {t('modCreatorBtnEnd')}
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
