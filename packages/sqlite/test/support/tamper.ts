import type { Client, InValue } from '@libsql/client';
import type { IndexColumns, Tamper } from 'auditeur';

const COLUMN: Record<keyof IndexColumns, string> = {
  action: 'action',
  actorType: 'actor_type',
  actorId: 'actor_id',
  affectedUserId: 'affected_user_id',
  targetType: 'target_type',
  targetId: 'target_id',
  outcome: 'outcome',
  changedFields: 'changed_fields',
  requestId: 'request_id',
  callId: 'call_id',
  agentId: 'agent_id',
  agentName: 'agent_name',
  country: 'country',
  occurredAt: 'occurred_at',
  idempotencyKey: 'idempotency_key',
  tier: 'tier',
};

function columnValue(name: keyof IndexColumns, value: unknown): InValue {
  return name === 'changedFields' ? JSON.stringify(value) : (value as InValue);
}

/** Edits the tables as their owner can: by dropping the triggers in the way first. */
export function sqliteTamper(client: Client): Tamper {
  async function run(table: string, sql: string, args: InValue[]): Promise<void> {
    for (const rule of ['no_update', 'no_delete', 'no_replace']) {
      await client.execute(`drop trigger if exists ${table}_${rule}`);
    }

    await client.execute({ sql, args });
  }

  return {
    setBody: (tenantId, id, tampered) =>
      run(
        'auditeur_events',
        'update auditeur_events set body = ?, body_hash = ? where tenant_id = ? and id = ?',
        [tampered.body.slice().buffer, tampered.bodyHash, tenantId, id],
      ),
    setColumn: (tenantId, id, column) =>
      run(
        'auditeur_events',
        `update auditeur_events set ${COLUMN[column.name]} = ? where tenant_id = ? and id = ?`,
        [columnValue(column.name, column.value), tenantId, id],
      ),
    deleteEntry: (tenantId, id) =>
      run('auditeur_events', 'delete from auditeur_events where tenant_id = ? and id = ?', [
        tenantId,
        id,
      ]),
    deleteSeal: (tenantId, sequence) =>
      run('auditeur_seals', 'delete from auditeur_seals where tenant_id = ? and sequence = ?', [
        tenantId,
        sequence,
      ]),
    setSeal: (tenantId, sequence, seal) =>
      run(
        'auditeur_seals',
        'update auditeur_seals set prev_hash = ?, hash = ? where tenant_id = ? and sequence = ?',
        [seal.prevHash, seal.hash, tenantId, sequence],
      ),
    setHead: (tenantId, head) =>
      run(
        'auditeur_chain_heads',
        'update auditeur_chain_heads set sequence = ?, hash = ? where tenant_id = ?',
        [head.sequence, head.hash, tenantId],
      ),
    deleteCheckpoint: (tenantId, sequence) =>
      run(
        'auditeur_checkpoints',
        'delete from auditeur_checkpoints where tenant_id = ? and sequence = ?',
        [tenantId, sequence],
      ),
    setCheckpoint: (checkpoint) =>
      run(
        'auditeur_checkpoints',
        'insert or replace into auditeur_checkpoints (tenant_id, sequence, head_hash, created_at, key_id, signature) values (?, ?, ?, ?, ?, ?)',
        [
          checkpoint.tenantId,
          checkpoint.sequence,
          checkpoint.headHash,
          checkpoint.createdAt,
          checkpoint.keyId,
          Buffer.from(checkpoint.signature, 'base64url').toString('base64'),
        ],
      ),
    insertPurgeRecord: (record) =>
      run(
        'auditeur_purges',
        'insert into auditeur_purges (tenant_id, purge_id, tier, before, ranges, count, created_at, key_id, signature) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          record.tenantId,
          record.purgeId,
          record.tier,
          record.before,
          JSON.stringify(record.ranges),
          record.count,
          record.createdAt,
          record.keyId,
          Buffer.from(record.signature, 'base64url').toString('base64'),
        ],
      ),
  };
}
