CREATE TYPE "public"."curator_runtime" AS ENUM('api', 'host');--> statement-breakpoint
CREATE TABLE "curator_trace_calls" (
	"trace_id" integer NOT NULL,
	"round" integer NOT NULL,
	"sent_back" text,
	"reply" text NOT NULL,
	"error" text,
	"model" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cost_usd" numeric(10, 6),
	CONSTRAINT "curator_trace_calls_trace_id_round_pk" PRIMARY KEY("trace_id","round"),
	CONSTRAINT "curator_trace_calls_round_check" CHECK ("curator_trace_calls"."round" in (1, 2)),
	CONSTRAINT "curator_trace_calls_sent_back_check" CHECK (("curator_trace_calls"."round" = 1) = ("curator_trace_calls"."sent_back" is null)),
	CONSTRAINT "curator_trace_calls_finished_at_check" CHECK ("curator_trace_calls"."finished_at" >= "curator_trace_calls"."started_at"),
	CONSTRAINT "curator_trace_calls_usage_check" CHECK ("curator_trace_calls"."input_tokens" >= 0 and "curator_trace_calls"."output_tokens" >= 0 and "curator_trace_calls"."cost_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "curator_trace_results" (
	"trace_id" integer NOT NULL,
	"round" integer NOT NULL,
	"search" integer NOT NULL,
	"position" integer NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	CONSTRAINT "curator_trace_results_trace_id_round_search_position_pk" PRIMARY KEY("trace_id","round","search","position"),
	CONSTRAINT "curator_trace_results_position_check" CHECK ("curator_trace_results"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "curator_trace_searches" (
	"trace_id" integer NOT NULL,
	"round" integer NOT NULL,
	"position" integer NOT NULL,
	"query" text NOT NULL,
	"error" text,
	CONSTRAINT "curator_trace_searches_trace_id_round_position_pk" PRIMARY KEY("trace_id","round","position"),
	CONSTRAINT "curator_trace_searches_position_check" CHECK ("curator_trace_searches"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "curator_traces" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "curator_traces_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"runtime" "curator_runtime" NOT NULL,
	"prompt_version" text NOT NULL,
	"brief" text NOT NULL,
	"run_id" integer,
	"failure_reason" text,
	CONSTRAINT "curator_traces_run_id_unique" UNIQUE("run_id"),
	CONSTRAINT "curator_traces_end_check" CHECK (("curator_traces"."run_id" is null) = ("curator_traces"."failure_reason" is not null)),
	CONSTRAINT "curator_traces_failure_reason_check" CHECK ("curator_traces"."failure_reason" <> '')
);
--> statement-breakpoint
ALTER TABLE "curator_trace_calls" ADD CONSTRAINT "curator_trace_calls_trace_id_curator_traces_id_fk" FOREIGN KEY ("trace_id") REFERENCES "public"."curator_traces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curator_trace_results" ADD CONSTRAINT "curator_trace_results_search_fk" FOREIGN KEY ("trace_id","round","search") REFERENCES "public"."curator_trace_searches"("trace_id","round","position") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curator_trace_searches" ADD CONSTRAINT "curator_trace_searches_call_fk" FOREIGN KEY ("trace_id","round") REFERENCES "public"."curator_trace_calls"("trace_id","round") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curator_traces" ADD CONSTRAINT "curator_traces_run_id_curator_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."curator_runs"("id") ON DELETE no action ON UPDATE no action;