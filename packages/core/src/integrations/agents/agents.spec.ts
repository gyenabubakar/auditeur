import { describe, expect, it } from 'vitest';
import { AgentToolCalled, AgentToolRead } from '~/catalog/agents.ts';
import { AuditConfigError, AuditValidationError } from '~/errors.ts';
import {
  ADA,
  AGENT,
  agentAudit,
  BOB,
  entriesOf,
  inContext,
  metadataOf,
  TENANT,
  updateDocument,
} from '~/integrations/_test/agents.ts';
import { createTestAudit } from '~/testing/index.ts';
import { agentActor, agentDenied, auditToolCall, currentToolCall, denyToolCall } from './index.ts';
import { keptNames, trackToolCall } from './tool-call.ts';

describe('agentActor', () => {
  it('builds an agent actor, with or without an id, a proof of the name and a user', () => {
    expect(agentActor({ name: 'support-bot', onBehalfOf: ADA })).toEqual({
      type: 'agent',
      name: 'support-bot',
      id: null,
      verified: false,
      onBehalfOf: ADA,
    });
    expect(agentActor({ name: 'Claude', id: 'conn_1', verified: true })).toEqual({
      type: 'agent',
      name: 'Claude',
      id: 'conn_1',
      verified: true,
      onBehalfOf: null,
    });
  });
});

describe('the agent in the context', () => {
  it('stores the user the agent acts for as the agent acting for that user', async () => {
    const audit = agentAudit();

    await inContext(audit, () => updateDocument(audit));

    const [entry] = await entriesOf(audit, 'document.updated');

    expect(entry!.actor).toEqual({
      type: 'agent',
      id: AGENT.id,
      name: 'Claude',
      verified: true,
      onBehalfOf: ADA,
    });
  });

  it('leaves another user written in the same context as that user', async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      audit.log.DocumentUpdated({
        actor: { type: 'user', user: BOB },
        target: { id: 'doc_2' },
        changes: { before: null, after: { title: 'Bob wrote this' } },
      }),
    );

    const [entry] = await entriesOf(audit, 'document.updated');

    expect(entry!.actor).toEqual({ type: 'user', user: BOB });
  });

  it('relabels an actor given as an id only, and keeps the person in onBehalfOf', async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      audit.log.DocumentUpdated({
        actor: { type: 'user', id: ADA.id },
        target: { id: 'doc_3' },
        changes: { before: null, after: { title: 'By id' } },
      }),
    );

    const [entry] = await entriesOf(audit, 'document.updated');

    expect(entry!.actor).toMatchObject({
      type: 'agent',
      name: 'Claude',
      onBehalfOf: { id: ADA.id },
    });
  });

  it('does nothing without an agent in the context', async () => {
    const audit = agentAudit();

    await audit.run({ tenantId: TENANT, actor: { type: 'user', user: ADA } }, () =>
      updateDocument(audit),
    );

    expect((await entriesOf(audit, 'document.updated'))[0]!.actor).toEqual({
      type: 'user',
      user: ADA,
    });
  });

  it('works through bind() too, for runtimes without AsyncLocalStorage', async () => {
    const audit = agentAudit();
    const bound = audit.bind({
      tenantId: TENANT,
      actor: { type: 'user', user: ADA },
      agent: AGENT,
    });

    await bound.log.DocumentUpdated({
      target: { id: 'doc_4' },
      changes: { before: null, after: { title: 'Bound' } },
    });

    expect((await entriesOf(audit, 'document.updated'))[0]!.actor).toMatchObject({
      type: 'agent',
      id: AGENT.id,
    });
  });

  it('is found with agent: by id, with agent_name: by name, and its person with actor:', async () => {
    const audit = agentAudit();

    await inContext(audit, () => updateDocument(audit));

    for (const filter of [
      `agent:${AGENT.id}`,
      'agent_name:Claude',
      `actor:${ADA.id}`,
      'actor_type:agent',
    ]) {
      const page = await inContext(audit, () => audit.query({ filter }));
      const actions = page.entries.map((entry) => entry.action);

      expect(
        actions.filter((action) => !action.startsWith('audit_log.')),
        filter,
      ).toEqual(['document.updated']);
    }

    for (const filter of ['agent:Gemini', 'agent:Claude', 'agent_name:Gemini']) {
      const none = await inContext(audit, () => audit.query({ filter }));

      expect(none.entries, filter).toEqual([]);
    }
  });

  it('puts the agent columns in a CSV export', async () => {
    const audit = agentAudit();

    await inContext(audit, () => updateDocument(audit));

    let csv = '';

    await inContext(audit, async () => {
      for await (const chunk of audit.export({ format: 'csv', filter: 'action:document.*' })) {
        csv += chunk;
      }
    });

    const [header, row] = csv.split('\n').filter((line) => !line.startsWith('#'));
    const columns = header!.split(',');
    const values = row!.split(',');

    expect(columns).toEqual(expect.arrayContaining(['call_id', 'agent_id', 'agent_verified']));
    expect(values[columns.indexOf('agent_id')]).toBe(AGENT.id);
    expect(values[columns.indexOf('agent_verified')]).toBe('true');
    expect(values[columns.indexOf('call_id')]).toBe('');
  });
});

