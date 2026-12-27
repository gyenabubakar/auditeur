import { getPages, hrefOf } from '$lib/pages';
import type { Page } from '$lib/pages';

export type Lesson = {
  /** The path under `content/docs/`, e.g. `02.postgres/01.setup`, or under `content/`: `guides/index`. */
  id: string;
  href: string;
  title: string;
  sidebarTitle: string;
  description: string;
  label: string;
  entry: Page;
};

export type Chapter = Lesson & { pages: Lesson[] };

const ROOT = 'docs/';
/** The folders of `content/` that are sections of their own, next to the docs, in menu order. */
const SECTIONS = ['guides', 'compare'];

function isAppendix(folder: string) {
  return folder.replace(/^\d+\./, '').startsWith('appendix');
}

/** The pages under `content/docs/`, as chapters (a folder with an `index.mdx`) holding their lessons. */
export async function getCourse(): Promise<Chapter[]> {
  return chaptersIn(
    (await getPages()).filter((entry) => entry.id.startsWith(ROOT)),
    ROOT,
  );
}

/** The guides and the comparisons, each as one chapter. A section whose pages are all drafts is left out. */
export async function getSections(): Promise<Chapter[]> {
  const pages = await getPages();

  return SECTIONS.flatMap((folder, index) =>
    chaptersIn(
      pages.filter((entry) => entry.id.startsWith(`${folder}/`)),
      '',
      index,
    ),
  );
}

/** `before`: how many chapters come before these, for their numbers. */
function chaptersIn(pages: Page[], root: string, before = 0): Chapter[] {
  function key(id: string) {
    return id.replace(/\/index$/, '/00');
  }

  const entries = pages.toSorted((left, right) => key(left.id).localeCompare(key(right.id)));
  const chapters: Chapter[] = [];
  let chapterNumber = before;

  for (const entry of entries) {
    const id = entry.id.slice(root.length);
    const [folder, file] = id.split('/');

    if (file === 'index') {
      const label = isAppendix(folder) ? 'A' : String(++chapterNumber).padStart(2, '0');
      chapters.push({ ...toLesson(entry, id, label), pages: [] });
    } else {
      // By folder, not "the last chapter": a section whose index is missing must fail, not merge into the one before.
      const chapter = chapters.find((candidate) => candidate.id.split('/')[0] === folder);

      if (!chapter) {
        throw new Error(`content/${root}${folder}/ has no index page, so ${id} has no section.`);
      }

      const label = `${chapter.label}.${chapter.pages.length + 1}`;
      chapter.pages.push(toLesson(entry, id, label));
    }
  }

  return chapters;
}

function toLesson(entry: Page, id: string, label: string): Lesson {
  return {
    id,
    href: hrefOf(entry.id),
    label,
    title: entry.data.title,
    sidebarTitle: entry.data.sidebarTitle ?? entry.data.title,
    description: entry.data.description,
    entry,
  };
}

export function flatten(chapters: Chapter[]): Lesson[] {
  return chapters.flatMap((chapter) => [chapter, ...chapter.pages]);
}
