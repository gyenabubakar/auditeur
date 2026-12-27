export const site = {
  name: 'Auditeur',
  /** The home page h1. */
  tagline: 'Audit logs for TypeScript, in your own database',
  /** The home page <title>. */
  homeTitle: 'Auditeur: open-source audit logs for TypeScript',
  description:
    'Open-source audit logs for TypeScript, stored in your own Postgres, MySQL or SQLite: tamper-evident, verifiable, built for SOC 2, ISO 27001, HIPAA and GDPR.',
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

/** `filePath` is the entry's path from the website folder, such as `content/docs/01.start/index.mdx`. */
export function editUrl(filePath: string) {
  return site.repo ? `${site.repo}/edit/${site.branch}/website/${filePath}` : null;
}
