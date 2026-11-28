CREATE TABLE "config_commands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" text NOT NULL,
	"command" text NOT NULL,
	"wire_value" integer NOT NULL,
	"chirpstack_queue_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "config_commands_device_created_idx" ON "config_commands" USING btree ("device_id","created_at");