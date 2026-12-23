ALTER TYPE "public"."job_run_counter" ADD VALUE 'titles_embedded';--> statement-breakpoint
ALTER TYPE "public"."job_run_counter" ADD VALUE 'titles_reembedded';--> statement-breakpoint
ALTER TYPE "public"."job_run_counter" ADD VALUE 'titles_unchanged';--> statement-breakpoint
ALTER TYPE "public"."job_run_counter" ADD VALUE 'titles_failed';--> statement-breakpoint
CREATE TABLE "embedding_models" (
	"id" text PRIMARY KEY NOT NULL,
	"dimension" integer NOT NULL,
	CONSTRAINT "embedding_models_dimension_check" CHECK ("embedding_models"."dimension" > 0)
);
--> statement-breakpoint
CREATE TABLE "title_embeddings" (
	"title_id" text NOT NULL,
	"model_id" text NOT NULL,
	"embedding" vector(768) NOT NULL,
	"document_hash" text NOT NULL,
	"embedded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "title_embeddings_title_id_model_id_pk" PRIMARY KEY("title_id","model_id")
);
--> statement-breakpoint
ALTER TABLE "title_embeddings" ADD CONSTRAINT "title_embeddings_title_id_titles_imdb_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("imdb_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_embeddings" ADD CONSTRAINT "title_embeddings_model_id_embedding_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."embedding_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "title_embeddings_embedding_index" ON "title_embeddings" USING hnsw ("embedding" vector_cosine_ops);