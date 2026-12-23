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

## 3. Single Super Admin Custom Claim & Privacy Isolation Invariants
1. **Exact Single Super Admin Identity**: Only verified Google account `gaulecalculator@gmail.com` with trusted Admin SDK Custom Claim `request.auth.token.role == 'super_admin'` and `request.auth.token.email_verified == true` is authorized (`isSuperAdmin()`).
2. **No Secondary Admin/Manager Roles & No Client Elevation**: Zero Admin/Manager sub-roles exist. Client code and public Cloud Functions cannot grant or mutate `role == 'super_admin'` claims, and `/users/{uid}` updates cannot alter `role`.
3. **Strict Privacy Isolation**: `isSuperAdmin()` has zero read, list, write, or delete access to any `/users/{userId}` document or `/users/{userId}/{module}/{recordId}` private user data (Khata, Dairy, Byaj, transactions, notes, photos, backups).
4. **Claim/Email Mismatch Denial**: Email match without `role == 'super_admin'` fails closed into normal User mode; `role == 'super_admin'` without verified `gaulecalculator@gmail.com` email fails closed and logs a security event.

## 4. Complete User Accounts Management Invariants
1. **Non-Private Governance Separation**: Account status, Blue Tick, verification status, non-private identity metadata (name, email, phone if provided, photo URL, app version, registration/login/active dates) live under `/account_governance/{userId}`, completely separate from `/users/{userId}/{module}`.
2. **Normal User Field Protection**: Normal users can update only their own non-privileged metadata (`displayLabel`, `email`, `phoneNumber`, `photoURL`, `appVersion`, `lastLoginAt`, `lastActiveAt`, `lastActiveDateKathmandu`) and are strictly denied by Firestore rules and backend endpoints from modifying `accountStatus`, `accountStatusReason`, `verificationStatus`, `blueTick`, `verificationReason`, `verifiedAt`, or `verifiedBy`.
3. **Blue Tick Exclusivity**: Only verified Super Admin (`gaulecalculator@gmail.com` with `role == 'super_admin'`) can grant/remove `blueTick` or approve/reject `verificationStatus`. Profile completion (`100% profileLocked`) never grants Blue Tick automatically.
4. **Asia/Kathmandu Daily Active Users**: DAU records under `/daily_active_users/{dateKey}/users/{userId}` enforce `timezone == 'Asia/Kathmandu'`, non-guest UID ownership (`userId == request.auth.uid`), and unique per-UID-per-day document IDs so each user is counted at most once per Kathmandu calendar day.
5. **Account Suspension & Blocking Without Data Deletion**: Suspending or blocking an account sets `accountStatus` (`suspended` or `blocked`) and optionally disables auth login server-side without ever deleting `/users/{userId}/{module}` records or backups.
6. **Notification Isolation & Integrity**: Only Super Admin can create `/user_notifications/{notificationId}`. Normal users can query ONLY notifications where `targetUid == 'ALL'` or `targetUid == request.auth.uid` and can never read another user's private notice or forge announcements.
7. **Immutable Audit & Action History**: `/account_action_history/{historyId}`, `/verification_history/{historyId}`, and `/admin_audit_logs/{logId}` are create-only for verified Super Admin / server and strictly deny `update` and `delete`.
