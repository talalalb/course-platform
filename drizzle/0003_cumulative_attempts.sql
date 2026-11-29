CREATE TYPE "public"."submission_event_kind" AS ENUM('feedback', 'internal', 'passed', 'unpassed', 'closed', 'opened');--> statement-breakpoint
CREATE TYPE "public"."submission_participation" AS ENUM('default', 'open', 'closed');--> statement-breakpoint
CREATE TABLE "submission_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"is_late" boolean DEFAULT false NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "submission_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"attempt_id" uuid,
	"author_id" uuid,
	"kind" "submission_event_kind" NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "submission_files" ADD COLUMN "attempt_id" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "is_passed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "passed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "passed_by" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "participation" "submission_participation" DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "grade" double precision;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "graded_by" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "graded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "submission_attempts" ADD CONSTRAINT "submission_attempts_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_events" ADD CONSTRAINT "submission_events_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_events" ADD CONSTRAINT "submission_events_attempt_id_submission_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."submission_attempts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_events" ADD CONSTRAINT "submission_events_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "submission_attempts_submission_number_unique" ON "submission_attempts" USING btree ("submission_id","number");--> statement-breakpoint
CREATE INDEX "submission_events_submission_idx" ON "submission_events" USING btree ("submission_id","created_at");--> statement-breakpoint
ALTER TABLE "submission_files" ADD CONSTRAINT "submission_files_attempt_id_submission_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."submission_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_passed_by_users_id_fk" FOREIGN KEY ("passed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_graded_by_users_id_fk" FOREIGN KEY ("graded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submission_files_attempt_idx" ON "submission_files" USING btree ("attempt_id");--> statement-breakpoint
-- Data move: every existing submission becomes attempt 1 with its files; its review becomes the thread grade and timeline notes.
INSERT INTO "submission_attempts" ("submission_id", "number", "note", "is_late", "submitted_at")
SELECT "id", 1, "note", "is_late", "submitted_at" FROM "submissions";--> statement-breakpoint
UPDATE "submission_files" f SET "attempt_id" = a."id"
FROM "submission_attempts" a
WHERE a."submission_id" = f."submission_id" AND f."attempt_id" IS NULL;--> statement-breakpoint
UPDATE "submissions" s SET "grade" = r."grade", "graded_by" = r."reviewed_by", "graded_at" = r."reviewed_at"
FROM "reviews" r
WHERE r."submission_id" = s."id";--> statement-breakpoint
INSERT INTO "submission_events" ("submission_id", "attempt_id", "author_id", "kind", "body", "created_at")
SELECT r."submission_id", a."id", r."reviewed_by", 'feedback', r."feedback", r."reviewed_at"
FROM "reviews" r JOIN "submission_attempts" a ON a."submission_id" = r."submission_id" AND a."number" = 1
WHERE r."feedback" <> '';--> statement-breakpoint
INSERT INTO "submission_events" ("submission_id", "attempt_id", "author_id", "kind", "body", "created_at")
SELECT r."submission_id", a."id", r."reviewed_by", 'internal', r."internal_note", r."reviewed_at"
FROM "reviews" r JOIN "submission_attempts" a ON a."submission_id" = r."submission_id" AND a."number" = 1
WHERE r."internal_note" <> '';
