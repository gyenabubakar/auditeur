import { flatten, getCourse, getSections } from '$lib/course';
import { pageMarkdown } from '$lib/page-markdown';

// Every docs page, guide and comparison as Markdown, in reading order, in one file.
export async function GET() {
  const chapters = [...(await getCourse()), ...(await getSections())];
  const pages = flatten(chapters).map((lesson) => pageMarkdown(lesson.entry));

  return new Response(pages.join('\n---\n\n'));
}
