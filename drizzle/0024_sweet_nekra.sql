CREATE TABLE "inventory_blocks" (
	"id" text PRIMARY KEY NOT NULL,
	"room_type" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"room_count" integer NOT NULL,
	"reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
