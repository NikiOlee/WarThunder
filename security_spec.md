# Security Specification — IRON & SKY (14-Tier RBAC & Moderation Center)

## 1. Data Invariants
- **14-Tier Role Hierarchy (`roleRank` 0..13)**:
  `player` (0) < `tester` (1) < `jr_helper` (2) < `helper` (3) < `sr_helper` (4) < `jr_admin` (5) < `admin` (6) < `sr_admin` (7) < `jr_administrator` (8) < `administrator` (9) < `sr_administrator` (10) < `deputy_chief_admin` (11) < `chief_admin` (12) < `owner` (13).
- `/users/{userId}` can only be created for `request.auth.uid == userId` with `role == 'player'`, `money == 0`, `level == 1`, `xp == 0`, `banned == false`, no mute fields, and atomic `/nicknames/{nicknameLower}` reservation (`existsAfter()`).
- **Mute Enforcement**: `jr_admin..sr_administrator` (`5..10`) may mute/unmute ONLY `player` (`0`); `deputy_chief_admin` (`11`) may mute/unmute `player..sr_helper` (`0..4`); `chief_admin` (`12`) may mute/unmute everyone below Deputy (`0..10`); `owner` (`13`) may mute/unmute everyone `< 13`. Every mute requires a non-empty `muteReason` (`>= 3` chars). Chat collections enforce `!isMuted` server-side.
- **Ban Enforcement**: `jr_administrator..sr_administrator` (`8..10`) may ban/unban ONLY `player` (`0`); `deputy_chief_admin` (`11`) may ban/unban `0..4`; `chief_admin` (`12`) may ban/unban `0..10`; `owner` (`13`) may ban/unban `< 13`.
- **Economy / Level / Tank Grants**: `administrator` & `sr_administrator` (`9..10`) may grant test funds/tanks to `tester` (`1`) or inspect/reset stats; `deputy_chief_admin` (`11`) may grant silver/levels/tanks to self or `<= 11` (never `chief_admin`/`owner`); `chief_admin` (`12`) may grant to self or `< 13`; `owner` (`13`) may grant to self or `< 13`.
- **Staff Tasks (`staffTasks`)**: `assigneeRole != 'player'` and `roleRank(assigneeRole) < roleRank(assignerRole)` enforced strictly in `firestore.rules`. No admin may command regular players.
- **Startup Announcements (`announcements` + `seenAnnouncements`)**: Only `sr_admin`+ (`>= 7`) may publish announcements; `/users/{userId}/seenAnnouncements/{id}` is owner-only.
- **Complaints (`reports`)**: Any verified non-banned account may file a complaint; `priority == 'high'` is server-enforced for `sr_administrator`+ (`>= 10`). Only `jr_administrator`+ (`>= 8`) may read/review others' complaints.
- **Applications (`applications`)**: Only `chief_admin` (`12`) and `owner` (`13`) may list/review applications.
- **Contests (`contests` + `entries`)**: Only `owner` (`13`) may create/update contests and award prizes.

## 2. Dirty Dozen Attack Payloads (Must Return PERMISSION_DENIED)
1. Player (`rank 0`) creating `/users/{uid}` with `role: 'owner'` or `role: 'chief_admin'`.
2. Player or Helper (`rank < 5`) updating another user's `mutedPermanent` or `mutedUntil`.
3. `jr_admin` (`5`) or `sr_admin` (`7`) trying to mute a `helper` or ban a `player`.
4. `jr_administrator` (`8`) trying to ban a `helper` or `jr_admin`.
5. `deputy_chief_admin` (`11`) trying to mute, ban, or alter a `chief_admin` or `owner`.
6. Any muted user (`mutedPermanent: true` or `mutedUntil > request.time`) writing to `/parties/{id}/chat` or `/matches/{id}/chatAll`.
7. Any admin (`jr_admin`..`owner`) creating a `/staffTasks/{id}` assigned to a user with `role: 'player'` or equal/higher staff rank.
8. `sr_admin` (`7`) or `jr_helper` (`2`) trying to `create` a document in `/contests/{id}` (Owner-only).
9. `admin` (`6`) trying to `create` a startup announcement in `/announcements/{id}` (requires `sr_admin` rank >= 7).
10. `sr_administrator` (`10`) or `deputy_chief_admin` (`11`) trying to approve `/applications/{id}` (requires `chief_admin` >= 12).
11. Player trying to forge `priority: 'high'` on `/reports/{id}` or fake `[ВЛАДЕЛЕЦ]` role in chat messages.
12. Ghost/shadow field injection (e.g. `{ extraAdmin: true }`) on any collection or `/users/{uid}` update.
