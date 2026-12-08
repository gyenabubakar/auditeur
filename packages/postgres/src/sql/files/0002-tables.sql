-- Auditeur schema version 2: signed checkpoints and anchor receipts.

-- Signed statements that a tenant's chain had head_hash at sequence. Insert-only.
create table {{checkpoints}} (
  tenant_id  text        not null,
  sequence   bigint      not null,
  head_hash  bytea       not null,
  created_at timestamptz not null,
  key_id     text        not null,
  signature  bytea       not null,
  constraint auditeur_checkpoints_pkey primary key (tenant_id, sequence)
);
--> statement-breakpoint
create index auditeur_checkpoints_created on {{checkpoints}} (created_at, tenant_id, sequence);
--> statement-breakpoint

-- Which anchor holds a copy of which checkpoint. Insert-only.
create table {{receipts}} (
  anchor       text        not null,
  tenant_id    text        not null,
  sequence     bigint      not null,
  receipt      text,
  published_at timestamptz not null default date_trunc('milliseconds', clock_timestamp()),
  constraint auditeur_anchor_receipts_pkey primary key (anchor, tenant_id, sequence)
);
--> statement-breakpoint
