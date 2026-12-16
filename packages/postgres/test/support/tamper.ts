import type { IndexColumns, Tamper } from 'auditeur';
import type pg from 'pg';
import type { Names } from '~/sql/names.ts';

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

function base64(signature: string): string {
  return Buffer.from(signature, 'base64url').toString('base64');
}

/**
 * Edits the tables as their owner can: with the insert-only triggers switched off for the
 * statement (`session_replication_role = replica`, which needs a superuser).
 */
export function pgTamper(admin: pg.Pool, n: Names): Tamper {
  async function run(sql: string, params: unknown[]): Promise<void> {
    const client = await admin.connect();

    try {
      await client.query('begin');
      await client.query('set local session_replication_role = replica');
      await client.query(sql, params);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    setBody: (tenantId, id, tampered) =>
      run(
        `update ${n.events} set body = $3, body_hash = decode($4, 'hex') where tenant_id = $1 and id = $2`,
        [tenantId, id, Buffer.from(tampered.body), tampered.bodyHash],
      ),
    setColumn: (tenantId, id, column) =>
      run(`update ${n.events} set ${COLUMN[column.name]} = $3 where tenant_id = $1 and id = $2`, [
        tenantId,
        id,
        column.value,
      ]),
    deleteEntry: (tenantId, id) =>
      run(`delete from ${n.events} where tenant_id = $1 and id = $2`, [tenantId, id]),
    deleteSeal: (tenantId, sequence) =>
      run(`delete from ${n.seals} where tenant_id = $1 and sequence = $2`, [tenantId, sequence]),
    setSeal: (tenantId, sequence, seal) =>
      run(
        `update ${n.seals} set prev_hash = decode($3, 'hex'), hash = decode($4, 'hex') where tenant_id = $1 and sequence = $2`,
        [tenantId, sequence, seal.prevHash, seal.hash],
      ),
    setHead: (tenantId, head) =>
      run(`update ${n.heads} set sequence = $2, hash = decode($3, 'hex') where tenant_id = $1`, [
        tenantId,
        head.sequence,
        head.hash,
      ]),
    deleteCheckpoint: (tenantId, sequence) =>
      run(`delete from ${n.checkpoints} where tenant_id = $1 and sequence = $2`, [
        tenantId,
        sequence,
      ]),
    setCheckpoint: (checkpoint) =>
      run(
        `insert into ${n.checkpoints} (tenant_id, sequence, head_hash, created_at, key_id, signature)
         values ($1, $2, decode($3, 'hex'), $4, $5, decode($6, 'base64'))
         on conflict (tenant_id, sequence) do update set head_hash = excluded.head_hash,
           created_at = excluded.created_at, key_id = excluded.key_id, signature = excluded.signature`,
        [
          checkpoint.tenantId,
          checkpoint.sequence,
          checkpoint.headHash,
          checkpoint.createdAt,
          checkpoint.keyId,
          base64(checkpoint.signature),
        ],
      ),
    insertPurgeRecord: (record) =>
      run(
        `insert into ${n.purges} (tenant_id, purge_id, tier, before, ranges, count, created_at, key_id, signature)
         values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, decode($9, 'base64'))`,
        [
          record.tenantId,
          record.purgeId,
          record.tier,
          record.before,
          JSON.stringify(record.ranges),
          record.count,
          record.createdAt,
          record.keyId,
          base64(record.signature),
        ],
      ),
  };
}
