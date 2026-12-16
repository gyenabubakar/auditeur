import { getPages, hrefOf } from '$lib/pages';
import type { Page } from '$lib/pages';

export type Lesson = {
  /** The path under `content/docs/`, e.g. `02.postgres/01.setup`. */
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

function isAppendix(folder: string) {
  return folder.replace(/^\d+\./, '').startsWith('appendix');
}

/** The pages under `content/docs/`, as chapters (a folder with an `index.mdx`) holding their lessons. */
export async function getCourse(): Promise<Chapter[]> {
  function key(id: string) {
    return id.replace(/\/index$/, '/00');
  }

  const entries = (await getPages())
    .filter((entry) => entry.id.startsWith(ROOT))
    .sort((left, right) => key(left.id).localeCompare(key(right.id)));
  const chapters: Chapter[] = [];
  let chapterNumber = 0;

  for (const entry of entries) {
    const id = entry.id.slice(ROOT.length);
    const [folder, file] = id.split('/');

    if (file === 'index') {
      const label = isAppendix(folder) ? 'A' : String(++chapterNumber).padStart(2, '0');
      chapters.push({ ...toLesson(entry, id, label), pages: [] });
    } else {
      // By folder, not "the last chapter": a section whose index is missing must fail, not merge into the one before.
      const chapter = chapters.find((candidate) => candidate.id.split('/')[0] === folder);

      if (!chapter) {
        throw new Error(`content/docs/${folder}/ has no index page, so ${id} has no section.`);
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
