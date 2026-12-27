CREATE TYPE "public"."title_question" AS ENUM('who', 'how');--> statement-breakpoint
CREATE TABLE "picks_notices" (
	"user_id" text NOT NULL,
	"run_id" integer NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cleared_at" timestamp with time zone,
	CONSTRAINT "picks_notices_user_id_run_id_pk" PRIMARY KEY("user_id","run_id"),
	CONSTRAINT "picks_notices_cleared_check" CHECK ("picks_notices"."cleared_at" >= "picks_notices"."read_at")
);
--> statement-breakpoint
CREATE TABLE "taste_notices" (
	"user_id" text NOT NULL,
	"changed_on" date NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cleared_at" timestamp with time zone,
	CONSTRAINT "taste_notices_user_id_changed_on_pk" PRIMARY KEY("user_id","changed_on"),
	CONSTRAINT "taste_notices_cleared_check" CHECK ("taste_notices"."cleared_at" >= "taste_notices"."read_at")
);
--> statement-breakpoint
CREATE TABLE "title_notices" (
	"user_id" text NOT NULL,
	"title_id" text NOT NULL,
	"question" "title_question" NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cleared_at" timestamp with time zone,
	CONSTRAINT "title_notices_user_id_title_id_question_pk" PRIMARY KEY("user_id","title_id","question"),
	CONSTRAINT "title_notices_cleared_check" CHECK ("title_notices"."cleared_at" >= "title_notices"."read_at")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "notifications_from" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "picks_notices" ADD CONSTRAINT "picks_notices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "picks_notices" ADD CONSTRAINT "picks_notices_run_id_curator_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."curator_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_notices" ADD CONSTRAINT "taste_notices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_notices" ADD CONSTRAINT "title_notices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_notices" ADD CONSTRAINT "title_notices_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;