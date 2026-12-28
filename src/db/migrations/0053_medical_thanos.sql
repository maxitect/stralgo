ALTER TABLE "opinion_dismissals" ADD COLUMN "previous_given_by" text;--> statement-breakpoint
ALTER TABLE "title_opinions" ADD COLUMN "given_by" text;--> statement-breakpoint
ALTER TABLE "company_tastes" ADD COLUMN "given_by" text;--> statement-breakpoint
ALTER TABLE "concept_tastes" ADD COLUMN "given_by" text;--> statement-breakpoint
ALTER TABLE "network_tastes" ADD COLUMN "given_by" text;--> statement-breakpoint
ALTER TABLE "person_tastes" ADD COLUMN "given_by" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "admin_may_answer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "verdicts" ADD COLUMN "given_by" text;--> statement-breakpoint
ALTER TABLE "version_verdicts" ADD COLUMN "given_by" text;--> statement-breakpoint
ALTER TABLE "opinion_dismissals" ADD CONSTRAINT "opinion_dismissals_previous_given_by_users_id_fk" FOREIGN KEY ("previous_given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_opinions" ADD CONSTRAINT "title_opinions_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_tastes" ADD CONSTRAINT "company_tastes_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_tastes" ADD CONSTRAINT "concept_tastes_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_tastes" ADD CONSTRAINT "network_tastes_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_tastes" ADD CONSTRAINT "person_tastes_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verdicts" ADD CONSTRAINT "verdicts_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "version_verdicts" ADD CONSTRAINT "version_verdicts_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;