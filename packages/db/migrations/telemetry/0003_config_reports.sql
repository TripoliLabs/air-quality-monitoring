CREATE TABLE "config_reports" (
	"received_at" timestamp with time zone NOT NULL,
	"device_id" text NOT NULL,
	"version" smallint NOT NULL,
	"last_result" text NOT NULL,
	"last_cmd" smallint NOT NULL,
	"interval_s" integer NOT NULL,
	"pm_offset_x10" smallint NOT NULL,
	"temp_offset_x100" smallint NOT NULL,
	CONSTRAINT "config_reports_device_id_received_at_pk" PRIMARY KEY("device_id","received_at")
);

--> statement-breakpoint
-- Custom: a hypertable on received_at. Reports are rare (a few per node per day),
-- so chunks are large. Kept with no retention: they record which offsets applied when.
SELECT create_hypertable('config_reports', by_range('received_at', INTERVAL '90 days'));
