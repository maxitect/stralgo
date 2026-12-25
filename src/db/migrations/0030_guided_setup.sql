CREATE TABLE "setup_put_away" (
	"user_id" text PRIMARY KEY NOT NULL,
	"put_away_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_requests" ADD COLUMN "not_before" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "setup_put_away" ADD CONSTRAINT "setup_put_away_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;