import { preloadFile, preloadMultiFileDiff } from '@pierre/diffs/ssr';
import Slugger from 'github-slugger';
import { toString } from 'hast-util-to-string';
import { visit } from 'unist-util-visit';
import type { SupportedLanguages } from '@pierre/diffs';
import type { Element, ElementContent, Root as HastRoot, Text } from 'hast';
import type { Root as MdastRoot, Text as MdastText, PhrasingContent } from 'mdast';
import { renderIcon } from './icons';
import { codeWithoutTypes, readCache, twoslashKey } from './twoslash-cache';

/**
 * Errors thrown while rendering pages. Astro's content loader only logs a page that fails to render and
 * carries on, so a wrong `// @errors` code would still give a "successful" build.
 * astro.config.mjs fails the build when this list isn't empty.
 */
export const markdownErrors: string[] = [];

interface PluginFile {
  path?: string;
}

/** A `raw` HTML node: not part of the hast types, but the Markdown pipeline renders it as it is. */
interface RawNode {
  type: 'raw';
  value: string;
}

function textNode(value: string): MdastText {
  return { type: 'text', value };
}

function rawNode(value: string) {
  const node: RawNode = { type: 'raw', value };

  return node as unknown as ElementContent;
}

/** Wraps a remark or rehype plugin so the errors it throws are also recorded in `markdownErrors`. */
export function reportErrors<Plugin extends (...args: never[]) => unknown>(plugin: Plugin): Plugin {
  return function (this: unknown, ...options: unknown[]) {
    const transform: unknown = Reflect.apply(plugin, this, options);
    // Some plugins (remark-directive) only set up the parser and return no transform.
    if (typeof transform !== 'function') return transform;

    return async (tree: unknown, file: PluginFile) => {
      try {
        return await transform(tree, file);
      } catch (error) {
        const firstLine = String((error as Error).message)
          .split('\n')
          .find((line) => line.trim());
        markdownErrors.push(`${file.path ?? 'a page'}: ${firstLine}`);
        throw error;
      }
    };
  } as unknown as Plugin;
}

/**
 * Gives h2/h3 a copy-link button on their left: a hash that fades in on heading hover,
 * turns into a link icon on button hover, and copies the section URL on click (see base.astro).
 *
 * Astro assigns heading ids after user plugins run but keeps ids that are already set, so ids are
 * set here with the same slugger Astro uses; the "On this page" list stays in sync.
 */
export function rehypeHeadingAnchors() {
  const icons = [
    renderIcon('ph-hash', { weight: 'bold' }, 'anchor-hash'),
    renderIcon('ph-link', { weight: 'bold' }, 'anchor-link'),
    renderIcon('ph-check', { weight: 'bold' }, 'anchor-done'),
  ].join('');

  return (tree: HastRoot) => {
    const slugger = new Slugger();
    visit(tree, 'element', (node: Element) => {
      if (!/^h[1-6]$/.test(node.tagName)) return;

      const id =
        typeof node.properties.id === 'string' ? node.properties.id : slugger.slug(toString(node));
      node.properties.id = id;
      if (node.tagName !== 'h2' && node.tagName !== 'h3') return;

      node.properties.className = [...((node.properties.className as string[]) ?? []), 'anchored'];
      node.children.unshift({
        type: 'element',
        tagName: 'a',
        properties: {
          href: `#${id}`,
          className: ['heading-anchor'],
          ariaLabel: 'Copy link to this section',
          dataTooltip: 'Click to copy',
          dataPagefindIgnore: '',
        },
        children: [rawNode(icons)],
      });
    });
  };
}

/**
 * MDX cannot compile the `raw` HTML nodes the plugins above and below insert (Markdown can). For MDX pages only,
 * this turns each one into `<Fragment set:html="…" />`, which Astro renders as the same HTML.
 */
export function rehypeRawForMdx() {
  return (tree: HastRoot) => {
    visit(tree, (node, index, parent) => {
      if (node.type !== ('raw' as string) || !parent || index === undefined) return;

      const html = (node as unknown as RawNode).value;
      parent.children[index] = {
        type: 'mdxJsxFlowElement',
        name: 'Fragment',
        attributes: [{ type: 'mdxJsxAttribute', name: 'set:html', value: html }],
        children: [],
      } as unknown as ElementContent;
    });
  };
}

const CALLOUTS = new Set(['note', 'tip', 'warning', 'danger']);

