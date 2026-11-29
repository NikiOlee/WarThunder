# Security Specification — IRON & SKY (Firebase Spark Tier)

## 1. Data Invariants
- Every `/users/{userId}` document can only be created for `request.auth.uid == userId`, with `role == 'player'`, `money == 0`, `level == 1`, `xp == 0`, `banned == false`, `ownedTanks == ['t55']`, `selectedTankId == 't55'`, and an atomic `/nicknames/{nicknameLower}` reservation enforced via `existsAfter()`.
- Player self-service saves keep the 100M money ceiling; owner/admin commands may set any non-negative money value (up to the JS safe-integer limit).
- `uid`, `nickname`, `nicknameLower`, and `createdAt` are immutable after creation; `/nicknames/{nicknameLower}` is append-only (`update` and `delete` denied), preventing impersonation or nickname theft.
- `/users` collection `list` queries are forbidden (`allow list: if false`) to prevent profile enumeration or PII leaks.
- Initial `owner` bootstrap (`/system/adminBootstrap` + `/admins/{uid}` + `role: 'owner'`) is restricted strictly to verified email `nikitakorch08@gmail.com` (`request.auth.token.email_verified == true`) and can happen only once (`!exists(/system/adminBootstrap)`). It is never granted by nickname alone.
- Only `isOwnerRole()` can promote or demote `/admins/{uid}` (`role: 'admin'`) or update `/system/adminRoster`. Regular `admin` accounts can view `/system/adminRoster` and execute all moderation/economy commands on `player` and `admin` accounts (`existing().role in ['player', 'admin']` with an unchanged `role`), but can never change anyone's role or modify an `owner`.

## 2. Dirty Dozen Attack Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read or write on `/users/{uid}`.
2. Creating `/users/{uid}` with `role: 'owner'` or `role: 'admin'`.
3. Creating `/users/{uid}` with `money: 999999` or `ownedTanks: ['m1a2sepv3']`.
4. Creating `/users/{uid}` without an atomic `/nicknames/{nicknameLower}` reservation in the same batch.
5. Overwriting or deleting an existing `/nicknames/{nicknameLower}` document to steal another player's nickname.
6. Updating `users/{uid}` to escalate `role` from `'player'` to `'admin'` or `'owner'`.
7. Updating `users/{uid}` when `emailVerified == false` or `banned == true`.
8. Spoofing `uid` or `createdAt` on `/users/{uid}` or `/users/{uid}/matchHistory/{matchId}`.
9. Listing `/users` (`collection(db, 'users')`) from any client, including admins.
10. Bootstrapping `owner` in `/system/adminBootstrap` from any email other than verified `nikitakorch08@gmail.com`.
11. Regular `admin` trying to demote/modify `owner`, change any account's `role`, or promote another player to `admin`.
12. Ghost/shadow field injection (e.g., `{ isSuperUser: true }`) on any collection.

## Online play (friends, parties, matchmaking)

- `friendRequests`: only the recipient can accept or decline. Participants may `get` a not-yet-existing request.
- `parties`: a non-leader can change only the member list, and only while joining or already being a member.
- Matches: the host creates the match in the same transaction that claims the queue entries. HP, deaths and score are host-authoritative.

Known limitations (the rules and netcode trust more than they should):

- Any signed-in user can mark another player's `matchmaking` entry as `matched`.
- Any signed-in user can read `presence`, `parties`, `matches` and `matchmaking`.
- A non-leader party member (or a joining user) can rewrite the member list.
- Any match member can read or write every signaling document of that match.
- The host trusts client positions and shot parameters, and a cheating host controls the whole match.
