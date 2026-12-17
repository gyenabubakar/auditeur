import { flatten, getCourse } from '$lib/course';
import { pageMarkdown } from '$lib/page-markdown';

// Every docs page as Markdown, in reading order, in one file.
export async function GET() {
  const pages = flatten(await getCourse()).map((lesson) => pageMarkdown(lesson.entry));

  return new Response(pages.join('\n---\n\n'));
}
