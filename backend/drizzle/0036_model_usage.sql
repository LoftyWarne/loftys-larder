CREATE TYPE "public"."model_usage_kind" AS ENUM('call', 'event');--> statement-breakpoint
CREATE TABLE "model_usage" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "model_usage_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"household_id" uuid NOT NULL,
	"kind" "model_usage_kind" NOT NULL,
	"feature" text NOT NULL,
	"outcome" text NOT NULL,
	"adapter" text,
	"model" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"estimated_usd" numeric(10, 6),
	"latency_ms" integer,
	"request_id" text NOT NULL,
	"details" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_usage_tokens_together" CHECK (("model_usage"."input_tokens" IS NULL) = ("model_usage"."output_tokens" IS NULL)),
	CONSTRAINT "model_usage_tokens_nonnegative" CHECK ("model_usage"."input_tokens" >= 0 AND "model_usage"."output_tokens" >= 0),
	CONSTRAINT "model_usage_cost_needs_tokens" CHECK ("model_usage"."estimated_usd" IS NULL OR "model_usage"."input_tokens" IS NOT NULL),
	CONSTRAINT "model_usage_call_fields" CHECK ("model_usage"."kind" <> 'call' OR ("model_usage"."adapter" IS NOT NULL AND "model_usage"."model" IS NOT NULL AND "model_usage"."latency_ms" IS NOT NULL)),
	CONSTRAINT "model_usage_event_fields" CHECK ("model_usage"."kind" <> 'event' OR ("model_usage"."input_tokens" IS NULL AND "model_usage"."estimated_usd" IS NULL AND "model_usage"."latency_ms" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "model_usage" ADD CONSTRAINT "model_usage_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE restrict ON UPDATE no action;