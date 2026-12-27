import type { APIContext } from 'astro';
import { flatten, getCourse, getSections } from '$lib/course';
import { renderCard } from '$lib/og';
import { getPages, hrefOf } from '$lib/pages';
import { site } from '$site';
import type { Card } from '$lib/og';

// One share card per page, at /og/<page path>.png. base.astro points og:image at the matching file.
export async function getStaticPaths() {
  const chapters = [...(await getCourse()), ...(await getSections())];
  const lessons = flatten(chapters).map((lesson) => {
    const chapter = chapters.find((candidate) => lesson.href.startsWith(candidate.href))!;
    const label =
      chapter === lesson ? `Section ${chapter.label}` : `${lesson.label} · ${chapter.sidebarTitle}`;

    return {
      params: { path: lesson.href.slice(1, -1) },
      props: { label, title: lesson.title, description: lesson.description },
    };
  });

  const lessonPaths = new Set(lessons.map((lesson) => lesson.params.path));
  const others = (await getPages())
    .map((page) => ({
      params: { path: hrefOf(page.id).slice(1, -1) },
      props: { label: site.name, title: page.data.title, description: page.data.description },
    }))
    .filter((other) => !lessonPaths.has(other.params.path));

  return [
    ...others,
    {
      params: { path: 'index' },
      props: {
        label: 'Open source · TypeScript',
        title: site.name,
        description: site.description,
      },
    },
    {
      params: { path: '404' },
      props: { label: 'Page not found', title: site.name, description: site.description },
    },
    ...lessons,
  ];
}

export async function GET(context: APIContext) {
  const png = await renderCard(context.props as Card);

  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
}
