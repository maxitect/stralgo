CREATE TABLE "description_searches" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "description_searches_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" text NOT NULL,
	"words_hash" text NOT NULL,
	"model_id" text,
	"embedding" vector(768),
	"requested_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "description_searches_vector_check" CHECK (("description_searches"."embedding" is null) = ("description_searches"."model_id" is null))
);
--> statement-breakpoint
ALTER TABLE "description_searches" ADD CONSTRAINT "description_searches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "description_searches" ADD CONSTRAINT "description_searches_model_id_embedding_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."embedding_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "description_searches_user_index" ON "description_searches" USING btree ("user_id","requested_at");