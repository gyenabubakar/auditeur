import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { createInstance } from '~/auditeur.ts';
import { ImpersonationStarted } from '~/catalog/impersonation.ts';
import { AuditConfigError } from '~/errors.ts';
import { memoryAdapter } from '~/memory/adapter.ts';
import { writerOf } from '~/named-methods.ts';
import { d, toText } from '~/query/describe.ts';
import { AuditLogViewed } from '~/query/internal-events.ts';
import { TEST_KEK } from '~/testing/index.ts';
import { defineEvent } from './define-event.ts';
import { secret } from './markers.ts';
import type { EventMap } from './types.ts';

const ZOE = { id: 'usr_zoe', email: 'zoe@example.com', name: 'Zoë' };
const CONTEXT = { tenantId: 'tenant_acme', actor: { type: 'user' as const, user: ZOE } };
const REPORT = { type: 'report', id: 'rep_1', name: 'Q1' };

const Exported = defineEvent('report.exported', {
  standalone: true,
  target: 'report',
  metadata: z.object({ ticket: z.string(), token: z.string() }),
  privacy: { 'metadata.token': secret() },
  label: { en: 'Report exported', de: 'Bericht exportiert' },
  describe: {
    en: (e) => d`${e.actor} exported ${e.target}`,
    de: (e) => d`${e.actor} hat ${e.target} exportiert`,
  },
});

const Mine = Exported.extend({
  tier: 'critical',
  label: { en: 'Report downloaded', sw: 'Ripoti imepakuliwa' },
  describe: { en: (e, base) => d`${base} (ticket ${e.metadata.ticket})` },
});

function setup<E extends EventMap>(events: E) {
  const audit = createInstance(
    {
      database: memoryAdapter(),
      events,
      keys: { kek: TEST_KEK },
      retention: { tiers: { critical: '7y', standard: '1y' }, default: 'standard' },
    },
    true,
  );

  async function exported(locale: string) {
    const page = await audit.context.run(CONTEXT, () =>
      audit.query({ locale, filter: 'action:report.exported' }),
    );

    return page.entries[0]!;
  }

  return { audit, writer: writerOf(audit), exported };
}

describe('Event.extend()', () => {
  it('changes the label, the description and the tier, even when the original is logged', async () => {
    const t = setup({ Exported: Mine });
    const entry = await t.audit.context.run(CONTEXT, () =>
      t.writer.log(Exported, { target: REPORT, metadata: { ticket: 'T-9', token: 'tok' } }),
    );

    expect(entry.tier).toBe('critical');

    const english = await t.exported('en');
    const german = await t.exported('de');
    const swahili = await t.exported('sw');

    expect([english.label, german.label, swahili.label]).toEqual([
      'Report downloaded',
      'Bericht exportiert',
      'Ripoti imepakuliwa',
    ]);
    expect(toText(english.description)).toBe('Zoë exported Q1 (ticket T-9)');
    expect(english.description.map((part) => part.kind)).toEqual([
      'actor',
      'text',
      'target',
      'text',
      'value',
      'text',
    ]);
    expect(toText(german.description)).toBe('Zoë hat Q1 exportiert');
    expect(Mine.action).toBe(Exported.action);
  });

  it('wins over its original when both are registered', async () => {
    const t = setup({ Exported, Mine });

    await t.audit.context.run(CONTEXT, () =>
      t.audit.log.Mine({ target: REPORT, metadata: { ticket: 'T-1', token: 'tok' } }),
    );

    expect((await t.exported('en')).label).toBe('Report downloaded');
    expect(t.audit.has(Exported) && t.audit.has(Mine)).toBe(true);
  });

  it('builds on an extension, keeping the first event as the original', async () => {
    const Again = Mine.extend({ label: { en: 'Report saved' } });
    const t = setup({ Again });

    await t.audit.context.run(CONTEXT, () =>
      t.writer.log(Exported, { target: REPORT, metadata: { ticket: 'T-2', token: 'tok' } }),
    );

    const entry = await t.exported('en');

    expect(entry.label).toBe('Report saved');
    expect(toText(entry.description)).toBe('Zoë exported Q1 (ticket T-2)');
  });

  it('gets the plain sentence as its base when the original misses a value', async () => {
    const Note = defineEvent('report.noted', {
      standalone: true,
      target: 'report',
      metadata: z.object({ note: z.string().optional() }),
      describe: { en: (e) => d`${e.actor} noted ${e.metadata.note}` },
    });
    const Noted = Note.extend({ describe: { en: (_e, base) => d`${base}!` } });
    const t = setup({ Noted });

    await t.audit.context.run(CONTEXT, () => t.audit.log.Noted({ target: REPORT, metadata: {} }));

    const page = await t.audit.context.run(CONTEXT, () =>
      t.audit.query({ filter: 'action:report.noted' }),
    );

    expect(toText(page.entries[0]!.description)).toBe('Zoë — report.noted — Q1!');
  });

  it('works on a catalog event', () => {
    const Started = ImpersonationStarted.extend({ label: { en: 'Support session started' } });

    expect(Started.options.label.en).toBe('Support session started');
    expect(Started.options.label.de).toBe(ImpersonationStarted.options.label.de);
    expect(Started.options.privacy).toBe(ImpersonationStarted.options.privacy);
  });

  it('refuses anything but a label, a description and a tier', () => {
    expect(() => Exported.extend({ metadata: z.object({}) } as never)).toThrow(
      'report.exported: extend() changes only label, describe and tier, not metadata',
    );
    expect(() => Exported.extend({ label: { en: '' } })).toThrow(AuditConfigError);
    expect(() => Exported.extend({ describe: { en: 'text' as never } })).toThrow(
      'report.exported: describe.en must be a function',
    );
    expect(() => AuditLogViewed.extend({ label: { en: 'Seen' } })).toThrow(
      'audit_log.viewed is written by auditeur itself',
    );

    Exported.extend({
      // @ts-expect-error A secret() field is never given to describe.
      describe: { en: (e) => d`${e.metadata.token}` },
    });
  });
});