describe('auditToolCall', () => {
  it('logs one agent.tool_called, and gives the entries the call writes its id', async () => {
    const audit = agentAudit();

    const result = await inContext(audit, () =>
      auditToolCall(
        audit,
        {
          tool: 'update_document',
          arguments: { id: 'doc_1', title: 'Plan', token: 'sk-1' },
          keep: ['id'],
        },
        async () => {
          await updateDocument(audit);

          return 'ok';
        },
      ),
    );

    expect(result).toBe('ok');

    const [call] = await entriesOf(audit, 'agent.tool_called');
    const [nested] = await entriesOf(audit, 'document.updated');

    expect(metadataOf(call!)).toMatchObject({
      tool: 'update_document',
      arguments: { id: 'doc_1' },
      maskedArguments: ['title', 'token'],
      outcome: 'succeeded',
      readOnly: false,
      session: 'conversation_9',
    });
    expect(JSON.stringify(call)).not.toContain('sk-1');
    expect(call!.actor).toMatchObject({ type: 'agent', id: AGENT.id, onBehalfOf: ADA });
    expect(call!.callId).toMatch(/^[0-9A-Z]{26}$/);
    expect(nested!.callId).toBe(call!.callId);

    expect(nested!.actor).toMatchObject({ type: 'agent', onBehalfOf: ADA });

    const found = await inContext(audit, () =>
      audit.query({ filter: `call:${call!.callId}`, order: 'newest' }),
    );

    expect(found.entries.map((entry) => entry.action).sort()).toEqual([
      'agent.tool_called',
      'document.updated',
    ]);
    expect(
      (await audit.entries()).filter(
        (entry) => entry.callId === null && !entry.action.startsWith('audit_log.'),
      ),
    ).toEqual([]);
  });

  it('passes verify() with the call id and the agent columns checked against the body', async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      auditToolCall(audit, { tool: 'update_document' }, () => updateDocument(audit)),
    );
    await audit.seal();

    expect(await audit.verify({ tenantId: TENANT })).toMatchObject({ ok: true, problems: [] });

    const [stored] = audit.database.entries();

    expect(stored!.index).toMatchObject({
      agentId: AGENT.id,
      agentName: 'Claude',
      callId: expect.stringMatching(/^[0-9A-Z]{26}$/),
    });
  });

  it('gives each of several parallel calls its own id', async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      Promise.all(
        ['a', 'b', 'c'].map((tool) =>
          auditToolCall(audit, { tool }, async () => {
            await new Promise((resolve) => setTimeout(resolve, Math.random() * 5));
            await updateDocument(audit, tool);
          }),
        ),
      ),
    );

    const calls = await entriesOf(audit, 'agent.tool_called');
    const updates = await entriesOf(audit, 'document.updated');

    expect(new Set(calls.map((entry) => entry.callId)).size).toBe(3);

    for (const call of calls) {
      const update = updates.find((entry) => entry.callId === call.callId);

      expect(update!.changes!.after).toEqual({ title: metadataOf(call).tool });
    }
  });

  it('logs what the tool threw, then throws it again', async () => {
    const audit = agentAudit();
    const failure = Object.assign(new Error('disk full'), { code: 'ENOSPC' });

    await expect(
      inContext(audit, () =>
        auditToolCall(audit, { tool: 'save' }, async () => {
          throw failure;
        }),
      ),
    ).rejects.toBe(failure);

    const [call] = await entriesOf(audit, 'agent.tool_called');

    expect(metadataOf(call!)).toMatchObject({
      outcome: 'tool_error',
      errorCode: 'ENOSPC',
      error: 'disk full',
    });
  });

  it('reads a stop that is not a failure as awaiting_approval, a timeout and an abort', async () => {
    const audit = agentAudit();
    for (const name of ['GraphInterrupt', 'TimeoutError', 'AbortError']) {
      await inContext(audit, () =>
        auditToolCall(audit, { tool: name }, async () => {
          throw Object.assign(new Error(name), { name });
        }),
      ).catch(() => undefined);
    }

    const outcomes = (await entriesOf(audit, 'agent.tool_called')).map(
      (entry) => metadataOf(entry).outcome,
    );

    expect(outcomes).toEqual(['awaiting_approval', 'timeout', 'cancelled']);
  });

  it("turns a call into a denial when denyToolCall() runs, even inside the tool's own catch", async () => {
    const audit = agentAudit();

    const result = await inContext(audit, () =>
      auditToolCall(audit, { tool: 'send_invoice', arguments: { id: 'inv_1' } }, async () => {
        try {
          throw new Error('plan limit reached');
        } catch (error) {
          denyToolCall('plan_limit');

          return { isError: true, text: String(error) };
        }
      }),
    );

    expect(result.isError).toBe(true);
    expect(await entriesOf(audit, 'agent.tool_called')).toHaveLength(1);

    const denied = await audit.expectDenied(AgentToolCalled, { reason: 'plan_limit' });

    expect(denied.callId).toMatch(/^[0-9A-Z]{26}$/);
    expect(metadataOf(denied)).toMatchObject({ tool: 'send_invoice', maskedArguments: ['id'] });
  });

  it('does nothing in denyToolCall() outside a call, and knows the call in progress', async () => {
    const audit = agentAudit();

    expect(() => denyToolCall('x')).not.toThrow();
    expect(currentToolCall()).toBeUndefined();

    await inContext(audit, () =>
      auditToolCall(audit, { tool: 'who' }, async () => {
        const call = currentToolCall();

        expect(call).toEqual({ id: expect.any(String), tool: 'who' });
        await updateDocument(audit);
      }),
    );
  });

  it('logs a successful read as agent.tool_read, and a failed read as agent.tool_called', async () => {
    const audit = agentAudit();

    await inContext(audit, async () => {
      await auditToolCall(audit, { tool: 'list', readOnly: true }, async () => [1]);
      await auditToolCall(audit, { tool: 'list', readOnly: true }, async () => {
        throw new Error('down');
      }).catch(() => undefined);
    });

    expect(await entriesOf(audit, 'agent.tool_read')).toHaveLength(1);
    expect(metadataOf((await entriesOf(audit, 'agent.tool_called'))[0]!)).toMatchObject({
      tool: 'list',
      outcome: 'tool_error',
      readOnly: true,
    });
  });

  it('counts repeated reads past the limit instead of writing them', async () => {
    const audit = agentAudit();

    await inContext(audit, async () => {
      for (let index = 0; index < 14; index += 1) {
        await auditToolCall(audit, { tool: 'list', readOnly: true }, async () => index);
      }
    });

    expect(await entriesOf(audit, 'agent.tool_read')).toHaveLength(10);
  });

  it("keeps the approval with the approver's id only", async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      auditToolCall(
        audit,
        {
          tool: 'delete_file',
          approval: {
            decision: 'approved',
            by: ADA,
            at: '2026-12-01T10:00:00.000Z',
            via: 'app',
            approvalId: 'ap_1',
          },
        },
        async () => 'deleted',
      ),
    );

    const [call] = await entriesOf(audit, 'agent.tool_called');

    expect(metadataOf(call!).approval).toEqual({
      decision: 'approved',
      by: { id: ADA.id },
      at: '2026-12-01T10:00:00.000Z',
      via: 'app',
      approvalId: 'ap_1',
    });
    expect(JSON.stringify(call!.metadata)).not.toContain('ada@example.com');
  });

  it('rejects an agent name with a NUL or a huge name before the tool runs', async () => {
    const audit = agentAudit();
    let ran = 0;

    for (const name of ['Cl\u0000aude', 'N'.repeat(201)]) {
      await expect(
        inContext(
          audit,
          () =>
            auditToolCall(audit, { tool: 'x' }, async () => {
              ran += 1;
            }),
          { ...AGENT, name },
        ),
      ).rejects.toThrow(/actor\.name/);
    }

    expect(ran).toBe(0);
    expect(audit.database.entries()).toHaveLength(0);
  });

  it('rejects any agent the pipeline would refuse before the tool runs', async () => {
    const audit = agentAudit();
    let ran = 0;
    const agents = [
      { ...AGENT, name: '' },
      { ...AGENT, id: '' },
      { ...AGENT, onBehalfOf: { id: '' } },
      { ...AGENT, onBehalfOf: { id: 'usr\u0000x' } },
    ];

    for (const agent of agents) {
      await expect(
        inContext(
          audit,
          () =>
            auditToolCall(audit, { tool: 'x' }, async () => {
              ran += 1;
            }),
          agent,
        ),
      ).rejects.toThrow(AuditValidationError);
    }

    expect(ran).toBe(0);
  });

  it('logs a call whose denial reason is blank as denied', async () => {
    const audit = agentAudit();

    for (const reason of ['', '  ']) {
      await inContext(audit, () =>
        auditToolCall(audit, { tool: 'x' }, async () => {
          denyToolCall(reason);
        }),
      );
    }

    const entries = await entriesOf(audit, 'agent.tool_called');

    expect(entries.map((entry) => entry.denialReason)).toEqual(['denied', 'denied']);
  });

  it('keeps a call to another server inside a served call for the same tool as its own call', async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      trackToolCall(
        { tool: 'search' },
        () => trackToolCall({ tool: 'search' }, async () => 1, { audit, remote: true }),
        { audit, side: 'served' },
      ),
    );

    const calls = await entriesOf(audit, 'agent.tool_called');

    expect(calls).toHaveLength(2);
    expect(new Set(calls.map((entry) => entry.callId)).size).toBe(2);
  });

  it('joins auditToolCall to a served call for the same tool: one entry', async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      trackToolCall(
        { tool: 'search' },
        () => auditToolCall(audit, { tool: 'search' }, async () => 1),
        { audit, side: 'served' },
      ),
    );

    expect(await entriesOf(audit, 'agent.tool_called')).toHaveLength(1);
  });

  it('keeps parallel calls to the same tool separate', async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      Promise.all([
        auditToolCall(audit, { tool: 'search' }, async () => 1),
        auditToolCall(audit, { tool: 'search' }, async () => 2),
      ]),
    );

    const calls = await entriesOf(audit, 'agent.tool_called');

    expect(new Set(calls.map((entry) => entry.callId)).size).toBe(2);
  });

  it('cuts the tool name, the call id and the argument names a client chose', async () => {
    const audit = agentAudit();
    const big = 'x'.repeat(2_000_000);

    await inContext(audit, () =>
      auditToolCall(
        audit,
        { tool: big, toolCallId: big, arguments: { [big]: 1, '\ud800': 2 } },
        () => 1,
      ),
    );

    const [entry] = await entriesOf(audit, 'agent.tool_called');
    const metadata = metadataOf(entry!);

    expect(metadata.tool).toHaveLength(200);
    expect(metadata.toolCallId).toHaveLength(200);
    expect(metadata.maskedArguments).toEqual(['x'.repeat(200), '�']);
    expect(audit.database.entries()[0]!.body.length).toBeLessThan(5_000);
  });

  it('keeps the arguments of a tool named like an Object property', async () => {
    const audit = agentAudit();

    for (const tool of ['constructor', 'toString', '__proto__']) {
      await inContext(audit, () =>
        auditToolCall(
          audit,
          { tool, arguments: { a: 1 }, keep: keptNames({ other: ['a'] }, tool) },
          () => 1,
        ),
      );
    }

    const calls = await entriesOf(audit, 'agent.tool_called');

    expect(calls.map((entry) => metadataOf(entry).tool)).toEqual([
      'constructor',
      'toString',
      '__proto__',
    ]);
    expect(calls.map((entry) => metadataOf(entry).maskedArguments)).toEqual([['a'], ['a'], ['a']]);
  });

  it('runs the tool and logs the call when a kept value or the error cannot be stored', async () => {
    const audit = agentAudit();
    let ran = 0;

    await expect(
      inContext(audit, () =>
        auditToolCall(
          audit,
          {
            tool: 't',
            arguments: { good: 'yes', evil: { $evil: 1 }, lone: '\ud800', big: 10n },
            keep: ['good', 'evil', 'lone', 'big'],
          },
          async () => {
            ran += 1;

            throw Object.assign(new Error('bad \ud800 text'), { code: Number.POSITIVE_INFINITY });
          },
        ),
      ),
    ).rejects.toThrow('bad');

    const [entry] = await entriesOf(audit, 'agent.tool_called');
    const metadata = metadataOf(entry!);

    expect(ran).toBe(1);
    expect(metadata).toMatchObject({
      outcome: 'tool_error',
      arguments: { good: 'yes' },
      maskedArguments: ['big', 'evil', 'lone'],
      invalidArguments: ['big', 'evil', 'lone'],
      errorCode: 'Infinity',
    });
  });

  it('joins a nested call to the same tool: one entry, one call id', async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      auditToolCall(audit, { tool: 'a' }, () =>
        auditToolCall(audit, { tool: 'a' }, async () => {
          await updateDocument(audit);
        }),
      ),
    );

    const calls = await entriesOf(audit, 'agent.tool_called');
    const [updated] = await entriesOf(audit, 'document.updated');

    expect(calls).toHaveLength(1);
    expect(updated!.callId).toBe(calls[0]!.callId);
  });

  it('refuses to run without an agent in the context', async () => {
    const audit = agentAudit();

    await expect(
      audit.run({ tenantId: TENANT }, () => auditToolCall(audit, { tool: 'x' }, async () => 1)),
    ).rejects.toThrow(AuditConfigError);
  });

  it('refuses something that is not an Auditeur instance', async () => {
    await expect(auditToolCall({} as never, { tool: 'x' }, async () => 1)).rejects.toThrow(
      AuditConfigError,
    );
    await expect(auditToolCall({} as never, { tool: 'x' }, async () => 1)).rejects.toThrow(
      /Pass an Auditeur instance/,
    );
  });

  it('logs a tool call through the app’s extension of agent.tool_called', async () => {
    const ToolUsed = AgentToolCalled.extend({ label: { en: 'Agent used a tool' } });
    const audit = createTestAudit({ events: { ToolUsed }, tenant: { default: TENANT } });

    await inContext(audit, () => auditToolCall(audit, { tool: 'search' }, async () => 1));

    const page = await inContext(audit, () => audit.read.ToolUsed());

    expect(page.entries.map((entry) => entry.label)).toEqual(['Agent used a tool']);
  });

  it('hides argument values and the error message from a reader who may not see sensitive data', async () => {
    const audit = agentAudit();

    await inContext(audit, () =>
      auditToolCall(
        audit,
        { tool: 't', arguments: { q: 'secret words' }, keep: ['q'] },
        async () => {
          throw new Error('boom with details');
        },
      ),
    ).catch(() => undefined);

    const stored = audit.database.entries()[0]!;
    const text = new TextDecoder().decode(stored.body);

    expect(text).not.toContain('secret words');
    expect(text).not.toContain('boom with details');
  });
});

