import { pageMarkdown } from '$lib/page-markdown';
import { getPages, hrefOf } from '$lib/pages';
import type { Page } from '$lib/pages';

// Each page again as Markdown, at its URL plus `index.md`: `/docs/getting-started/setup/index.md`.
export async function getStaticPaths() {
  return (await getPages())
    .filter((page) => hrefOf(page.id) !== '/')
    .map((page) => ({ params: { slug: hrefOf(page.id).slice(1, -1) }, props: { page } }));
}

interface Context {
  props: { page: Page };
}

export function GET(context: Context) {
  return new Response(pageMarkdown(context.props.page), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  });
}
