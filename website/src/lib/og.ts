import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';

// Satori reads TTF/OTF/WOFF, not WOFF2, so these come from the static @fontsource builds.
// Resolved from the project root: this module is bundled at build time, so import.meta.url moves.
function font(file: string) {
  return readFileSync(join(process.cwd(), 'node_modules/@fontsource', file));
}

const fonts = [
  {
    name: 'Merriweather',
    weight: 400,
    data: font('merriweather/files/merriweather-latin-400-normal.woff'),
  },
  {
    name: 'Merriweather',
    weight: 700,
    data: font('merriweather/files/merriweather-latin-700-normal.woff'),
  },
  { name: 'Geist', weight: 400, data: font('geist/files/geist-latin-400-normal.woff') },
  { name: 'Geist', weight: 500, data: font('geist/files/geist-latin-500-normal.woff') },
] as const;

const color = {
  background: '#0d1016',
  ink: '#eef0f3',
  muted: '#9aa1ad',
  ember: '#4fcf98',
  line: '#232833',
};

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="${color.ink}" d="M4 5h24v6H4zM4 13h24v6H4z"/><path fill="${color.ember}" d="M2 21h18v6H2z"/></svg>`;

type Node = { type: string; props: Record<string, unknown> };

// Satori only lays out flex; every box defaults to it.
function node(type: string, style: Record<string, unknown>, ...children: (Node | string)[]): Node {
  return { type, props: { style: { display: 'flex', ...style }, children } };
}

export type Card = { label: string; title: string; description: string };

export async function renderCard({ label, title, description }: Card) {
  const card = node(
    'div',
    {
      width: '100%',
      height: '100%',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      padding: '72px 80px',
      backgroundColor: color.background,
      borderBottom: `8px solid ${color.ember}`,
      fontFamily: 'Geist',
    },
    node(
      'div',
      { display: 'flex', alignItems: 'center', gap: 18 },
      {
        type: 'img',
        props: {
          src: `data:image/svg+xml;base64,${Buffer.from(MARK).toString('base64')}`,
          width: 52,
          height: 52,
        },
      },
      node(
        'div',
        { display: 'flex', fontFamily: 'Merriweather', fontSize: 34 },
        node('span', { color: color.ink, fontWeight: 700 }, 'Auditeur'),
      ),
    ),
    node(
      'div',
      { display: 'flex', flexDirection: 'column', gap: 22 },
      node(
        'div',
        {
          color: color.ember,
          fontSize: 26,
          fontWeight: 500,
          letterSpacing: 4,
          textTransform: 'uppercase',
        },
        // Non-breaking spaces: satori treats "HANDS-ON" as a break point and swallows the space after it.
        label.replaceAll(' ', '\u00a0'),
      ),
      node(
        'div',
        {
          color: color.ink,
          fontFamily: 'Merriweather',
          fontSize: 68,
          fontWeight: 700,
          lineHeight: 1.15,
        },
        title,
      ),
      node(
        'div',
        { color: color.muted, fontSize: 30, lineHeight: 1.4, maxWidth: 960 },
        description,
      ),
    ),
  );

  const svg = await satori(card as never, { width: 1200, height: 630, fonts: [...fonts] });

  return new Resvg(svg).render().asPng();
}
