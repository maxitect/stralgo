CREATE TYPE "public"."player_action" AS ENUM('start', 'pause', 'stop');--> statement-breakpoint
CREATE TABLE "player_event_counts" (
	"day" date NOT NULL,
	"action" "player_action" NOT NULL,
	"events" integer NOT NULL,
	CONSTRAINT "player_event_counts_day_action_pk" PRIMARY KEY("day","action"),
	CONSTRAINT "player_event_counts_events_check" CHECK ("player_event_counts"."events" >= 1)
);
