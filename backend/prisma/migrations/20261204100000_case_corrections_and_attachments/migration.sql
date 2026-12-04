-- Supporting documents (receipts etc.) uploaded to a case.
CREATE TABLE "case_attachments" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "stored_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "note" VARCHAR(500),
    "uploaded_by_id" UUID,
    "uploaded_by_name" VARCHAR(200),
    "uploaded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by_id" UUID,
    "deleted_by_name" VARCHAR(200),

    CONSTRAINT "case_attachments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "case_attachments_stored_name_key" ON "case_attachments"("stored_name");
CREATE INDEX "case_attachments_case_id_uploaded_at_idx" ON "case_attachments"("case_id", "uploaded_at");
ALTER TABLE "case_attachments" ADD CONSTRAINT "case_attachments_case_id_fkey"
    FOREIGN KEY ("case_id") REFERENCES "cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Admin corrections (e.g. amount) made without moving the case through the workflow.
CREATE TABLE "case_field_corrections" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "field" VARCHAR(50) NOT NULL,
    "old_value" TEXT,
    "new_value" TEXT,
    "reason" TEXT NOT NULL,
    "attachment_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "case_status" "CaseStatus" NOT NULL,
    "changed_by_id" UUID,
    "changed_by_name" VARCHAR(200),
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "case_field_corrections_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "case_field_corrections_case_id_changed_at_idx" ON "case_field_corrections"("case_id", "changed_at");
ALTER TABLE "case_field_corrections" ADD CONSTRAINT "case_field_corrections_case_id_fkey"
    FOREIGN KEY ("case_id") REFERENCES "cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
