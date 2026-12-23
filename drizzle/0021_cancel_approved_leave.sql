ALTER TYPE "public"."audit_action" ADD VALUE 'absence_revoked' BEFORE 'overtime_policy_created';--> statement-breakpoint
ALTER TABLE "approval_cases" DROP CONSTRAINT "approval_cases_status_details_valid";--> statement-breakpoint
ALTER TABLE "leave_requests" DROP CONSTRAINT "leave_requests_status_details_valid";--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN "cancelled_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_cases" ADD CONSTRAINT "approval_cases_status_details_valid" CHECK (("approval_cases"."status"::text = 'pending' AND "approval_cases"."reviewer_user_id" IS NULL AND "approval_cases"."reviewed_at" IS NULL AND "approval_cases"."cancelled_at" IS NULL) OR ("approval_cases"."status"::text = 'returned' AND "approval_cases"."reviewer_user_id" IS NOT NULL AND "approval_cases"."reviewed_at" IS NOT NULL AND length(trim("approval_cases"."review_comment")) > 0 AND "approval_cases"."cancelled_at" IS NULL) OR ("approval_cases"."status"::text = 'approved' AND "approval_cases"."reviewer_user_id" IS NOT NULL AND "approval_cases"."reviewed_at" IS NOT NULL AND "approval_cases"."cancelled_at" IS NULL) OR ("approval_cases"."status"::text = 'rejected' AND "approval_cases"."reviewer_user_id" IS NOT NULL AND "approval_cases"."reviewed_at" IS NOT NULL AND length(trim("approval_cases"."review_comment")) > 0 AND "approval_cases"."cancelled_at" IS NULL) OR ("approval_cases"."status"::text = 'cancelled' AND ("approval_cases"."reviewer_user_id" IS NULL) = ("approval_cases"."reviewed_at" IS NULL) AND "approval_cases"."cancelled_at" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_cancellation_details_valid" CHECK (("leave_requests"."status"::text = 'cancelled' AND "leave_requests"."reviewer_user_id" IS NOT NULL AND "leave_requests"."cancelled_by_user_id" IS NOT NULL AND "leave_requests"."cancel_reason" IS NOT NULL AND length(trim("leave_requests"."cancel_reason")) > 0) OR (("leave_requests"."status"::text <> 'cancelled' OR "leave_requests"."reviewer_user_id" IS NULL) AND "leave_requests"."cancelled_by_user_id" IS NULL AND "leave_requests"."cancel_reason" IS NULL));--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_status_details_valid" CHECK (("leave_requests"."status"::text = 'pending' AND "leave_requests"."reviewer_user_id" IS NULL AND "leave_requests"."reviewed_at" IS NULL AND "leave_requests"."cancelled_at" IS NULL) OR ("leave_requests"."status"::text = 'returned' AND "leave_requests"."reviewer_user_id" IS NOT NULL AND "leave_requests"."reviewed_at" IS NOT NULL AND length(trim("leave_requests"."review_comment")) > 0 AND "leave_requests"."cancelled_at" IS NULL) OR ("leave_requests"."status"::text = 'approved' AND "leave_requests"."reviewer_user_id" IS NOT NULL AND "leave_requests"."reviewed_at" IS NOT NULL AND "leave_requests"."cancelled_at" IS NULL) OR ("leave_requests"."status"::text = 'rejected' AND "leave_requests"."reviewer_user_id" IS NOT NULL AND "leave_requests"."reviewed_at" IS NOT NULL AND length(trim("leave_requests"."review_comment")) > 0 AND "leave_requests"."cancelled_at" IS NULL) OR ("leave_requests"."status"::text = 'cancelled' AND ("leave_requests"."reviewer_user_id" IS NULL) = ("leave_requests"."reviewed_at" IS NULL) AND "leave_requests"."cancelled_at" IS NOT NULL));
--> statement-breakpoint
-- HR can take an approved leave back. Every other reviewed request stays final.
CREATE OR REPLACE FUNCTION enforce_leave_request_transition() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> NEW.status AND OLD.status::text <> 'pending' AND NOT (
    OLD.status::text = 'returned' AND NEW.status::text IN ('pending', 'cancelled')
  ) AND NOT (
    OLD.status::text = 'approved' AND NEW.status::text = 'cancelled'
  ) THEN
    RAISE EXCEPTION 'a reviewed or cancelled leave request is final';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- An administrator can request leave and overtime for an employee. These functions predate that
-- and required the requester to be the employee; the application checks who may do it.
CREATE OR REPLACE FUNCTION enforce_v04_organization_boundary() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME = 'work_calendar_patterns' THEN
    IF NEW.created_by_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.created_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'calendar creator must belong to the calendar organization';
    END IF;
    IF NEW.activated_by_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.activated_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'calendar activator must belong to the calendar organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'work_calendar_date_exceptions' THEN
    IF NEW.employee_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM employees employee
      WHERE employee.id = NEW.employee_id
        AND employee.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'calendar exception employee must belong to the calendar organization';
    END IF;
    IF NEW.created_by_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.created_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'calendar exception creator must belong to the calendar organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'leave_balance_accounts' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM employees employee
      JOIN leave_types leave_type ON leave_type.id = NEW.leave_type_id
      WHERE employee.id = NEW.employee_id
        AND employee.organization_id = NEW.organization_id
        AND leave_type.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'leave account employee and type must belong to the account organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'leave_requests' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM employees employee
      JOIN leave_types leave_type ON leave_type.id = NEW.leave_type_id
      JOIN users requester ON requester.id = NEW.requested_by_user_id
      WHERE employee.id = NEW.employee_id
        AND employee.organization_id = NEW.organization_id
        AND requester.organization_id = NEW.organization_id
        AND leave_type.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'leave request employee, requester, and type must belong to the request organization';
    END IF;
    IF NEW.reviewer_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users reviewer
      WHERE reviewer.id = NEW.reviewer_user_id
        AND reviewer.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'leave reviewer must belong to the request organization';
    END IF;
    IF NEW.cancelled_by_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.cancelled_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'leave canceller must belong to the request organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'leave_grant_lots' THEN
    IF NOT EXISTS (
      SELECT 1 FROM leave_balance_accounts account
      WHERE account.id = NEW.account_id
        AND account.organization_id = NEW.organization_id
        AND account.employee_id = NEW.employee_id
        AND account.leave_type_id = NEW.leave_type_id
    ) THEN
      RAISE EXCEPTION 'leave grant must match its account organization, employee, and type';
    END IF;
    IF NEW.created_by_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.created_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'leave grant creator must belong to the grant organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'leave_transactions' THEN
    IF NOT EXISTS (
      SELECT 1 FROM leave_balance_accounts account
      WHERE account.id = NEW.account_id
        AND account.organization_id = NEW.organization_id
        AND account.employee_id = NEW.employee_id
        AND account.leave_type_id = NEW.leave_type_id
    ) THEN
      RAISE EXCEPTION 'leave transaction must match its account organization, employee, and type';
    END IF;
    IF NEW.grant_lot_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM leave_grant_lots lot
      WHERE lot.id = NEW.grant_lot_id
        AND lot.account_id = NEW.account_id
        AND lot.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'leave transaction grant lot must belong to its account';
    END IF;
    IF NEW.request_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM leave_requests request
      WHERE request.id = NEW.request_id
        AND request.organization_id = NEW.organization_id
        AND request.employee_id = NEW.employee_id
        AND request.leave_type_id = NEW.leave_type_id
    ) THEN
      RAISE EXCEPTION 'leave transaction request must match its organization, employee, and type';
    END IF;
    IF NEW.original_transaction_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM leave_transactions original
      WHERE original.id = NEW.original_transaction_id
        AND original.account_id = NEW.account_id
        AND original.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'leave transaction original must belong to its account';
    END IF;
    IF NEW.created_by_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.created_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'leave transaction creator must belong to the transaction organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'absence_records' THEN
    IF NOT EXISTS (
      SELECT 1 FROM employees employee
      WHERE employee.id = NEW.employee_id
        AND employee.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'absence employee must belong to the absence organization';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.confirmed_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'absence confirmer must belong to the absence organization';
    END IF;
    IF NEW.revoked_by_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.revoked_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'absence revoker must belong to the absence organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'import_batches' THEN
    IF NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.created_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'import creator must belong to the import organization';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_v05_organization_boundary() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME = 'overtime_request_policies' THEN
    IF NEW.created_by_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.created_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'overtime policy creator must belong to the policy organization';
    END IF;
    IF NEW.activated_by_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users actor
      WHERE actor.id = NEW.activated_by_user_id
        AND actor.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'overtime policy activator must belong to the policy organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'overtime_work_requests' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM employees employee
      JOIN users requester ON requester.id = NEW.requested_by_user_id
      JOIN overtime_request_policies policy ON policy.id = NEW.policy_id
      WHERE employee.id = NEW.employee_id
        AND employee.organization_id = NEW.organization_id
        AND requester.organization_id = NEW.organization_id
        AND policy.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'overtime request employee, requester, and policy must belong to the request organization';
    END IF;
    IF NEW.reviewer_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM users reviewer
      WHERE reviewer.id = NEW.reviewer_user_id
        AND reviewer.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'overtime reviewer must belong to the request organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'notifications' THEN
    IF NOT EXISTS (
      SELECT 1 FROM users recipient
      WHERE recipient.id = NEW.recipient_user_id
        AND recipient.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'notification recipient must belong to the notification organization';
    END IF;
    IF NEW.entity_type <> 'overtime_work_request' OR NOT EXISTS (
      SELECT 1 FROM overtime_work_requests request
      WHERE request.id = NEW.entity_id
        AND request.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'notification target must be an overtime request in the notification organization';
    END IF;
  ELSIF TG_TABLE_NAME = 'attendance_month_day_snapshots' THEN
    IF NEW.overtime_policy_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM overtime_request_policies policy
      WHERE policy.id = NEW.overtime_policy_id
        AND policy.organization_id = NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'snapshot overtime policy must belong to the snapshot organization';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(NEW.overtime_request_ids) request_id
      WHERE NOT EXISTS (
        SELECT 1 FROM overtime_work_requests request
        WHERE request.id = request_id::uuid
          AND request.organization_id = NEW.organization_id
          AND request.employee_id = NEW.employee_id
          AND request.work_date = NEW.work_date
      )
    ) THEN
      RAISE EXCEPTION 'snapshot overtime requests must match its organization, employee, and work date';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
