import type { APIContext } from 'astro';
import { getCourse, getSections } from '$lib/course';
import { site } from '$site';

// The index AI tools look for (llmstxt.org): every docs page, guide and comparison, as a link to its Markdown copy.
export async function GET(context: APIContext) {
  function markdownUrl(href: string) {
    return new URL(`${href}index.md`, context.site).href;
  }

  const sections = [...(await getCourse()), ...(await getSections())].map((chapter) =>
    [
      `## ${chapter.sidebarTitle}`,
      '',
      ...[chapter, ...chapter.pages].map(
        (lesson) => `- [${lesson.title}](${markdownUrl(lesson.href)}): ${lesson.description}`,
      ),
    ].join('\n'),
  );
  const full = new URL('llms-full.txt', context.site).href;

  return new Response(
    `# Auditeur\n\n> ${site.description}\n\nEvery page below is plain Markdown. All of them in one file: ${full}\n\n${sections.join('\n\n')}\n`,
  );
}