/** `:::note` / `:::tip` / `:::warning` / `:::danger` → <aside class="callout" data-kind="..."> */
export function remarkCallouts() {
  return (tree: MdastRoot) => {
    // Only `:::callout` blocks are directives here. remark-directive also reads `:07` in `10:02:07` as an inline
    // one, so every text directive goes back to the text it was written as.
    visit(tree, 'textDirective', (node, index, parent) => {
      if (!parent || index === undefined) return;

      const label: PhrasingContent[] = [];
      if (node.children.length) {
        label.push(textNode('['), ...node.children, textNode(']'));
      }

      const replacement = [textNode(`:${node.name}`), ...label];
      (parent.children as PhrasingContent[]).splice(index, 1, ...replacement);
    });

    visit(tree, 'containerDirective', (node) => {
      if (!CALLOUTS.has(node.name)) return;

      const first = node.children[0];
      const label = first?.type === 'paragraph' && first.data?.directiveLabel ? first : null;
      if (label) node.children.shift();

      node.data = {
        hName: 'aside',
        hProperties: { className: ['callout'], 'data-kind': node.name },
      };

      if (label) {
        label.data = {
          hName: 'p',
          hProperties: { className: ['callout-title'] },
        };
        node.children.unshift(label);
      }
    });
  };
}

const EXT: Record<string, string> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  js: 'js',
  javascript: 'js',
  jsx: 'jsx',
  json: 'json',
  sh: 'sh',
  bash: 'sh',
  shell: 'sh',
  sql: 'sql',
  md: 'md',
  css: 'css',
  html: 'html',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  txt: 'txt',
  text: 'txt',
};

const THEME = { dark: 'pierre-dark', light: 'pierre-light' } as const;

