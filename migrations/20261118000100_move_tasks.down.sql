-- Never remove the metadata of an outstanding reservation.
DO $$ BEGIN IF EXISTS(SELECT 1 FROM wms_documents WHERE status='assigned') THEN RAISE EXCEPTION 'Complete or reject movement tasks before rollback'; END IF; END $$;
ALTER TABLE wms_documents DROP CONSTRAINT wms_move_task_check;
UPDATE wms_documents SET status='cancelled' WHERE status='rejected';
ALTER TABLE wms_documents DROP CONSTRAINT wms_documents_status_check;
ALTER TABLE wms_documents ADD CONSTRAINT wms_documents_status_check CHECK (status IN ('draft','reserved','shipped','partial','completed','cancelled'));
ALTER TABLE wms_documents DROP COLUMN assigned_to;
