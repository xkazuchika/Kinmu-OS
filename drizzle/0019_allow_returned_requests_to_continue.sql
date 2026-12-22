-- A returned request goes back to the requester, who resubmits or cancels it.
-- The v0.4 and v0.5 triggers predate that state and treated it as final.
CREATE OR REPLACE FUNCTION enforce_leave_request_transition() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> NEW.status AND OLD.status::text <> 'pending' AND NOT (
    OLD.status::text = 'returned' AND NEW.status::text IN ('pending', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'a reviewed or cancelled leave request is final';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enforce_overtime_request_transition() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> NEW.status AND OLD.status::text <> 'pending' AND NOT (
    OLD.status::text = 'returned' AND NEW.status::text IN ('pending', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'a reviewed or cancelled overtime request is final';
  END IF;
  IF OLD.status = 'pending' AND NEW.status = 'pending' AND (
    OLD.organization_id <> NEW.organization_id OR
    OLD.employee_id <> NEW.employee_id OR
    OLD.requested_by_user_id <> NEW.requested_by_user_id OR
    OLD.policy_id <> NEW.policy_id OR
    OLD.kind <> NEW.kind OR
    OLD.work_date <> NEW.work_date OR
    OLD.planned_start_at <> NEW.planned_start_at OR
    OLD.planned_end_at <> NEW.planned_end_at OR
    OLD.planned_break_minutes <> NEW.planned_break_minutes OR
    OLD.planned_minutes <> NEW.planned_minutes OR
    OLD.reason <> NEW.reason OR
    OLD.work_rule_snapshot <> NEW.work_rule_snapshot OR
    OLD.calendar_snapshot <> NEW.calendar_snapshot
  ) THEN
    RAISE EXCEPTION 'overtime request details are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
