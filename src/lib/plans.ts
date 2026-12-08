export const FREE_AUDIT_LIMIT = 2;

export type UserPlan = "free" | "pro";

/**
 * Counts generated audits using the persisted monotonic counter (so deleting
 * an audit cannot reset the free limit) while respecting existing DB records.
 */
export function getAuditsUsedCount(persistedCount: number | undefined, existingAuditCount: number): number {
  return Math.max(persistedCount ?? 0, existingAuditCount);
}
