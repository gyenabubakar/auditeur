export const site = {
  name: 'Auditeur',
  /** The home page h1. */
  tagline: 'Audit logs for TypeScript, in your own Postgres',
  /** The home page <title>. */
  homeTitle: 'Auditeur: open-source audit logs for TypeScript and Postgres',
  description:
    'Open-source audit logs for TypeScript, stored in your own Postgres: tamper-evident, verifiable, built for SOC 2, ISO 27001, HIPAA and GDPR.',
  author: {
    name: 'Gyen Abubakar',
    /** Profile link for the footer credit. Leave empty to show the name without a link. */
    url: 'https://x.com/GyenAbubakar',
    /** X handle for share cards. */
    handle: '@GyenAbubakar',
  },
  /** "Edit on GitHub" links stay hidden while this is empty. */
  repo: 'https://github.com/gyenabubakar/auditeur',
  branch: 'main',
};

export function editUrl(entryId: string) {
  return site.repo ? `${site.repo}/edit/${site.branch}/website/content/${entryId}.md` : null;
}
