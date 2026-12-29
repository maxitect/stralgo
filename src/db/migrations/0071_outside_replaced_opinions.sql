CREATE TABLE "outside_replaced_opinions" (
	"item_id" integer PRIMARY KEY NOT NULL,
	"opinion" "opinion" NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	"confirmed_at" timestamp (3) with time zone,
	"given_by" text,
	"from_item_id" integer,
	CONSTRAINT "outside_replaced_opinions_from_check" CHECK ("outside_replaced_opinions"."from_item_id" is null or ("outside_replaced_opinions"."given_by" is null and "outside_replaced_opinions"."from_item_id" <> "outside_replaced_opinions"."item_id")),
	CONSTRAINT "outside_replaced_opinions_confirmed_check" CHECK ("outside_replaced_opinions"."confirmed_at" >= "outside_replaced_opinions"."updated_at")
);
--> statement-breakpoint
ALTER TABLE "outside_ratings" ADD COLUMN "revalued" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "outside_replaced_opinions" ADD CONSTRAINT "outside_replaced_opinions_item_id_outside_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."outside_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outside_replaced_opinions" ADD CONSTRAINT "outside_replaced_opinions_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outside_replaced_opinions" ADD CONSTRAINT "outside_replaced_opinions_from_item_id_outside_items_id_fk" FOREIGN KEY ("from_item_id") REFERENCES "public"."outside_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outside_replaced_opinions_from_item_id_index" ON "outside_replaced_opinions" USING btree ("from_item_id");