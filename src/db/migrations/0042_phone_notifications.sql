CREATE TYPE "public"."push_when" AS ENUM('next_morning', 'right_after');--> statement-breakpoint
CREATE TABLE "picks_pushes" (
	"user_id" text NOT NULL,
	"run_id" integer NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "picks_pushes_user_id_run_id_pk" PRIMARY KEY("user_id","run_id")
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"session_id" text PRIMARY KEY NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE TABLE "taste_pushes" (
	"user_id" text NOT NULL,
	"changed_on" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "taste_pushes_user_id_changed_on_pk" PRIMARY KEY("user_id","changed_on")
);
--> statement-breakpoint
CREATE TABLE "title_pushes" (
	"user_id" text NOT NULL,
	"title_id" text NOT NULL,
	"question" "title_question" NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "title_pushes_user_id_title_id_question_pk" PRIMARY KEY("user_id","title_id","question")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "push_when" "push_when" DEFAULT 'next_morning' NOT NULL;--> statement-breakpoint
ALTER TABLE "picks_pushes" ADD CONSTRAINT "picks_pushes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "picks_pushes" ADD CONSTRAINT "picks_pushes_run_id_curator_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."curator_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taste_pushes" ADD CONSTRAINT "taste_pushes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_pushes" ADD CONSTRAINT "title_pushes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_pushes" ADD CONSTRAINT "title_pushes_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;