ALTER TABLE "bookings" ADD COLUMN "original_rate_per_night" integer;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "override_rate_per_night" integer;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "rate_override_by" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "rate_override_reason" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "rate_override_at" timestamp with time zone;