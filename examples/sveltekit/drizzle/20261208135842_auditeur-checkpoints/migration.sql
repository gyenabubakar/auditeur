CREATE TABLE "auditeur_anchor_receipts" (
	"anchor" text,
	"tenant_id" text,
	"sequence" bigint,
	"receipt" text,
	"published_at" timestamp with time zone DEFAULT date_trunc('milliseconds'::text, clock_timestamp()) NOT NULL,
	CONSTRAINT "auditeur_anchor_receipts_pkey" PRIMARY KEY("anchor","tenant_id","sequence")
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
CREATE INDEX "auditeur_checkpoints_created" ON "auditeur_checkpoints" ("created_at","tenant_id","sequence");