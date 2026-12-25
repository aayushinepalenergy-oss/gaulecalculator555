# GAULE Calculator — Read-Only Hisab Sharing Security Specification

## 1. Core Data Invariants
1. **Strict Private Account Isolation**: All private user ledgers reside exclusively under `/users/{userId}/{module}/{recordId}` where only `request.auth.uid == userId` has read/write access. Sharing a record NEVER grants any read, list, or write permission on `/users/{ownerUid}/...`.
2. **Cryptographically Unpredictable Share IDs**: Every Share ID MUST match `^[A-Z]{2,4}(-[A-HJ-NP-Z2-9]{4}){2,4}$` (e.g., `MLK-58A5-K9X2-7P4M`, 60+ bits CSPRNG entropy). Short 4-character IDs, sequential numbers, and oversized path strings are strictly rejected at the Firestore rule layer.
3. **Zero Enumeration**: Viewers can NEVER execute `list` queries on `/shared_hisab`. Only the authenticated owner (`resource.data.ownerUid == request.auth.uid`) can list their own shared records.
4. **Server-Enforced Read-Only**: Viewers have zero `create`, `update`, or `delete` permissions on `/shared_hisab/{shareId}`. `readOnly` is strictly locked to `true` on every create and update.
5. **Immediate Revocation & Server-Time Expiration**:
   - Viewer `get` on `/shared_hisab/{shareId}` requires `status == 'active'`, `readOnly == true`, AND `(expiresAt == null || request.time < expiresAt)`.
   - Revoking sets `status = 'revoked'` (a terminal state — once revoked, no further updates can re-activate it).
   - Expiration is evaluated against Firestore's trusted server clock `request.time`, never the viewer's device clock.