/** Splits "+ added / - removed / (space) kept" lines into the old and new file. */
function splitDiff(source: string) {
  const oldLines: string[] = [];
  const newLines: string[] = [];

  for (const line of source.split('\n')) {
    const marker = line[0];
    const text = line.slice(1);
    if (marker !== '+') oldLines.push(text);
    if (marker !== '-') newLines.push(text);
  }

  return {
    before: `${oldLines.join('\n')}\n`,
    after: `${newLines.join('\n')}\n`,
  };
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Shows a twoslash block with the types scripts/check-code.ts saved for it: `// ^?` boxes and the errors the
 * block expects (`// @errors: 2322`). Rendering never runs the compiler. A block with no saved entry (it changed
 * and the check has not run yet) shows plain code.
 *
 * Pierre has no Shiki-transformer hook, so results go in through its line annotations: each annotated line
 * gets a `<slot name="annotation-N">` below it in the shadow DOM, filled by the elements returned here.
 */
function withTypes(source: string, lang: string) {
  const entry = readCache()[twoslashKey(lang, source)];
  if (!entry) {
    return { code: codeWithoutTypes(source).replace(/\n$/, ''), annotations: [], slots: '' };
  }

  const notes = new Map<number, string[]>();

  function note(line: number, html: string) {
    notes.set(line, [...(notes.get(line) ?? []), html]);
  }

  for (const query of entry.queries) {
    note(
      query.line + 1,
      `<div class="twoslash-query" style="--column:${query.character}"><code>${escapeHtml(query.text)}</code></div>`,
    );
  }

  for (const error of entry.errors) {
    note(
      error.line + 1,
      `<div class="twoslash-error" style="--column:${error.character}"><code>${escapeHtml(error.text)}</code><span>ts(${error.code})</span></div>`,
    );
  }

  const slots = [...notes.entries()].map((annotated) => {
    const [line, html] = annotated;

    return `<div slot="annotation-${line}" class="twoslash-notes">${html.join('')}</div>`;
  });

  return {
    code: entry.code.replace(/\n$/, ''),
    annotations: [...notes.keys()].map((lineNumber) => ({ lineNumber })),
    slots: slots.join(''),
  };
}

/** A code block for a page outside content/ (the home page), rendered like the ones in markdown. */
export async function renderCodeBlock(source: string, lang: string, title?: string) {
  const options = {
    theme: THEME,
    themeType: 'system',
    disableFileHeader: !title,
    overflow: 'scroll',
  } as const;
  const file = {
    name: title ?? `snippet.${EXT[lang] ?? 'txt'}`,
    contents: source,
    lang: EXT[lang] as SupportedLanguages,
  };

  const rendered = await preloadFile({ file, options });

  return `<div class="code-block" data-lang="${lang}"><diffs-container><template shadowrootmode="open">${rendered.prerenderedHTML}</template></diffs-container><button type="button" class="copy-code" aria-label="Copy code" data-code="${escapeHtml(source).replace(/"/g, '&quot;')}">Copy</button></div>`;
}

/**
 * Replaces fenced code blocks with @pierre/diffs output, pre-rendered into a
 * declarative shadow root so it needs no client JS.
 * Meta: ```ts title="task.ts"  — the title becomes the file header.
 *       ```ts diff              — each line starts with "+", "-" or a space; rendered as a diff.
 *       ```ts twoslash          — `// ^?` shows inferred types from the saved check results (see withTypes()).
 */
export function rehypePierre() {
  return async (tree: HastRoot) => {
    const jobs: Promise<void>[] = [];
    visit(tree, 'element', (node: Element, index, parent) => {
      if (node.tagName !== 'pre' || !parent || index === undefined) return;

      const code = node.children[0] as Element | undefined;
      if (code?.tagName !== 'code') return;

      const lang =
        (code.properties.className as string[] | undefined)
          ?.find((className) => className.startsWith('language-'))
          ?.slice(9) ?? 'txt';
      const data = code.data as { meta?: string } | undefined;
      const meta = String(data?.meta ?? code.properties.metastring ?? '');

      const title = meta.match(/title="([^"]+)"/)?.[1];
      const source = (code.children as Text[])
        .map((child) => child.value)
        .join('')
        .replace(/\n$/, '');
      const isDiff = /(^|\s)diff(\s|$)/.test(meta);

      const name = title ?? `snippet.${EXT[lang] ?? 'txt'}`;
      // Pierre guesses the language from the file name, and a title like "audit.ts (the setup)" defeats it.
      const highlight =
        EXT[lang] && EXT[lang] !== 'txt' ? { lang: EXT[lang] as SupportedLanguages } : {};
      const shared = {
        theme: THEME,
        themeType: 'system',
        disableFileHeader: !title,
        overflow: 'scroll',
      } as const;

      let contents = source;
      let render: Promise<{ prerenderedHTML: string }>;
      let slots = '';

      if (isDiff) {
        const { before, after } = splitDiff(source);
        contents = after.trimEnd();
        render = preloadMultiFileDiff({
          oldFile: { name, contents: before, ...highlight },
          newFile: { name, contents: after, ...highlight },
          options: {
            ...shared,
            diffStyle: 'unified',
            // Coloured bars left of the line numbers instead of +/- characters.
            diffIndicators: 'bars',
            // Whole-line colour only; no highlighting of the changed words inside a line.
            lineDiffType: 'none',
            // Show the changed lines with 3 lines around them, and fold the unchanged lines between and after
            // into a "N unchanged lines" row.
            expandUnchanged: false,
            parseDiffOptions: { context: 3 },
            hunkSeparators: 'line-info-basic',
            // The page is static, so Pierre's expand arrow would do nothing: keep only the label.
            unsafeCSS: '[data-expand-button] { display: none; }',
          },
        });
      } else if (/(^|\s)twoslash(\s|$)/.test(meta) && (lang === 'ts' || lang === 'tsx')) {
        const checked = withTypes(source, lang);
        contents = checked.code;
        slots = checked.slots;
        render = preloadFile({
          file: { name, contents, ...highlight },
          options: shared,
          annotations: checked.annotations,
        });
      } else {
        render = preloadFile({ file: { name, contents, ...highlight }, options: shared });
      }

      jobs.push(
        render.then((rendered) => {
          const { prerenderedHTML } = rendered;
          parent.children[index] = {
            type: 'element',
            tagName: 'div',
            // The code is drawn in a shadow root, which Pagefind cannot read, so it indexes `data-code` instead,
            // at a lower weight than the prose.
            properties: {
              className: ['code-block'],
              dataLang: lang,
              dataCode: contents,
              dataPagefindIndexAttrs: 'data-code',
              dataPagefindWeight: '0.5',
            },
            children: [
              rawNode(
                `<diffs-container><template shadowrootmode="open">${prerenderedHTML}</template>${slots}</diffs-container>`,
              ),
              {
                type: 'element',
                tagName: 'button',
                properties: {
                  className: ['copy-code'],
                  type: 'button',
                  ariaLabel: 'Copy code',
                  dataPagefindIgnore: '',
                },
                children: [{ type: 'text', value: 'Copy' }],
              },
            ],
          };
        }),
      );
    });
    await Promise.all(jobs);
  };
}