describe('agentDenied', () => {
  it('logs a refusal before any tool ran, finding the tool in the request body', async () => {
    const audit = agentAudit();
    const request = new Request('https://app.test/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'send_invoice', arguments: { id: 'inv_1' } },
      }),
    });

    await inContext(audit, () => agentDenied(audit, { reason: 'no_plan', request }));

    const denied = await audit.expectDenied(AgentToolCalled, { reason: 'no_plan' });

    expect(metadataOf(denied)).toMatchObject({ tool: 'send_invoice', maskedArguments: ['id'] });
    expect(denied.callId).toBeNull();
    expect(await request.json()).toMatchObject({ method: 'tools/call' });
  });

  it('logs the refusal without a tool for a request that is not a tool call', async () => {
    const audit = agentAudit();
    const request = new Request('https://app.test/mcp', { method: 'POST', body: 'not json' });

    await inContext(audit, () => agentDenied(audit, { reason: 'plan_gate', request }));

    const denied = await audit.expectDenied(AgentToolCalled, { reason: 'plan_gate' });

    expect(metadataOf(denied).tool).toBeUndefined();
  });

  it('keeps who denied a call and when, for a call that waited for approval', async () => {
    const audit = agentAudit();
    const approval = {
      decision: 'denied' as const,
      by: ADA,
      at: '2026-12-01T10:00:00.000Z',
      via: 'app' as const,
      reason: 'not that file',
    };

    await inContext(audit, () =>
      agentDenied(audit, { reason: 'approval_denied', tool: 'delete_file', approval }),
    );

    const denied = await audit.expectDenied(AgentToolCalled, { reason: 'approval_denied' });

    expect(metadataOf(denied)).toMatchObject({
      tool: 'delete_file',
      approval: { decision: 'denied', by: { id: ADA.id }, reason: 'not that file' },
    });
  });

  it('takes the tool from the options', async () => {
    const audit = agentAudit();

    await inContext(audit, () => agentDenied(audit, { reason: 'scope', tool: 'delete_all' }));

    expect(metadataOf(await audit.expectDenied(AgentToolCalled, { reason: 'scope' })).tool).toBe(
      'delete_all',
    );
    expect(await entriesOf(audit, 'agent.tool_read')).toEqual([]);
    expect(AgentToolRead.action).toBe('agent.tool_read');
  });
});
