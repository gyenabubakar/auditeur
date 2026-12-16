CREATE TABLE "members" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auditeur_alert_states" (
	"tenant_id" text,
	"rule_id" text,
	"cursor" bigint NOT NULL,
	"last_fired_at" timestamp with time zone,
	CONSTRAINT "auditeur_alert_states_pkey" PRIMARY KEY("tenant_id","rule_id")
);
--> statement-breakpoint
CREATE TABLE "auditeur_anchor_receipts" (
	"anchor" text,
	"tenant_id" text,
	"sequence" bigint,
	"receipt" text,
	"published_at" timestamp with time zone DEFAULT date_trunc('milliseconds'::text, clock_timestamp()) NOT NULL,
	"disagrees" boolean DEFAULT false NOT NULL,
	CONSTRAINT "auditeur_anchor_receipts_pkey" PRIMARY KEY("anchor","tenant_id","sequence")
);
--> statement-breakpoint
CREATE TABLE "auditeur_certificates" (
	"tenant_id" text,
	"event_id" text,
	"payload" text NOT NULL,
	"key_id" text NOT NULL,
	"signature" bytea NOT NULL,
	CONSTRAINT "auditeur_certificates_pkey" PRIMARY KEY("tenant_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "auditeur_chain_heads" (
	"tenant_id" text PRIMARY KEY,
	"sequence" bigint NOT NULL,
	"hash" bytea,
	CONSTRAINT "auditeur_chain_heads_hash" CHECK (("sequence" = 0) = ("hash" is null))
);
--> statement-breakpoint
CREATE TABLE "auditeur_checkpoints" (
	"tenant_id" text,
	"sequence" bigint,
	"head_hash" bytea NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"key_id" text NOT NULL,
	"signature" bytea NOT NULL,
	CONSTRAINT "auditeur_checkpoints_pkey" PRIMARY KEY("tenant_id","sequence")
);
--> statement-breakpoint
CREATE TABLE "auditeur_coalesce" (
	"tenant_id" text,
	"action" text,
	"key_hash" text,
	"window_start" timestamp with time zone,
	"window_end" timestamp with time zone NOT NULL,
	"after" integer NOT NULL,
	"count" bigint NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	CONSTRAINT "auditeur_coalesce_pkey" PRIMARY KEY("tenant_id","action","key_hash","window_start")
);
--> statement-breakpoint
CREATE TABLE "auditeur_erasures" (
	"tenant_id" text,
	"event_id" text,
	"subject_id" text NOT NULL,
	"request_ref" text,
	"kids_destroyed" jsonb NOT NULL,
	"entries_affected" bigint NOT NULL,
	"erased_at" timestamp with time zone DEFAULT date_trunc('milliseconds'::text, clock_timestamp()) NOT NULL,
	CONSTRAINT "auditeur_erasures_pkey" PRIMARY KEY("tenant_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "auditeur_events" (
	"tenant_id" text,
	"recorded_at" timestamp with time zone DEFAULT date_trunc('milliseconds'::text, clock_timestamp()),
	"id" text,
	"format" smallint NOT NULL,
	"body" bytea NOT NULL,
	"body_hash" bytea NOT NULL,
	"action" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"affected_user_id" text,
	"target_type" text,
	"target_id" text,
	"outcome" text NOT NULL,
	"changed_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"request_id" text,
	"call_id" text,
	"agent_id" text,
	"agent_name" text,
	"country" char(2),
	"occurred_at" timestamp with time zone,
	"idempotency_key" text,
	"tier" text,
	CONSTRAINT "auditeur_events_pkey" PRIMARY KEY("tenant_id","recorded_at","id")
);
--> statement-breakpoint
CREATE TABLE "auditeur_holds" (
	"tenant_id" text,
	"hold_id" text,
	"subject_id" text,
	"filter" jsonb,
	"reason" text NOT NULL,
	"placed_by" text NOT NULL,
	"placed_at" timestamp with time zone DEFAULT date_trunc('milliseconds'::text, clock_timestamp()) NOT NULL,
	"released_by" text,
	"released_at" timestamp with time zone,
	CONSTRAINT "auditeur_holds_pkey" PRIMARY KEY("tenant_id","hold_id"),
	CONSTRAINT "auditeur_holds_released" CHECK (("released_by" is null) = ("released_at" is null))
);
--> statement-breakpoint
CREATE TABLE "auditeur_idempotency" (
	"tenant_id" text,
	"idempotency_key" text,
	"event_id" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "auditeur_idempotency_pkey" PRIMARY KEY("tenant_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "auditeur_intake" (
	"tenant_id" text,
	"id" text,
	"recorded_at" timestamp with time zone DEFAULT date_trunc('milliseconds'::text, clock_timestamp()) NOT NULL,
	"entry" jsonb NOT NULL,
	CONSTRAINT "auditeur_intake_pkey" PRIMARY KEY("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "auditeur_keys" (
	"tenant_id" text,
	"kid" text,
	"scope" text NOT NULL,
	"subject_id" text,
	"event_id" text,
	"kek_id" text NOT NULL,
	"wrapped" bytea,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"destroyed_at" timestamp with time zone,
	CONSTRAINT "auditeur_keys_pkey" PRIMARY KEY("tenant_id","kid"),
	CONSTRAINT "auditeur_keys_scope" CHECK ("scope" in ('subject', 'entry', 'secret-hmac', 'index', 'config')),
	CONSTRAINT "auditeur_keys_subject" CHECK (("scope" = 'subject') = ("subject_id" is not null)),
	CONSTRAINT "auditeur_keys_destroyed" CHECK (("wrapped" is null) = ("destroyed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "auditeur_meta" (
	"key" text PRIMARY KEY,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auditeur_pending" (
	"tenant_id" text,
	"id" text,
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "auditeur_pending_pkey" PRIMARY KEY("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "auditeur_purge_steps" (
	"tenant_id" text,
	"purge_id" text,
	"step" text,
	"done_at" timestamp with time zone DEFAULT date_trunc('milliseconds'::text, clock_timestamp()) NOT NULL,
	CONSTRAINT "auditeur_purge_steps_pkey" PRIMARY KEY("tenant_id","purge_id","step"),
	CONSTRAINT "auditeur_purge_steps_step" CHECK ("step" in ('deleted', 'cleaned'))
);
--> statement-breakpoint
CREATE TABLE "auditeur_purges" (
	"tenant_id" text,
	"purge_id" text,
	"tier" text NOT NULL,
	"before" timestamp with time zone NOT NULL,
	"ranges" jsonb NOT NULL,
	"count" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"key_id" text NOT NULL,
	"signature" bytea NOT NULL,
	CONSTRAINT "auditeur_purges_pkey" PRIMARY KEY("tenant_id","purge_id")
);
--> statement-breakpoint
CREATE TABLE "auditeur_seals" (
	"tenant_id" text,
	"sequence" bigint,
	"event_id" text NOT NULL,
	"prev_hash" bytea,
	"hash" bytea NOT NULL,
	"sealed_at" timestamp with time zone DEFAULT date_trunc('milliseconds'::text, clock_timestamp()) NOT NULL,
	CONSTRAINT "auditeur_seals_pkey" PRIMARY KEY("tenant_id","sequence"),
	CONSTRAINT "auditeur_seals_event" UNIQUE("tenant_id","event_id"),
	CONSTRAINT "auditeur_seals_link" CHECK ("sequence" >= 1 and ("sequence" = 1) = ("prev_hash" is null))
);
--> statement-breakpoint
CREATE TABLE "auditeur_streams" (
	"tenant_id" text,
	"stream_id" text,
	"destination_type" text NOT NULL,
	"config" text NOT NULL,
	"filter" jsonb,
	"pii" text NOT NULL,
	"cursor" bigint NOT NULL,
	"status" text NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"last_delivered_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds'::text, clock_timestamp()) NOT NULL,
	CONSTRAINT "auditeur_streams_pkey" PRIMARY KEY("tenant_id","stream_id"),
	CONSTRAINT "auditeur_streams_pii" CHECK ("pii" in ('mask', 'decrypt')),
	CONSTRAINT "auditeur_streams_status" CHECK ("status" in ('active', 'paused', 'failing'))
);
--> statement-breakpoint
CREATE TABLE "auditeur_subject_refs" (
	"tenant_id" text,
	"event_id" text,
	"subject_id" text,
	"role" text,
	CONSTRAINT "auditeur_subject_refs_pkey" PRIMARY KEY("tenant_id","subject_id","event_id","role")
);
--> statement-breakpoint
CREATE TABLE "auditeur_subjects" (
	"tenant_id" text,
	"subject_id" text,
	"email_hmac" bytea,
	CONSTRAINT "auditeur_subjects_pkey" PRIMARY KEY("tenant_id","subject_id","email_hmac")
);
--> statement-breakpoint
CREATE INDEX "auditeur_anchor_receipts_disagrees" ON "auditeur_anchor_receipts" ("anchor") WHERE "disagrees";--> statement-breakpoint
CREATE INDEX "auditeur_checkpoints_created" ON "auditeur_checkpoints" ("created_at","tenant_id","sequence");--> statement-breakpoint
CREATE INDEX "auditeur_coalesce_end" ON "auditeur_coalesce" ("window_end");--> statement-breakpoint
CREATE UNIQUE INDEX "auditeur_events_id" ON "auditeur_events" ("tenant_id","id");--> statement-breakpoint
CREATE INDEX "auditeur_events_time" ON "auditeur_events" ("tenant_id",(coalesce("occurred_at", "recorded_at")) desc,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "auditeur_events_action" ON "auditeur_events" ("tenant_id","action" text_pattern_ops,(coalesce("occurred_at", "recorded_at")) desc,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "auditeur_events_actor" ON "auditeur_events" ("tenant_id","actor_id",(coalesce("occurred_at", "recorded_at")) desc,"id" DESC NULLS LAST) WHERE "actor_id" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_events_affected_user" ON "auditeur_events" ("tenant_id","affected_user_id",(coalesce("occurred_at", "recorded_at")) desc,"id" DESC NULLS LAST) WHERE "affected_user_id" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_events_target" ON "auditeur_events" ("tenant_id","target_type","target_id") WHERE "target_type" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_events_target_id" ON "auditeur_events" ("tenant_id","target_id",(coalesce("occurred_at", "recorded_at")) desc,"id" DESC NULLS LAST) WHERE "target_id" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_events_request" ON "auditeur_events" ("tenant_id","request_id") WHERE "request_id" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_events_call" ON "auditeur_events" ("tenant_id","call_id") WHERE "call_id" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_events_agent_id" ON "auditeur_events" ("tenant_id","agent_id",(coalesce("occurred_at", "recorded_at")) desc,"id" DESC NULLS LAST) WHERE "agent_id" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_events_agent_name" ON "auditeur_events" ("tenant_id","agent_name",(coalesce("occurred_at", "recorded_at")) desc,"id" DESC NULLS LAST) WHERE "agent_name" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_events_changed_fields" ON "auditeur_events" USING gin ("changed_fields");--> statement-breakpoint
CREATE INDEX "auditeur_idempotency_event" ON "auditeur_idempotency" ("tenant_id","event_id");--> statement-breakpoint
CREATE INDEX "auditeur_intake_order" ON "auditeur_intake" ("recorded_at","tenant_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "auditeur_keys_one_per_subject" ON "auditeur_keys" ("tenant_id","subject_id") WHERE "scope" = 'subject' and "destroyed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "auditeur_keys_one_per_tenant" ON "auditeur_keys" ("tenant_id","scope") WHERE "scope" in ('secret-hmac', 'index', 'config') and "destroyed_at" is null;--> statement-breakpoint
CREATE INDEX "auditeur_keys_subject" ON "auditeur_keys" ("tenant_id","subject_id") WHERE "subject_id" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_keys_event" ON "auditeur_keys" ("tenant_id","event_id") WHERE "event_id" is not null;--> statement-breakpoint
CREATE INDEX "auditeur_pending_order" ON "auditeur_pending" ("tenant_id","recorded_at","id");--> statement-breakpoint
CREATE INDEX "auditeur_streams_due" ON "auditeur_streams" ("next_attempt_at" NULLS FIRST) WHERE "status" <> 'paused';--> statement-breakpoint
CREATE INDEX "auditeur_subject_refs_event" ON "auditeur_subject_refs" ("tenant_id","event_id");--> statement-breakpoint
CREATE INDEX "auditeur_subjects_email" ON "auditeur_subjects" ("tenant_id","email_hmac");