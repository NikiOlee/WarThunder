# IRON & SKY Security Specification

## Data Invariants
1. Every `users/{userId}` document belongs exclusively to `request.auth.uid == userId`, can only be created via Cloud Functions (`registerProfile`), and never exposes email PII.
2. Protected fields (`uid`, `nickname`, `nicknameLower`, `role`, `money`, `level`, `xp`, `emailVerified`, `banned`, `ownedTanks`, `stats`, `createdAt`) cannot be modified by clients via Firestore SDK.
3. Clients can only update `settings`, `selectedTankId` (strictly restricted to `existing().ownedTanks`), and `updatedAt == request.time`, and only while `emailVerified == true` and `!banned`.
4. `nicknames/{nicknameLower}`, `emailVerifications/{userId}`, `admins/{userId}` (list/write), and `system/{docId}` are strictly denied to direct client writes; all privileged actions run in Firebase Cloud Functions.
5. `users/{userId}/matchHistory/{matchId}` can only be read or deleted by the owning user; creation/updates happen exclusively via server-side Cloud Functions.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read on `users/user123`.
2. Authenticated user A reading `users/userB` (cross-account profile read).
3. Client creating `users/user123` directly with `role: "owner"` and `money: 999999`.
4. Authenticated verified user updating own `users/user123` with `role: "admin"`.
5. Authenticated verified user updating own `users/user123` with `money: 100000`.
6. Authenticated verified user updating own `users/user123` with `ownedTanks: ["t55", "maus"]`.
7. Authenticated verified user updating `selectedTankId: "leopard2a7"` when `"leopard2a7"` is not in `ownedTanks`.
8. Authenticated verified user sending a ghost field `{ isSuperAdmin: true }` in `users/user123` update.
9. Unverified user (`email_verified == false`) attempting to update `settings` on `users/user123`.
10. Client writing directly to `nicknames/thetrueadmin` to hijack or spoof a nickname.
11. Client reading or writing `emailVerifications/user123` to read OTP hash or reset attempts.
12. Client writing `admins/user123` (`role: "owner"`) or `system/adminBootstrap`.
