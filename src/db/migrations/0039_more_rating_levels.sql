ALTER TYPE "public"."opinion" ADD VALUE 'loved' BEFORE 'liked';--> statement-breakpoint
ALTER TYPE "public"."opinion" ADD VALUE 'fine' BEFORE 'disliked';--> statement-breakpoint
ALTER TYPE "public"."taste" ADD VALUE 'favourite' BEFORE 'love';--> statement-breakpoint
ALTER TABLE "title_opinions" ADD COLUMN "confirmed_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "company_tastes" ADD COLUMN "confirmed_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "concept_tastes" ADD COLUMN "confirmed_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "network_tastes" ADD COLUMN "confirmed_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "person_tastes" ADD COLUMN "confirmed_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "title_opinions" ADD CONSTRAINT "title_opinions_confirmed_check" CHECK ("title_opinions"."confirmed_at" >= "title_opinions"."updated_at");--> statement-breakpoint
ALTER TABLE "company_tastes" ADD CONSTRAINT "company_tastes_confirmed_check" CHECK ("company_tastes"."confirmed_at" >= "company_tastes"."answered_at");--> statement-breakpoint
ALTER TABLE "concept_tastes" ADD CONSTRAINT "concept_tastes_confirmed_check" CHECK ("concept_tastes"."confirmed_at" >= "concept_tastes"."answered_at");--> statement-breakpoint
ALTER TABLE "network_tastes" ADD CONSTRAINT "network_tastes_confirmed_check" CHECK ("network_tastes"."confirmed_at" >= "network_tastes"."answered_at");--> statement-breakpoint
ALTER TABLE "person_tastes" ADD CONSTRAINT "person_tastes_confirmed_check" CHECK ("person_tastes"."confirmed_at" >= "person_tastes"."answered_at");