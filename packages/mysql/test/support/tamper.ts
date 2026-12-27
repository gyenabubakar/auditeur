import type { IndexColumns, Tamper } from 'auditeur';
import type { Pool } from 'mysql2/promise';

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

function hex(value: string | null): Buffer | null {
  return value === null ? null : Buffer.from(value, 'hex');
}

function signatureOf(signature: string): Buffer {
  return Buffer.from(signature, 'base64url');
}

function time(iso: string): string {
  return iso.replace('T', ' ').replace('Z', '');
}

function columnValue(name: keyof IndexColumns, value: unknown): unknown {
  if (name === 'changedFields') return JSON.stringify(value);

  if (name === 'occurredAt' && typeof value === 'string') return time(value);

  return value;
}

/**
 * Edits the tables as their owner can: by dropping the triggers in the way first. MySQL cannot
 * switch triggers off, so they stay dropped, in this test's own database.
 */
export function mysqlTamper(pool: Pool): Tamper {
  async function run(table: string, sql: string, params: unknown[]): Promise<void> {
    await pool.query(`drop trigger if exists ${table}_no_update`);
    await pool.query(`drop trigger if exists ${table}_no_delete`);
    await pool.query(sql, params);
  }

  return {
    setBody: (tenantId, id, tampered) =>
      run(
        'auditeur_events',
        'update auditeur_events set body = ?, body_hash = ? where tenant_id = ? and id = ?',
        [Buffer.from(tampered.body), hex(tampered.bodyHash), tenantId, id],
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
        [hex(seal.prevHash), hex(seal.hash), tenantId, sequence],
      ),
    setHead: (tenantId, head) =>
      run(
        'auditeur_chain_heads',
        'update auditeur_chain_heads set sequence = ?, hash = ? where tenant_id = ?',
        [head.sequence, hex(head.hash), tenantId],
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
        'replace into auditeur_checkpoints (tenant_id, sequence, head_hash, created_at, key_id, signature) values (?, ?, ?, ?, ?, ?)',
        [
          checkpoint.tenantId,
          checkpoint.sequence,
          hex(checkpoint.headHash),
          time(checkpoint.createdAt),
          checkpoint.keyId,
          signatureOf(checkpoint.signature),
        ],
      ),
    insertPurgeRecord: (record) =>
      run(
        'auditeur_purges',
        'insert into auditeur_purges (tenant_id, purge_id, tier, `before`, ranges, count, created_at, key_id, signature) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          record.tenantId,
          record.purgeId,
          record.tier,
          time(record.before),
          JSON.stringify(record.ranges),
          record.count,
          time(record.createdAt),
          record.keyId,
          signatureOf(record.signature),
        ],
      ),
  };
}
