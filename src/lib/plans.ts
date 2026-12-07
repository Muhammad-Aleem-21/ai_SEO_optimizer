export const FREE_SITE_LIMIT = 2;

export type UserPlan = "free" | "pro";

/**
 * Normalizes a URL or project name into a canonical site key so re-auditing
 * different pages on the same domain counts as one site toward the free limit.
 */
export function normalizeSiteKey(url?: string, projectName?: string): string {
  if (url) {
    try {
      return `host:${new URL(url).hostname.replace(/^www\./i, "").toLowerCase()}`;
    } catch {}
  }
  return `project:${(projectName || "Untitled project").trim().toLowerCase()}`;
}

export function getUsedSiteKeys(projects: { name: string; url?: string }[]): Set<string> {
  return new Set(projects.map((p) => normalizeSiteKey(p.url, p.name)));
}
