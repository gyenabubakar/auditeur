import type { Page } from '$lib/pages';

/**
 * A page as plain Markdown, for AI tools and other readers that fetch the docs. The HTML pages put each code block in
 * a shadow root, which most HTML-to-text tools drop, so these copies are built from the MDX source instead.
 */
export function pageMarkdown(page: Page): string {
  return `# ${page.data.title}\n\n> ${page.data.description}\n\n${bodyMarkdown(page.body ?? '')}`;
}

const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const TWOSLASH_NOTE = /^\s*\/\/\s*(@errors|@paths|\^+[?|~])/;

function bodyMarkdown(body: string): string {
  const out: string[] = [];
  const lines = body.split('\n');

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const fence = FENCE.exec(line);

    if (fence) {
      const [, indent, marks, info] = fence as unknown as [string, string, string, string];
      const end = lines.findIndex(
        (candidate, at) => at > index && candidate.trim().startsWith(marks),
      );
      const close = end === -1 ? lines.length : end;
      const code = lines.slice(index + 1, close);
      const twoslash = /\btwoslash\b/.test(info);

      out.push(`${indent}${marks}${info.replace(/\s*\btwoslash\b/, '')}`);
      out.push(...(twoslash ? shownCode(code) : code), `${indent}${marks}`);
      index = close;
    } else if (/^import .* from ['"]/.test(line) || /^export /.test(line)) {
      continue;
    } else if (line.startsWith('<Figure')) {
      const caption = /caption="([^"]*)"/.exec(line)?.[1];
      const end = lines.findIndex(
        (candidate, at) => at >= index && candidate.includes('</Figure>'),
      );

      if (caption) out.push(`> Figure (interactive on the web page): ${caption}`);
      index = end === -1 ? index : end;
    } else if (line.startsWith('<Screenshot')) {
      const alt = /\balt="([^"]*)"/.exec(line)?.[1];

      if (alt) out.push(`> Screenshot: ${alt}`);
    } else {
      out.push(line);
    }
  }

  return `${out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
}

/** The code a twoslash block shows: what follows its last `---cut---`, without twoslash's own notes. */
function shownCode(code: string[]): string[] {
  const cut = code.findLastIndex((line) => line.trim() === '// ---cut---');

  return code
    .slice(cut + 1)
    .filter((line) => !TWOSLASH_NOTE.test(line))
    .map((line) => line.replace(/^(\s*)\/\/ @filename: /, '$1// '));
}