6. **Tamper-Proof Sharing Activity**: Viewers can only append an immutable access log under `/shared_hisab/{shareId}/access_logs/{logId}` when the parent share is currently `active` and unexpired, with `viewerUid == request.auth.uid`, `ownerUid == parent.ownerUid`, and `accessedAt == request.time`. Only the share owner can read or list access logs.
7. **Temporal & Schema Integrity**: `createdAt == request.time` on create, `updatedAt == request.time` on update, strict `hasOnly()`/`hasAll()` field allowlists, and mandatory `.size()` bounds on every string and array (`entries.size() <= 250`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Read**: Anonymous/unauthenticated caller attempts `get(/shared_hisab/MLK-58A5-K9X2-7P4M)`.
2. **Viewer Collection Enumeration (`list`)**: Authenticated viewer attempts `list(/shared_hisab)` without `ownerUid == request.auth.uid`.
3. **Viewer Mutation Attack**: Authenticated viewer attempts `update(/shared_hisab/MLK-58A5-K9X2-7P4M)` to alter `summary.balanceAmount` or `entries`.
4. **Viewer Delete Attack**: Authenticated viewer attempts `delete(/shared_hisab/MLK-58A5-K9X2-7P4M)`.
5. **Owner UID Spoofing**: Attacker (`uid_B`) attempts `create(/shared_hisab/MLK-58A5-K9X2-7P4M)` setting `ownerUid: "uid_A"`.
6. **Weak / Sequential Share ID Injection**: Owner attempts `create(/shared_hisab/1234)` or `create(/shared_hisab/AB12)` bypassing cryptographic ID format.
7. **Shadow Field Injection**: Owner attempts `create` or `update` with unauthorized ghost field (`isAdmin: true` or `editable: true`).
8. **ReadOnly Flag Bypass**: Owner attempts `create` or `update` with `readOnly: false`.
9. **Revoked Share Read & Resurrection**: Viewer reads a `revoked` share (DENIED); Owner attempts to update a `revoked` share back to `active` (DENIED — terminal state lock).
10. **Expired Share Read**: Viewer reads a share where `expiresAt <= request.time` (DENIED by server clock).
11. **Cross-Account Private Ledger Pivot**: Viewer holding valid Share ID attempts `get(/users/{ownerUid}/milkDiary/{originalRecordId})` or `list(/users/{ownerUid}/milkManagement)` (DENIED).
12. **Access Log Spoofing & Spying**: Viewer B attempts to `list` or `get` access logs of Owner A's share, OR creates an access log forging `viewerUid: "uid_C"`, OR updates/deletes an existing access log (ALL DENIED).

## 3. Single Admin Identity & Privacy Isolation Invariants
1. **Exact Single Admin Identity**: Only verified Google account `gaulecalculator@gmail.com` WITH Firebase Custom Claim `role == 'admin'` (`request.auth.token.email == 'gaulecalculator@gmail.com' && request.auth.token.email_verified == true && request.auth.token.role == 'admin'`) is authorized (`isAdmin()`).
2. **No Secondary Admin/Manager Roles & No Client Elevation**: Zero secondary Admin/Manager roles exist. Client code and public Cloud Functions cannot grant `admin` claims, and `/users/{uid}` updates cannot alter `role`.
3. **Strict Privacy Isolation**: `isAdmin()` has zero read, list, write, or delete access to any `/users/{userId}` document or `/users/{userId}/{module}/{recordId}` private user data (Khata, Dairy, Byaj, transactions, invoices, notes, photos, backups).
4. **Claim/Email Mismatch Denial**: Unverified email, missing `role == 'admin'` claim, or any non-matching email fails closed into normal User mode.

## 4. Complete User Accounts Management Invariants
1. **Non-Private Governance Separation**: Account status, Blue Tick, verification status, non-private identity metadata (name, email, phone if provided, photo URL, app version, registration/login/active dates) live under `/account_governance/{userId}`, completely separate from `/users/{userId}/{module}`.
2. **Normal User Field Protection**: Normal users can update only their own non-privileged metadata (`displayLabel`, `email`, `phoneNumber`, `photoURL`, `appVersion`, `lastLoginAt`, `lastActiveAt`, `lastActiveDateKathmandu`) and are strictly denied by Firestore rules and backend endpoints from modifying `accountStatus`, `accountStatusReason`, `verificationStatus`, `blueTick`, `verificationReason`, `verifiedAt`, or `verifiedBy`.
3. **Blue Tick Exclusivity**: Only verified Admin (`gaulecalculator@gmail.com`) can grant/remove `blueTick` or approve/reject `verificationStatus`. Profile completion (`100% profileLocked`) never grants Blue Tick automatically.
4. **Asia/Kathmandu Daily Active Users**: DAU records under `/daily_active_users/{dateKey}/users/{userId}` enforce `timezone == 'Asia/Kathmandu'`, non-guest UID ownership (`userId == request.auth.uid`), and unique per-UID-per-day document IDs so each user is counted at most once per Kathmandu calendar day.
5. **Account Suspension & Blocking Without Data Deletion**: Suspending or blocking an account sets `accountStatus` (`suspended` or `blocked`) and optionally disables auth login server-side without ever deleting `/users/{userId}/{module}` records or backups.
6. **Notification Isolation & Integrity**: Only verified Admin (or server Admin SDK for completion notices) can create `/user_notifications/{notificationId}`. Normal users can query ONLY notifications where `targetUid == 'ALL'` or `targetUid == request.auth.uid` and can never read another user's private notice or forge announcements.
7. **Immutable Audit & Action History**: `/account_action_history/{historyId}`, `/verification_history/{historyId}`, and `/admin_audit_logs/{logId}` are create-only for verified Admin / server and strictly deny `update` and `delete`.

## 5. Master Data Management (MDM) Part 1 Invariants
1. **Hybrid Offline-First Queue & Tombstones**: Local persistence (IndexedDB + Android Room v5) writes immediately with a persistent operation queue (`CREATE`, `UPDATE`, `SOFT_DELETE`, `RESTORE`, `PERMANENT_DELETE`, `VERSION_RESTORE`, `ACCOUNT_DELETE`), monotonic `deletionGeneration`, and permanent deletion tombstones. `Synced to Cloud` is recorded strictly after server confirmation.
2. **Server-Managed MDM Registries**:
   - `/permanentDeletionRegistry/{uid}/records/{recordId}`, `/accountDeletionRequests/{uid}`, `/writeLocks/{uid}`, `/deviceAuthorizations/{uid}/devices/{deviceId}`, `/backupValidation/{uid}/records/{backupId}`, and `/deletionTombstones/{uid}` allow client `get` (and `list` on subcollections) strictly for `request.auth.uid == uid`, while client writes (`create`, `update`, `delete`) are strictly denied (`if false`) so only trusted Admin SDK Cloud Functions can mutate them.
3. **Version History Integrity**: `/users/{uid}/versionHistory/{versionId}` is strictly owner-only, append-only (`allow update: if false`), and purged when a record or account is permanently deleted.
4. **Anti-Resurrection Guarantee**: Stale devices with older `deletionGeneration` or pre-deletion timestamps (`updatedAt <= deletedBeforeAt`), revoked pre-deletion devices, or writes targeting records present in `/permanentDeletionRegistry/{uid}/records/{recordId}` are rejected server-side via `/deletionTombstones/{uid}` and ignored during cloud pull/restore.
5. **Non-Auth-Deleting `Delete All My Data` & UID Storage Isolation**: Executing `Delete All My Data` (gated by explicit `"DELETE"` confirmation) invokes `DeleteMyAccountData` using strictly verified `request.auth.uid` to purge all local & Firebase Firestore/Storage application data (`/users/{uid}/attachments/`, `/invoices/`, `/documents/`, `/backups/`, `/temporary/`, `/temp/`, plus legacy UID-owned Storage prefixes) while preserving only a minimal non-PII `/deletionTombstones/{uid}` record and keeping the user's Google Account and Firebase Auth user record intact. Offline deletions wipe local data immediately, retain `{ requestId, uid, deletionGeneration, state: 'Waiting for Internet' }`, and auto-resume upon reconnection.

## 6. User Feedback & Admin Support Ticket Invariants
1. **Owner-Only Ticket Isolation**: Every ticket under `/feedback_tickets/{ticketId}` is strictly bound to `ownerUid == request.auth.uid` (including Firebase Anonymous Auth UIDs for guest submissions). Users can `get`, `list`, and `create` ONLY their own tickets; cross-user `get` or `list` is strictly denied by Firestore Rules.
2. **Immutable Admin Fields & Status Protection**: On creation, `status` must be `'submitted'`, `adminReply == ''`, `adminRepliedAt == 0`, `adminRepliedBy == ''`, `unreadByUser == false`, and `conversationHistory` must contain 1 `'user'` message. Owners can only mark `unreadByUser = false` or append a `'user'` follow-up message when `status != 'closed'`, and can NEVER alter `adminReply`, `adminRepliedAt`, `adminRepliedBy`, `ownerUid`, `createdAt`, or set admin-only statuses (`in_progress`, `admin_replied`, `resolved`, `closed`).
3. **Strict Super Admin Authorization**: Only verified Super Admin (`gaulecalculator@gmail.com` with `email_verified == true` and `role == 'admin'` custom claim) can read/list all tickets, reply, change status to any workflow state, mark resolved/closed, or delete tickets.
4. **Validated Screenshot Storage**: Feedback screenshots reside strictly at `/feedback_attachments/{userId}/{ticketId}/{fileName}` with strict `image/png`, `image/jpeg`, `image/webp` MIME validation and `<= 5 MB` limit enforced in `storage.rules` and readable/deletable ONLY by `owner` or `isAdmin()`.
