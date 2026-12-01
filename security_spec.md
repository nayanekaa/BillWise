# BillWise Firestore Security Specification (Phase 0 TDD)

## 1. Core Data Invariants
1. **Strict Tenant Isolation**: Every document under `/businesses/{businessId}/...` MUST belong to a business whose `ownerUid == request.auth.uid`, verified via parent `get()` on write and `resource.data.ownerUid == request.auth.uid` on list.
2. **PII Isolation**: `/users/{userId}` contains user email and profile metadata; read/write is strictly limited to `request.auth.uid == userId`. No blanket signed-in reads exist.
3. **Immutable Audit Trail**: `/businesses/{businessId}/reviewActions/{actionId}` is append-only; updates and deletes are strictly forbidden.
4. **Verified Auth & Temporal Integrity**: All writes require `request.auth.token.email_verified == true`, strict `createdAt == request.time` on creation, and `updatedAt == request.time` with immutable `createdAt`/`ownerUid`/`businessId` on updates.
5. **Bounded Arrays & String Lengths**: Every string is size-bounded and every array is count-bounded to prevent resource exhaustion and shadow-field injection.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Fail with PERMISSION_DENIED)
1. **Unauthenticated Read**: `get /businesses/biz1/transactions/tx1` with `auth == null`.
2. **Unverified Email Write**: `create /businesses/biz1` with `email_verified == false`.
3. **Cross-Tenant List Scraping**: `list /businesses/biz1/documents` without filtering `ownerUid == auth.uid` or as a non-owner user.
4. **Cross-Tenant PII Read**: `get /users/victimUid` by `attackerUid`.
5. **Identity Spoofing**: `create /businesses/biz1/transactions/tx1` with `ownerUid: "someoneElse"`.
6. **Shadow Field Injection**: `create /businesses/biz1/suppliers/s1` including unauthorized key `isAdmin: true`.
7. **ID Poisoning**: `create /businesses/biz1/documents/../../evil` or 200-char ID failing `^[a-zA-Z0-9_\-]+$`.
8. **Backdated Timestamp Tampering**: `create /businesses/biz1/documents/d1` with client-supplied `createdAt` != `request.time`.
9. **Immutable Field Mutation**: `update /businesses/biz1/transactions/tx1` attempting to modify `ownerUid`, `businessId`, or `createdAt`.
10. **Audit Log Deletion/Tampering**: `update` or `delete` on `/businesses/biz1/reviewActions/a1`.
11. **Value Poisoning on Update**: `update /businesses/biz1/transactions/tx1` setting `totalAmount: "999999"` (wrong type).
12. **Unbounded Array Exhaustion**: `create /businesses/biz1/transactions/tx1` with `lineItems.size() > 100`.
