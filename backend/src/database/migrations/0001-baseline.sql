-- TX EVENTS baseline schema (frozen).
-- Generated from the Sequelize models at the time of the first release.
-- NEVER edit this file: every later schema change must be a NEW migration.

CREATE TABLE IF NOT EXISTS "session_types" ("id" UUID , "event_id" UUID NOT NULL, "key" VARCHAR(40) NOT NULL, "name" JSONB NOT NULL DEFAULT '{}', "default_booking_rule" VARCHAR(40) NOT NULL DEFAULT 'first_come', "color" VARCHAR(20), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "session_types_event_id_key" ON "session_types" ("event_id", "key");

CREATE TABLE IF NOT EXISTS "organizations" ("id" UUID , "name" VARCHAR(160) NOT NULL, "name_ar" VARCHAR(160), "slug" VARCHAR(80) NOT NULL UNIQUE, "status" VARCHAR(40) NOT NULL DEFAULT 'active', "defaults" JSONB NOT NULL DEFAULT '{}', "created_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "events" ("id" UUID , "organization_id" UUID NOT NULL REFERENCES "organizations" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "slug" VARCHAR(120) NOT NULL UNIQUE, "name" JSONB NOT NULL DEFAULT '{}', "short_description" JSONB NOT NULL DEFAULT '{}', "description" JSONB NOT NULL DEFAULT '{}', "goals" JSONB NOT NULL DEFAULT '{"en":[],"ar":[]}', "type" VARCHAR(40) NOT NULL DEFAULT 'conference', "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "starts_at" TIMESTAMP WITH TIME ZONE NOT NULL, "ends_at" TIMESTAMP WITH TIME ZONE NOT NULL, "timezone" VARCHAR(60) NOT NULL DEFAULT 'Africa/Cairo', "default_language" VARCHAR(40) NOT NULL DEFAULT 'en', "fallback_language" VARCHAR(40) NOT NULL DEFAULT 'ar', "currency" VARCHAR(3) NOT NULL DEFAULT 'EGP', "city" VARCHAR(100), "country" VARCHAR(2), "venue_summary" VARCHAR(200), "registration_capacity" INTEGER, "cover_image_url" VARCHAR(500), "logo_url" VARCHAR(500), "app_icon_url" VARCHAR(500), "brand" JSONB NOT NULL DEFAULT '{}', "legal_notices" JSONB NOT NULL DEFAULT '{}', "version" INTEGER NOT NULL DEFAULT 1, "published_version" INTEGER, "published_at" TIMESTAMP WITH TIME ZONE, "published_by" UUID, "hidden_by_platform" BOOLEAN NOT NULL DEFAULT false, "re_entry_policy" VARCHAR(20) NOT NULL DEFAULT 'single', "settings" JSONB NOT NULL DEFAULT '{}', "created_by" UUID, "updated_by" UUID, "deleted_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "events_organization_id" ON "events" ("organization_id");

CREATE INDEX "events_status" ON "events" ("status");

CREATE INDEX "events_starts_at" ON "events" ("starts_at");

CREATE INDEX "events_city" ON "events" ("city");

CREATE TABLE IF NOT EXISTS "tracks" ("id" UUID , "event_id" UUID NOT NULL REFERENCES "events" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "name" JSONB NOT NULL DEFAULT '{}', "color" VARCHAR(20), "sort_order" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "tracks_event_id" ON "tracks" ("event_id");

CREATE TABLE IF NOT EXISTS "venues" ("id" UUID , "event_id" UUID NOT NULL REFERENCES "events" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "name" JSONB NOT NULL DEFAULT '{}', "city" VARCHAR(100), "address" JSONB NOT NULL DEFAULT '{}', "latitude" VARCHAR(32), "longitude" VARCHAR(32), "floors" INTEGER NOT NULL DEFAULT 1, "map_url" VARCHAR(500), "accessibility_notes" JSONB NOT NULL DEFAULT '{}', "sort_order" INTEGER NOT NULL DEFAULT 0, "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "version" INTEGER NOT NULL DEFAULT 1, "created_by" UUID, "updated_by" UUID, "published_by" UUID, "published_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "venues_event_id" ON "venues" ("event_id");

CREATE TABLE IF NOT EXISTS "venue_zones" ("id" UUID , "event_id" UUID NOT NULL, "venue_id" UUID NOT NULL REFERENCES "venues" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "code" VARCHAR(20) NOT NULL, "name" JSONB NOT NULL DEFAULT '{}', "floor" VARCHAR(40), "sort_order" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "venue_zones_event_id" ON "venue_zones" ("event_id");

CREATE UNIQUE INDEX "venue_zones_venue_id_code" ON "venue_zones" ("venue_id", "code");

CREATE TABLE IF NOT EXISTS "rooms" ("id" UUID , "event_id" UUID NOT NULL, "venue_id" UUID NOT NULL REFERENCES "venues" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "zone_id" UUID REFERENCES "venue_zones" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "name" JSONB NOT NULL DEFAULT '{}', "capacity" INTEGER, "floor_label" VARCHAR(40), "sort_order" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "rooms_event_id" ON "rooms" ("event_id");

CREATE INDEX "rooms_zone_id" ON "rooms" ("zone_id");

CREATE TABLE IF NOT EXISTS "sessions" ("id" UUID , "event_id" UUID NOT NULL REFERENCES "events" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "track_id" UUID REFERENCES "tracks" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "room_id" UUID REFERENCES "rooms" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "session_type_id" UUID REFERENCES "session_types" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "title" JSONB NOT NULL DEFAULT '{}', "description" JSONB NOT NULL DEFAULT '{}', "starts_at" TIMESTAMP WITH TIME ZONE NOT NULL, "ends_at" TIMESTAMP WITH TIME ZONE NOT NULL, "capacity" INTEGER, "booked_count" INTEGER NOT NULL DEFAULT 0, "booking_rule" VARCHAR(40) NOT NULL DEFAULT 'first_come', "access_group" VARCHAR(60), "access_note" JSONB NOT NULL DEFAULT '{}', "language" VARCHAR(10), "tags" JSONB NOT NULL DEFAULT '[]', "cancelled_at" TIMESTAMP WITH TIME ZONE, "cancel_reason" VARCHAR(300), "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "version" INTEGER NOT NULL DEFAULT 1, "created_by" UUID, "updated_by" UUID, "published_by" UUID, "published_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "sessions_event_id_starts_at" ON "sessions" ("event_id", "starts_at");

CREATE INDEX "sessions_room_id_starts_at" ON "sessions" ("room_id", "starts_at");

CREATE INDEX "sessions_track_id" ON "sessions" ("track_id");

CREATE INDEX "sessions_event_id_status" ON "sessions" ("event_id", "status");

CREATE TABLE IF NOT EXISTS "speakers" ("id" UUID , "event_id" UUID NOT NULL, "user_id" UUID, "full_name" JSONB NOT NULL DEFAULT '{}', "title" JSONB NOT NULL DEFAULT '{}', "company" VARCHAR(160), "role" VARCHAR(40) NOT NULL DEFAULT 'speaker', "bio" JSONB NOT NULL DEFAULT '{}', "photo_url" VARCHAR(500), "email" VARCHAR(255), "linkedin_url" VARCHAR(500), "website_url" VARCHAR(500), "import_batch_id" VARCHAR(64), "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "version" INTEGER NOT NULL DEFAULT 1, "created_by" UUID, "updated_by" UUID, "published_by" UUID, "published_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "speakers_event_id_status" ON "speakers" ("event_id", "status");

CREATE INDEX "speakers_event_id_email" ON "speakers" ("event_id", "email");

CREATE TABLE IF NOT EXISTS "session_speakers" ("id" UUID , "session_id" UUID NOT NULL REFERENCES "sessions" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "speaker_id" UUID NOT NULL REFERENCES "speakers" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "role" VARCHAR(40) NOT NULL DEFAULT 'speaker', "sort_order" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "session_speakers_session_id_speaker_id" ON "session_speakers" ("session_id", "speaker_id");

CREATE INDEX "session_speakers_speaker_id" ON "session_speakers" ("speaker_id");

CREATE TABLE IF NOT EXISTS "saved_sessions" ("id" UUID , "user_id" UUID NOT NULL, "event_id" UUID NOT NULL, "session_id" UUID NOT NULL REFERENCES "sessions" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "saved_sessions_user_id_session_id" ON "saved_sessions" ("user_id", "session_id");

CREATE INDEX "saved_sessions_event_id_user_id" ON "saved_sessions" ("event_id", "user_id");

CREATE TABLE IF NOT EXISTS "session_bookings" ("id" UUID , "event_id" UUID NOT NULL, "session_id" UUID NOT NULL REFERENCES "sessions" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "user_id" UUID NOT NULL, "status" VARCHAR(40) NOT NULL DEFAULT 'confirmed', "waitlist_position" INTEGER, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "session_bookings_session_id_user_id" ON "session_bookings" ("session_id", "user_id");

CREATE INDEX "session_bookings_event_id_user_id" ON "session_bookings" ("event_id", "user_id");

CREATE TABLE IF NOT EXISTS "ai_configs" ("id" UUID , "event_id" UUID NOT NULL UNIQUE, "copilot_enabled" BOOLEAN NOT NULL DEFAULT true, "answer_only" BOOLEAN NOT NULL DEFAULT true, "personal_context_enabled" BOOLEAN NOT NULL DEFAULT true, "monthly_cap_minor" INTEGER NOT NULL DEFAULT 0, "used_minor" INTEGER NOT NULL DEFAULT 0, "budget_resets_at" TIMESTAMP WITH TIME ZONE, "requested_cap_minor" INTEGER, "requested_by" UUID, "requested_at" TIMESTAMP WITH TIME ZONE, "timeout_ms" INTEGER NOT NULL DEFAULT 30000, "rate_limit_per_hour" INTEGER NOT NULL DEFAULT 30, "help_page_url" VARCHAR(300), "fallbacks" JSONB NOT NULL DEFAULT '{"noAnswer":"help_page","timeout":"search_link","budget":"app_search","policyConflict":"backend_rule"}', "model_version" VARCHAR(60), "updated_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "knowledge_sources" ("id" UUID , "event_id" UUID NOT NULL, "type" VARCHAR(40) NOT NULL, "included" BOOLEAN NOT NULL DEFAULT true, "freshness_rule" VARCHAR(20) NOT NULL DEFAULT 'live', "usage" VARCHAR(30) NOT NULL DEFAULT 'search_citations', "locked" BOOLEAN NOT NULL DEFAULT false, "item_count" INTEGER NOT NULL DEFAULT 0, "last_verified_at" TIMESTAMP WITH TIME ZONE, "last_indexed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "knowledge_sources_event_id_type" ON "knowledge_sources" ("event_id", "type");

CREATE TABLE IF NOT EXISTS "knowledge_chunks" ("id" UUID , "event_id" UUID NOT NULL, "source_type" VARCHAR(40) NOT NULL, "source_id" VARCHAR(64) NOT NULL, "version" INTEGER NOT NULL DEFAULT 1, "language" VARCHAR(8) NOT NULL DEFAULT 'en', "title" VARCHAR(300), "content" TEXT NOT NULL, "deep_link" VARCHAR(300), "trusted" BOOLEAN NOT NULL DEFAULT true, "last_verified_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "knowledge_chunks_event_id_source_type" ON "knowledge_chunks" ("event_id", "source_type");

CREATE INDEX "knowledge_chunks_event_id_source_id" ON "knowledge_chunks" ("event_id", "source_id");

CREATE TABLE IF NOT EXISTS "copilot_queries" ("id" UUID , "query_id" VARCHAR(24) NOT NULL UNIQUE, "event_id" UUID NOT NULL, "user_id" UUID, "language" VARCHAR(8), "confidence" VARCHAR(40) NOT NULL DEFAULT 'unsupported', "source_refs" JSONB NOT NULL DEFAULT '[]', "tools" JSONB NOT NULL DEFAULT '[]', "model_version" VARCHAR(60), "latency_ms" INTEGER, "cost_minor" INTEGER NOT NULL DEFAULT 0, "fallback_reason" VARCHAR(40), "handoff" BOOLEAN NOT NULL DEFAULT false, "rating" INTEGER, "flagged" BOOLEAN NOT NULL DEFAULT false, "question_hash" VARCHAR(64), "question_text" TEXT, "answer_text" TEXT, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "copilot_queries_event_id_created_at" ON "copilot_queries" ("event_id", "created_at");

CREATE INDEX "copilot_queries_user_id_created_at" ON "copilot_queries" ("user_id", "created_at");

CREATE TABLE IF NOT EXISTS "copilot_feedback" ("id" UUID , "event_id" UUID NOT NULL, "query_id" VARCHAR(24) NOT NULL, "user_id" UUID NOT NULL, "rating" INTEGER, "report_type" VARCHAR(20), "note" VARCHAR(500), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "copilot_feedback_query_id" ON "copilot_feedback" ("query_id");

CREATE TABLE IF NOT EXISTS "ai_jobs" ("id" UUID , "event_id" UUID NOT NULL, "type" VARCHAR(40) NOT NULL, "status" VARCHAR(40) NOT NULL DEFAULT 'queued', "input" JSONB NOT NULL DEFAULT '{}', "output" JSONB, "attempts" INTEGER NOT NULL DEFAULT 0, "max_attempts" INTEGER NOT NULL DEFAULT 3, "timeout_ms" INTEGER NOT NULL DEFAULT 30000, "cost_minor" INTEGER NOT NULL DEFAULT 0, "idempotency_key" VARCHAR(160), "error" TEXT, "requested_by" UUID, "started_at" TIMESTAMP WITH TIME ZONE, "finished_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "ai_jobs_event_id_status" ON "ai_jobs" ("event_id", "status");

CREATE UNIQUE INDEX "ai_jobs_idem_unique" ON "ai_jobs" ("event_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "pending_actions" ("id" UUID , "event_id" UUID NOT NULL, "user_id" UUID NOT NULL, "type" VARCHAR(40) NOT NULL, "payload" JSONB NOT NULL DEFAULT '{}', "token_hash" VARCHAR(64) NOT NULL UNIQUE, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "consumed_at" TIMESTAMP WITH TIME ZONE, "query_id" VARCHAR(24), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "pending_actions_user_id" ON "pending_actions" ("user_id");

CREATE TABLE IF NOT EXISTS "users" ("id" UUID , "email" VARCHAR(255) NOT NULL UNIQUE, "password_hash" VARCHAR(100), "full_name" VARCHAR(160) NOT NULL, "phone" VARCHAR(40), "headline" VARCHAR(160), "avatar_url" VARCHAR(500), "preferred_language" VARCHAR(40) NOT NULL DEFAULT 'en', "status" VARCHAR(40) NOT NULL DEFAULT 'active', "is_platform_admin" BOOLEAN NOT NULL DEFAULT false, "organization_id" UUID REFERENCES "organizations" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "must_change_password" BOOLEAN NOT NULL DEFAULT false, "email_verified_at" TIMESTAMP WITH TIME ZONE, "last_login_at" TIMESTAMP WITH TIME ZONE, "failed_login_count" INTEGER NOT NULL DEFAULT 0, "locked_until" TIMESTAMP WITH TIME ZONE, "disabled_at" TIMESTAMP WITH TIME ZONE, "disabled_by" UUID, "created_by" UUID, "deletion_requested_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "users_organization_id" ON "users" ("organization_id");

CREATE INDEX "users_status" ON "users" ("status");

CREATE TABLE IF NOT EXISTS "scan_devices" ("id" UUID , "event_id" UUID NOT NULL, "label" VARCHAR(40) NOT NULL, "staff_user_id" UUID REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "zone_id" UUID REFERENCES "venue_zones" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "session_id" UUID REFERENCES "sessions" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "status" VARCHAR(40) NOT NULL DEFAULT 'unassigned', "platform" VARCHAR(20), "app_version" VARCHAR(30), "last_seen_at" TIMESTAMP WITH TIME ZONE, "bundle_version" INTEGER, "bundle_issued_at" TIMESTAMP WITH TIME ZONE, "bundle_expires_at" TIMESTAMP WITH TIME ZONE, "queued_count" INTEGER NOT NULL DEFAULT 0, "revoked_at" TIMESTAMP WITH TIME ZONE, "created_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "scan_devices_event_id_label" ON "scan_devices" ("event_id", "label");

CREATE INDEX "scan_devices_staff_user_id" ON "scan_devices" ("staff_user_id");

CREATE TABLE IF NOT EXISTS "orders" ("id" UUID , "event_id" UUID NOT NULL REFERENCES "events" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "order_number" INTEGER NOT NULL DEFAULT 0, "buyer_user_id" UUID NOT NULL REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "buyer_name" VARCHAR(160), "buyer_email" VARCHAR(255), "company_name" VARCHAR(160), "status" VARCHAR(40) NOT NULL DEFAULT 'pending', "currency" VARCHAR(3) NOT NULL DEFAULT 'EGP', "subtotal_minor" INTEGER NOT NULL DEFAULT 0, "fees_minor" INTEGER NOT NULL DEFAULT 0, "tax_minor" INTEGER NOT NULL DEFAULT 0, "total_minor" INTEGER NOT NULL DEFAULT 0, "refunded_minor" INTEGER NOT NULL DEFAULT 0, "provider" VARCHAR(40), "provider_ref" VARCHAR(160), "idempotency_key" VARCHAR(160), "invoice_number" VARCHAR(40), "billing" JSONB NOT NULL DEFAULT '{}', "paid_at" TIMESTAMP WITH TIME ZONE, "expires_at" TIMESTAMP WITH TIME ZONE, "metadata" JSONB NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "orders_event_id_order_number" ON "orders" ("event_id", "order_number");

CREATE INDEX "orders_event_id_status" ON "orders" ("event_id", "status");

CREATE INDEX "orders_buyer_user_id" ON "orders" ("buyer_user_id");

CREATE UNIQUE INDEX "orders_buyer_idem_unique" ON "orders" ("buyer_user_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "pass_types" ("id" UUID , "event_id" UUID NOT NULL REFERENCES "events" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "key" VARCHAR(40) NOT NULL, "name" JSONB NOT NULL DEFAULT '{}', "description" JSONB NOT NULL DEFAULT '{}', "price_minor" INTEGER NOT NULL DEFAULT 0, "currency" VARCHAR(3) NOT NULL DEFAULT 'EGP', "quota" INTEGER, "sold_count" INTEGER NOT NULL DEFAULT 0, "reserved_count" INTEGER NOT NULL DEFAULT 0, "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "application_required" BOOLEAN NOT NULL DEFAULT false, "allocated" BOOLEAN NOT NULL DEFAULT false, "days" JSONB NOT NULL DEFAULT '[1]', "benefits" JSONB NOT NULL DEFAULT '[]', "upgrade_message" JSONB NOT NULL DEFAULT '{}', "meeting_eligible" BOOLEAN NOT NULL DEFAULT false, "allow_reentry" BOOLEAN NOT NULL DEFAULT false, "popular" BOOLEAN NOT NULL DEFAULT false, "max_per_order" INTEGER NOT NULL DEFAULT 10, "sale_starts_at" TIMESTAMP WITH TIME ZONE, "sale_ends_at" TIMESTAMP WITH TIME ZONE, "sort_order" INTEGER NOT NULL DEFAULT 0, "version" INTEGER NOT NULL DEFAULT 1, "created_by" UUID, "updated_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "pass_types_event_id_key" ON "pass_types" ("event_id", "key");

CREATE TABLE IF NOT EXISTS "order_items" ("id" UUID , "order_id" UUID NOT NULL REFERENCES "orders" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "event_id" UUID NOT NULL, "pass_type_id" UUID NOT NULL REFERENCES "pass_types" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "quantity" INTEGER NOT NULL DEFAULT 1, "unit_price_minor" INTEGER NOT NULL DEFAULT 0, "total_minor" INTEGER NOT NULL DEFAULT 0, "holders" JSONB NOT NULL DEFAULT '[]', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "order_items_order_id" ON "order_items" ("order_id");

CREATE TABLE IF NOT EXISTS "tickets" ("id" UUID , "event_id" UUID NOT NULL REFERENCES "events" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "order_id" UUID NOT NULL REFERENCES "orders" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "order_item_id" UUID REFERENCES "order_items" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "pass_type_id" UUID NOT NULL REFERENCES "pass_types" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "holder_user_id" UUID REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "holder_name" VARCHAR(160), "holder_email" VARCHAR(255), "public_code" VARCHAR(24) NOT NULL UNIQUE, "qr_token" VARCHAR(64) NOT NULL UNIQUE, "status" VARCHAR(40) NOT NULL DEFAULT 'pending', "issued_at" TIMESTAMP WITH TIME ZONE, "checked_in_at" TIMESTAMP WITH TIME ZONE, "revoked_at" TIMESTAMP WITH TIME ZONE, "replaced_by_ticket_id" UUID, "replaces_ticket_id" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "tickets_event_id_status" ON "tickets" ("event_id", "status");

CREATE INDEX "tickets_order_id" ON "tickets" ("order_id");

CREATE INDEX "tickets_holder_user_id" ON "tickets" ("holder_user_id");

CREATE INDEX "tickets_event_id_holder_email" ON "tickets" ("event_id", "holder_email");

CREATE TABLE IF NOT EXISTS "check_ins" ("id" UUID , "event_id" UUID NOT NULL, "ticket_id" UUID REFERENCES "tickets" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "qr_fingerprint" VARCHAR(24), "device_id" UUID REFERENCES "scan_devices" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "actor_id" UUID REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "zone_id" UUID, "session_id" UUID, "decision" VARCHAR(40) NOT NULL, "reason_code" VARCHAR(60), "source" VARCHAR(40) NOT NULL DEFAULT 'online', "scanned_at" TIMESTAMP WITH TIME ZONE NOT NULL, "received_at" TIMESTAMP WITH TIME ZONE NOT NULL, "idempotency_key" VARCHAR(160) UNIQUE, "official" BOOLEAN NOT NULL DEFAULT false, "offline_state" VARCHAR(30), "overridden_by" UUID, "override_reason" TEXT, "override_of_id" UUID, "batch_id" UUID, "metadata" JSONB NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "check_ins_event_id_scanned_at" ON "check_ins" ("event_id", "scanned_at");

CREATE INDEX "check_ins_ticket_id" ON "check_ins" ("ticket_id");

CREATE INDEX "check_ins_event_id_decision" ON "check_ins" ("event_id", "decision");

CREATE INDEX "check_ins_device_id" ON "check_ins" ("device_id");

CREATE INDEX "check_ins_batch_id" ON "check_ins" ("batch_id");

CREATE TABLE IF NOT EXISTS "scan_conflicts" ("id" UUID , "event_id" UUID NOT NULL, "ticket_id" UUID NOT NULL REFERENCES "tickets" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "type" VARCHAR(40) NOT NULL, "check_in_ids" JSONB NOT NULL DEFAULT '[]', "device_ids" JSONB NOT NULL DEFAULT '[]', "original_times" JSONB NOT NULL DEFAULT '[]', "status" VARCHAR(40) NOT NULL DEFAULT 'open', "resolution" VARCHAR(60), "note" TEXT, "resolved_by" UUID, "resolved_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "scan_conflicts_event_id_status" ON "scan_conflicts" ("event_id", "status");

CREATE INDEX "scan_conflicts_ticket_id" ON "scan_conflicts" ("ticket_id");

CREATE TABLE IF NOT EXISTS "device_sync_batches" ("id" UUID , "event_id" UUID NOT NULL, "device_id" UUID NOT NULL REFERENCES "scan_devices" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "batch_number" INTEGER NOT NULL DEFAULT 0, "idempotency_key" VARCHAR(160) NOT NULL UNIQUE, "scan_count" INTEGER NOT NULL DEFAULT 0, "result" JSONB NOT NULL DEFAULT '{}', "received_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "device_sync_batches_event_id_received_at" ON "device_sync_batches" ("event_id", "received_at");

CREATE TABLE IF NOT EXISTS "entitlement_rules" ("id" UUID , "event_id" UUID NOT NULL, "pass_type_id" UUID NOT NULL REFERENCES "pass_types" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "subject_type" VARCHAR(40) NOT NULL, "subject_id" UUID, "subject_key" VARCHAR(60), "access" VARCHAR(40) NOT NULL DEFAULT 'prohibited', "quota" INTEGER, "note" JSONB NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "entitlement_rules_event_id_pass_type_id" ON "entitlement_rules" ("event_id", "pass_type_id");

CREATE INDEX "entitlement_rules_event_id_subject_type_subject_key" ON "entitlement_rules" ("event_id", "subject_type", "subject_key");

CREATE TABLE IF NOT EXISTS "registration_forms" ("id" UUID , "event_id" UUID NOT NULL, "name" VARCHAR(160) NOT NULL, "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "pass_type_ids" JSONB NOT NULL DEFAULT '[]', "version" INTEGER NOT NULL DEFAULT 1, "published_at" TIMESTAMP WITH TIME ZONE, "created_by" UUID, "updated_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "registration_forms_event_id" ON "registration_forms" ("event_id");

CREATE TABLE IF NOT EXISTS "registration_form_fields" ("id" UUID , "form_id" UUID NOT NULL REFERENCES "registration_forms" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "section" VARCHAR(60) NOT NULL DEFAULT 'about_you', "key" VARCHAR(60) NOT NULL, "type" VARCHAR(40) NOT NULL DEFAULT 'short_text', "label" JSONB NOT NULL DEFAULT '{}', "help_text" JSONB NOT NULL DEFAULT '{}', "required" BOOLEAN NOT NULL DEFAULT false, "rules" JSONB NOT NULL DEFAULT '{}', "options" JSONB NOT NULL DEFAULT '[]', "data_purpose" VARCHAR(60), "sort_order" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "registration_form_fields_form_id_key" ON "registration_form_fields" ("form_id", "key");

CREATE TABLE IF NOT EXISTS "registration_form_consents" ("id" UUID , "form_id" UUID NOT NULL REFERENCES "registration_forms" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "purpose" VARCHAR(40) NOT NULL, "text" JSONB NOT NULL DEFAULT '{}', "purpose_text" JSONB NOT NULL DEFAULT '{}', "required" BOOLEAN NOT NULL DEFAULT false, "sort_order" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "registration_form_consents_form_id_purpose" ON "registration_form_consents" ("form_id", "purpose");

CREATE TABLE IF NOT EXISTS "registrations" ("id" UUID , "event_id" UUID NOT NULL REFERENCES "events" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "user_id" UUID NOT NULL REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "form_id" UUID, "form_version" INTEGER, "pass_type_id" UUID REFERENCES "pass_types" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "status" VARCHAR(40) NOT NULL DEFAULT 'started', "answers" JSONB NOT NULL DEFAULT '{}', "consents_given" JSONB NOT NULL DEFAULT '{}', "idempotency_key" VARCHAR(160), "started_at" TIMESTAMP WITH TIME ZONE NOT NULL, "completed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "registrations_event_id_user_id" ON "registrations" ("event_id", "user_id");

CREATE INDEX "registrations_event_id_status" ON "registrations" ("event_id", "status");

CREATE TABLE IF NOT EXISTS "payment_attempts" ("id" UUID , "order_id" UUID NOT NULL REFERENCES "orders" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "event_id" UUID NOT NULL, "provider" VARCHAR(40) NOT NULL, "provider_txn_id" VARCHAR(160), "amount_minor" INTEGER NOT NULL DEFAULT 0, "currency" VARCHAR(3), "status" VARCHAR(40) NOT NULL DEFAULT 'initiated', "signature_valid" BOOLEAN NOT NULL DEFAULT false, "verified" BOOLEAN NOT NULL DEFAULT false, "failure_reason" VARCHAR(200), "correlation_id" VARCHAR(64), "raw" JSONB, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "payment_attempts_order_id" ON "payment_attempts" ("order_id");

CREATE INDEX "payment_attempts_provider_provider_txn_id" ON "payment_attempts" ("provider", "provider_txn_id");

CREATE TABLE IF NOT EXISTS "webhook_receipts" ("id" UUID , "provider" VARCHAR(40) NOT NULL, "provider_event_id" VARCHAR(160) NOT NULL, "payload_hash" VARCHAR(64) NOT NULL, "signature_valid" BOOLEAN NOT NULL DEFAULT false, "timestamp_valid" BOOLEAN NOT NULL DEFAULT false, "outcome" VARCHAR(60), "order_id" UUID, "correlation_id" VARCHAR(64), "processed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "webhook_receipts_provider_provider_event_id" ON "webhook_receipts" ("provider", "provider_event_id");

CREATE TABLE IF NOT EXISTS "ticket_status_history" ("id" UUID , "ticket_id" UUID NOT NULL REFERENCES "tickets" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "event_id" UUID NOT NULL, "from_status" VARCHAR(30), "to_status" VARCHAR(30) NOT NULL, "reason_code" VARCHAR(40) NOT NULL DEFAULT 'other', "note" TEXT, "actor_id" UUID, "actor_label" VARCHAR(160), "device_id" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "ticket_status_history_ticket_id_created_at" ON "ticket_status_history" ("ticket_id", "created_at");

CREATE TABLE IF NOT EXISTS "refunds" ("id" UUID , "event_id" UUID NOT NULL, "order_id" UUID NOT NULL REFERENCES "orders" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "refund_number" INTEGER NOT NULL DEFAULT 0, "amount_minor" INTEGER NOT NULL DEFAULT 0, "currency" VARCHAR(3) NOT NULL DEFAULT 'EGP', "reason" TEXT, "status" VARCHAR(40) NOT NULL DEFAULT 'awaiting_approval', "current_step" VARCHAR(40) NOT NULL DEFAULT 'owner_approval', "ticket_ids" JSONB NOT NULL DEFAULT '[]', "requested_by" UUID, "approved_by" UUID, "approved_at" TIMESTAMP WITH TIME ZONE, "rejected_by" UUID, "rejected_at" TIMESTAMP WITH TIME ZONE, "rejection_note" TEXT, "gateway_ref" VARCHAR(160), "refunded_at" TIMESTAMP WITH TIME ZONE, "steps" JSONB NOT NULL DEFAULT '[]', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "refunds_event_id_refund_number" ON "refunds" ("event_id", "refund_number");

CREATE INDEX "refunds_event_id_status" ON "refunds" ("event_id", "status");

CREATE INDEX "refunds_order_id" ON "refunds" ("order_id");

CREATE TABLE IF NOT EXISTS "booths" ("id" UUID , "event_id" UUID NOT NULL, "code" VARCHAR(20) NOT NULL, "zone_id" UUID, "location_note" JSONB NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "booths_event_id_code" ON "booths" ("event_id", "code");

CREATE TABLE IF NOT EXISTS "partners" ("id" UUID , "event_id" UUID NOT NULL, "kind" VARCHAR(40) NOT NULL DEFAULT 'exhibitor', "name" JSONB NOT NULL DEFAULT '{}', "category" VARCHAR(80), "tier" VARCHAR(40), "booth_id" UUID REFERENCES "booths" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "website_url" VARCHAR(500), "description" JSONB NOT NULL DEFAULT '{}', "logo_url" VARCHAR(500), "import_batch_id" VARCHAR(64), "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "version" INTEGER NOT NULL DEFAULT 1, "created_by" UUID, "updated_by" UUID, "published_by" UUID, "published_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "partners_event_id_status" ON "partners" ("event_id", "status");

CREATE INDEX "partners_event_id_kind" ON "partners" ("event_id", "kind");

CREATE TABLE IF NOT EXISTS "partner_contacts" ("id" UUID , "event_id" UUID NOT NULL, "partner_id" UUID NOT NULL REFERENCES "partners" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "user_id" UUID, "name" VARCHAR(160) NOT NULL, "email" VARCHAR(255) NOT NULL, "access" VARCHAR(40) NOT NULL DEFAULT 'representative', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "partner_contacts_partner_id" ON "partner_contacts" ("partner_id");

CREATE INDEX "partner_contacts_event_id_user_id" ON "partner_contacts" ("event_id", "user_id");

CREATE TABLE IF NOT EXISTS "event_versions" ("id" UUID , "event_id" UUID NOT NULL REFERENCES "events" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "version" INTEGER NOT NULL DEFAULT 1, "state" VARCHAR(40) NOT NULL DEFAULT 'draft', "snapshot" JSONB NOT NULL DEFAULT '{}', "note" VARCHAR(300), "edited_by" UUID, "published_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "event_versions_event_id_version" ON "event_versions" ("event_id", "version");

CREATE TABLE IF NOT EXISTS "content_revisions" ("id" UUID , "event_id" UUID NOT NULL, "entity_type" VARCHAR(60) NOT NULL, "entity_id" VARCHAR(64) NOT NULL, "version" INTEGER NOT NULL DEFAULT 1, "action" VARCHAR(30) NOT NULL DEFAULT 'updated', "snapshot" JSONB NOT NULL DEFAULT '{}', "note" VARCHAR(300), "edited_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "content_revisions_event_id_entity_type_entity_id" ON "content_revisions" ("event_id", "entity_type", "entity_id");

CREATE TABLE IF NOT EXISTS "faq_items" ("id" UUID , "event_id" UUID NOT NULL, "question" JSONB NOT NULL DEFAULT '{}', "answer" JSONB NOT NULL DEFAULT '{}', "category" VARCHAR(60), "last_verified_at" TIMESTAMP WITH TIME ZONE, "sort_order" INTEGER NOT NULL DEFAULT 0, "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "version" INTEGER NOT NULL DEFAULT 1, "created_by" UUID, "updated_by" UUID, "published_by" UUID, "published_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "faq_items_event_id_status" ON "faq_items" ("event_id", "status");

CREATE TABLE IF NOT EXISTS "cms_pages" ("id" UUID , "event_id" UUID NOT NULL, "slug" VARCHAR(120) NOT NULL, "kind" VARCHAR(30) NOT NULL DEFAULT 'practical_info', "title" JSONB NOT NULL DEFAULT '{}', "body" JSONB NOT NULL DEFAULT '{}', "last_verified_at" TIMESTAMP WITH TIME ZONE, "sort_order" INTEGER NOT NULL DEFAULT 0, "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "version" INTEGER NOT NULL DEFAULT 1, "created_by" UUID, "updated_by" UUID, "published_by" UUID, "published_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "cms_pages_event_id_slug" ON "cms_pages" ("event_id", "slug");

CREATE TABLE IF NOT EXISTS "role_assignments" ("id" UUID , "user_id" UUID NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "organization_id" UUID NOT NULL REFERENCES "organizations" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "event_id" UUID REFERENCES "events" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "role" VARCHAR(40) NOT NULL, "permissions" JSONB NOT NULL DEFAULT '[]', "scope" JSONB NOT NULL DEFAULT '{}', "created_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "role_assignments_user_id" ON "role_assignments" ("user_id");

CREATE INDEX "role_assignments_event_id" ON "role_assignments" ("event_id");

CREATE INDEX "role_assignments_organization_id" ON "role_assignments" ("organization_id");

CREATE UNIQUE INDEX "role_assignments_unique_scope" ON "role_assignments" ("user_id", "organization_id", "event_id", "role");

CREATE TABLE IF NOT EXISTS "refresh_tokens" ("id" UUID , "user_id" UUID NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "family_id" UUID NOT NULL, "token_hash" VARCHAR(64) NOT NULL, "audience" VARCHAR(40) NOT NULL DEFAULT 'attendee', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "revoked_at" TIMESTAMP WITH TIME ZONE, "revoked_reason" VARCHAR(60), "replaced_by_id" UUID, "last_used_at" TIMESTAMP WITH TIME ZONE, "user_agent" VARCHAR(300), "ip" VARCHAR(64), "device_label" VARCHAR(120), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "refresh_tokens_user_id" ON "refresh_tokens" ("user_id");

CREATE INDEX "refresh_tokens_family_id" ON "refresh_tokens" ("family_id");

CREATE TABLE IF NOT EXISTS "otp_codes" ("id" UUID , "email" VARCHAR(255) NOT NULL, "code_hash" VARCHAR(64) NOT NULL, "purpose" VARCHAR(40) NOT NULL DEFAULT 'login', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "attempts" INTEGER NOT NULL DEFAULT 0, "consumed_at" TIMESTAMP WITH TIME ZONE, "ip" VARCHAR(64), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "otp_codes_email_purpose" ON "otp_codes" ("email", "purpose");

CREATE TABLE IF NOT EXISTS "one_time_tokens" ("id" UUID , "user_id" UUID NOT NULL, "purpose" VARCHAR(40) NOT NULL, "token_hash" VARCHAR(64) NOT NULL UNIQUE, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "used_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "one_time_tokens_user_id" ON "one_time_tokens" ("user_id");

CREATE TABLE IF NOT EXISTS "consent_records" ("id" UUID , "user_id" UUID NOT NULL REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "event_id" UUID NOT NULL REFERENCES "events" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "purpose" VARCHAR(40) NOT NULL, "granted" BOOLEAN NOT NULL DEFAULT false, "is_current" BOOLEAN NOT NULL DEFAULT true, "source" VARCHAR(60), "purpose_text" TEXT, "form_version" INTEGER, "ip" VARCHAR(64), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "consent_records_user_id_event_id_purpose" ON "consent_records" ("user_id", "event_id", "purpose");

CREATE UNIQUE INDEX "consent_records_one_current" ON "consent_records" ("user_id", "event_id", "purpose") WHERE "is_current" = true;

CREATE TABLE IF NOT EXISTS "push_tokens" ("id" UUID , "user_id" UUID NOT NULL, "platform" VARCHAR(40) NOT NULL DEFAULT 'android', "token" VARCHAR(500) NOT NULL UNIQUE, "locale" VARCHAR(8), "last_seen_at" TIMESTAMP WITH TIME ZONE, "revoked_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "push_tokens_user_id" ON "push_tokens" ("user_id");

CREATE TABLE IF NOT EXISTS "professional_profiles" ("id" UUID , "user_id" UUID NOT NULL REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "event_id" UUID NOT NULL, "display_name" VARCHAR(160), "company" VARCHAR(160), "job_title" VARCHAR(160), "networking_role" VARCHAR(40), "bio" TEXT, "sectors" JSONB NOT NULL DEFAULT '[]', "goals" JSONB NOT NULL DEFAULT '[]', "interests" JSONB NOT NULL DEFAULT '[]', "stage" VARCHAR(40), "geography" VARCHAR(80), "languages" JSONB NOT NULL DEFAULT '[]', "visibility" VARCHAR(40) NOT NULL DEFAULT 'visible', "shared_contact" JSONB NOT NULL DEFAULT '{"email":false,"phone":false}', "photo_url" VARCHAR(500), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "professional_profiles_user_id_event_id" ON "professional_profiles" ("user_id", "event_id");

CREATE INDEX "professional_profiles_event_id_visibility" ON "professional_profiles" ("event_id", "visibility");

CREATE TABLE IF NOT EXISTS "availability_slots" ("id" UUID , "user_id" UUID NOT NULL, "event_id" UUID NOT NULL, "starts_at" TIMESTAMP WITH TIME ZONE NOT NULL, "ends_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "availability_slots_event_id_user_id_starts_at" ON "availability_slots" ("event_id", "user_id", "starts_at");

CREATE TABLE IF NOT EXISTS "recommendations" ("id" UUID , "event_id" UUID NOT NULL, "user_id" UUID NOT NULL, "candidate_user_id" UUID NOT NULL REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "score" INTEGER NOT NULL DEFAULT 0, "reasons" JSONB NOT NULL DEFAULT '[]', "status" VARCHAR(40) NOT NULL DEFAULT 'shown', "computed_at" TIMESTAMP WITH TIME ZONE NOT NULL, "stale" BOOLEAN NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "recommendations_event_id_user_id_candidate_user_id" ON "recommendations" ("event_id", "user_id", "candidate_user_id");

CREATE INDEX "recommendations_event_id_user_id_score" ON "recommendations" ("event_id", "user_id", "score");

CREATE TABLE IF NOT EXISTS "block_relations" ("id" UUID , "blocker_id" UUID NOT NULL, "blocked_id" UUID NOT NULL, "event_id" UUID, "reason" VARCHAR(200), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "block_relations_blocker_id_blocked_id" ON "block_relations" ("blocker_id", "blocked_id");

CREATE INDEX "block_relations_blocked_id" ON "block_relations" ("blocked_id");

CREATE TABLE IF NOT EXISTS "meeting_resources" ("id" UUID , "event_id" UUID NOT NULL, "name" VARCHAR(120) NOT NULL, "kind" VARCHAR(20) NOT NULL DEFAULT 'table', "capacity" INTEGER NOT NULL DEFAULT 2, "working_hours" JSONB NOT NULL DEFAULT '[]', "active" BOOLEAN NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "meeting_resources_event_id" ON "meeting_resources" ("event_id");

CREATE TABLE IF NOT EXISTS "meetings" ("id" UUID , "event_id" UUID NOT NULL, "requester_id" UUID NOT NULL REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "recipient_id" UUID NOT NULL REFERENCES "users" ("id") ON DELETE NO ACTION ON UPDATE CASCADE, "status" VARCHAR(40) NOT NULL DEFAULT 'requested', "meeting_type" VARCHAR(60), "starts_at" TIMESTAMP WITH TIME ZONE NOT NULL, "ends_at" TIMESTAMP WITH TIME ZONE NOT NULL, "resource_id" UUID REFERENCES "meeting_resources" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "location_text" VARCHAR(200), "link_url" VARCHAR(500), "message" VARCHAR(500), "source" VARCHAR(20) NOT NULL DEFAULT 'manual', "match_category" VARCHAR(40), "responded_at" TIMESTAMP WITH TIME ZONE, "cancelled_by" UUID, "reminder_sent_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "meetings_event_id_status" ON "meetings" ("event_id", "status");

CREATE INDEX "meetings_requester_id_starts_at" ON "meetings" ("requester_id", "starts_at");

CREATE INDEX "meetings_recipient_id_starts_at" ON "meetings" ("recipient_id", "starts_at");

CREATE INDEX "meetings_resource_id_starts_at" ON "meetings" ("resource_id", "starts_at");

CREATE TABLE IF NOT EXISTS "meeting_feedback" ("id" UUID , "meeting_id" UUID NOT NULL, "user_id" UUID NOT NULL, "rating" INTEGER, "attended" BOOLEAN NOT NULL DEFAULT true, "note" VARCHAR(500), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "meeting_feedback_meeting_id_user_id" ON "meeting_feedback" ("meeting_id", "user_id");

CREATE TABLE IF NOT EXISTS "matching_policies" ("id" UUID , "event_id" UUID NOT NULL UNIQUE, "enabled" BOOLEAN NOT NULL DEFAULT true, "sparse_profile_fallback" BOOLEAN NOT NULL DEFAULT true, "eligibility" JSONB NOT NULL DEFAULT '[]', "meeting_types" JSONB NOT NULL DEFAULT '[]', "weights" JSONB NOT NULL DEFAULT '{"objectives":25,"roles":25,"interests":20,"sector":15,"stage":10,"language":5}', "diversity" JSONB NOT NULL DEFAULT '{"maxSameReasonShare":0.6,"recencyBoostHours":24}', "updated_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "news_items" ("id" UUID , "event_id" UUID NOT NULL, "feed" VARCHAR(40) NOT NULL DEFAULT 'event_news', "type" VARCHAR(40) NOT NULL DEFAULT 'announcement', "category" VARCHAR(60), "title" JSONB NOT NULL DEFAULT '{}', "excerpt" JSONB NOT NULL DEFAULT '{}', "body" JSONB NOT NULL DEFAULT '{}', "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "version" INTEGER NOT NULL DEFAULT 1, "source_type" VARCHAR(30) NOT NULL DEFAULT 'official', "source_url" VARCHAR(1000), "source_name" VARCHAR(160), "original_published_at" TIMESTAMP WITH TIME ZONE, "linked_record_type" VARCHAR(40), "linked_record_id" UUID, "deep_link" VARCHAR(300), "audience" JSONB NOT NULL DEFAULT '{"all":true}', "scheduled_at" TIMESTAMP WITH TIME ZONE, "published_at" TIMESTAMP WITH TIME ZONE, "published_by" UUID, "retracted_at" TIMESTAMP WITH TIME ZONE, "retracted_by" UUID, "retract_reason" VARCHAR(300), "author_id" UUID REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "author_label" VARCHAR(160), "ai_assisted" BOOLEAN NOT NULL DEFAULT false, "ai_disclosed" BOOLEAN NOT NULL DEFAULT false, "is_urgent" BOOLEAN NOT NULL DEFAULT false, "sponsor_partner_id" UUID, "tags" JSONB NOT NULL DEFAULT '[]', "created_by" UUID, "updated_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "news_items_event_id_status" ON "news_items" ("event_id", "status");

CREATE INDEX "news_items_event_id_feed_published_at" ON "news_items" ("event_id", "feed", "published_at");

CREATE INDEX "news_items_scheduled_at" ON "news_items" ("scheduled_at");

CREATE TABLE IF NOT EXISTS "news_versions" ("id" UUID , "news_item_id" UUID NOT NULL REFERENCES "news_items" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "version" INTEGER NOT NULL DEFAULT 1, "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "snapshot" JSONB NOT NULL DEFAULT '{}', "ai_assisted" BOOLEAN NOT NULL DEFAULT false, "source_url" VARCHAR(1000), "original_published_at" TIMESTAMP WITH TIME ZONE, "edited_by" UUID, "published_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "news_versions_news_item_id_version" ON "news_versions" ("news_item_id", "version");

CREATE TABLE IF NOT EXISTS "news_approvals" ("id" UUID , "news_item_id" UUID NOT NULL REFERENCES "news_items" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "version" INTEGER NOT NULL DEFAULT 1, "stage" VARCHAR(40) NOT NULL DEFAULT 'editor_review', "decision" VARCHAR(40) NOT NULL, "reviewer_id" UUID, "note" TEXT, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "news_approvals_news_item_id" ON "news_approvals" ("news_item_id");

CREATE TABLE IF NOT EXISTS "news_sources" ("id" UUID , "event_id" UUID NOT NULL, "name" VARCHAR(160) NOT NULL, "kind" VARCHAR(20) NOT NULL DEFAULT 'rss', "url" VARCHAR(1000) NOT NULL, "enabled" BOOLEAN NOT NULL DEFAULT false, "last_fetched_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "news_sources_event_id" ON "news_sources" ("event_id");

CREATE TABLE IF NOT EXISTS "notification_messages" ("id" UUID , "event_id" UUID NOT NULL, "kind" VARCHAR(20) NOT NULL DEFAULT 'manual', "trigger" VARCHAR(40), "title" JSONB NOT NULL DEFAULT '{}', "body" JSONB NOT NULL DEFAULT '{}', "channels" JSONB NOT NULL DEFAULT '["push"]', "audience" JSONB NOT NULL DEFAULT '{"all":true}', "deep_link" VARCHAR(300), "status" VARCHAR(40) NOT NULL DEFAULT 'draft', "scheduled_at" TIMESTAMP WITH TIME ZONE, "sent_at" TIMESTAMP WITH TIME ZONE, "cancelled_at" TIMESTAMP WITH TIME ZONE, "recipient_count" INTEGER NOT NULL DEFAULT 0, "suppressed_count" INTEGER NOT NULL DEFAULT 0, "created_by" UUID, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "notification_messages_event_id_status" ON "notification_messages" ("event_id", "status");

CREATE INDEX "notification_messages_status_scheduled_at" ON "notification_messages" ("status", "scheduled_at");

CREATE TABLE IF NOT EXISTS "notification_deliveries" ("id" UUID , "message_id" UUID NOT NULL REFERENCES "notification_messages" ("id") ON DELETE CASCADE ON UPDATE CASCADE, "event_id" UUID NOT NULL, "user_id" UUID NOT NULL, "channel" VARCHAR(40) NOT NULL, "status" VARCHAR(40) NOT NULL DEFAULT 'queued', "attempts" INTEGER NOT NULL DEFAULT 0, "next_attempt_at" TIMESTAMP WITH TIME ZONE, "last_error" VARCHAR(300), "suppressed_reason" VARCHAR(30), "provider_ref" VARCHAR(160), "dedupe_key" VARCHAR(200) NOT NULL UNIQUE, "delivered_at" TIMESTAMP WITH TIME ZONE, "read_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "notification_deliveries_message_id_status" ON "notification_deliveries" ("message_id", "status");

CREATE INDEX "notification_deliveries_user_id_created_at" ON "notification_deliveries" ("user_id", "created_at");

CREATE INDEX "notification_deliveries_status_next_attempt_at" ON "notification_deliveries" ("status", "next_attempt_at");

CREATE TABLE IF NOT EXISTS "audit_events" ("id" UUID , "organization_id" UUID, "event_id" UUID, "actor_id" UUID, "actor_label" VARCHAR(160), "actor_role" VARCHAR(40), "action" VARCHAR(100) NOT NULL, "object_type" VARCHAR(60), "object_id" VARCHAR(80), "object_label" VARCHAR(200), "before" JSONB, "after" JSONB, "result" VARCHAR(40) NOT NULL DEFAULT 'success', "reason" TEXT, "correlation_id" VARCHAR(64), "ip" VARCHAR(64), "user_agent" VARCHAR(300), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "audit_events_event_id_created_at" ON "audit_events" ("event_id", "created_at");

CREATE INDEX "audit_events_organization_id_created_at" ON "audit_events" ("organization_id", "created_at");

CREATE INDEX "audit_events_actor_id" ON "audit_events" ("actor_id");

CREATE INDEX "audit_events_action" ON "audit_events" ("action");

CREATE INDEX "audit_events_object_type_object_id" ON "audit_events" ("object_type", "object_id");

CREATE TABLE IF NOT EXISTS "analytics_events" ("id" UUID , "name" VARCHAR(60) NOT NULL, "organization_id" UUID, "event_id" UUID, "actor_pseudonym" VARCHAR(64), "channel" VARCHAR(20), "correlation_id" VARCHAR(64), "metadata" JSONB NOT NULL DEFAULT '{}', "occurred_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "analytics_events_event_id_name_occurred_at" ON "analytics_events" ("event_id", "name", "occurred_at");

CREATE INDEX "analytics_events_name" ON "analytics_events" ("name");

CREATE TABLE IF NOT EXISTS "idempotency_keys" ("id" UUID , "scope" VARCHAR(160) NOT NULL, "key" VARCHAR(160) NOT NULL, "request_hash" VARCHAR(64) NOT NULL, "status" VARCHAR(40) NOT NULL DEFAULT 'in_progress', "response_status" INTEGER, "response_body" JSONB, "user_id" UUID, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE UNIQUE INDEX "idempotency_keys_scope_key" ON "idempotency_keys" ("scope", "key");

CREATE INDEX "idempotency_keys_expires_at" ON "idempotency_keys" ("expires_at");

CREATE TABLE IF NOT EXISTS "counters" ("name" VARCHAR(160) , "value" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("name"));

CREATE TABLE IF NOT EXISTS "data_exports" ("id" UUID , "event_id" UUID NOT NULL, "organization_id" UUID NOT NULL, "kind" VARCHAR(40) NOT NULL, "params" JSONB NOT NULL DEFAULT '{}', "status" VARCHAR(40) NOT NULL DEFAULT 'queued', "row_count" INTEGER, "masked_fields" JSONB NOT NULL DEFAULT '[]', "file_path" VARCHAR(500), "error" VARCHAR(300), "requested_by" UUID REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE, "expires_at" TIMESTAMP WITH TIME ZONE, "download_count" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, PRIMARY KEY ("id"));

CREATE INDEX "data_exports_event_id_created_at" ON "data_exports" ("event_id", "created_at");
