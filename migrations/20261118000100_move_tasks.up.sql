ALTER TABLE wms_documents ADD COLUMN assigned_to VARCHAR(50) REFERENCES users(username);
ALTER TABLE wms_documents DROP CONSTRAINT wms_documents_status_check;
ALTER TABLE wms_documents ADD CONSTRAINT wms_documents_status_check CHECK (status IN ('draft','reserved','shipped','partial','completed','cancelled','assigned','rejected'));
ALTER TABLE wms_documents ADD CONSTRAINT wms_move_task_check CHECK (status NOT IN ('assigned','rejected') OR (kind='move' AND assigned_to IS NOT NULL));
CREATE INDEX wms_documents_assignee_idx ON wms_documents(assigned_to,status) WHERE assigned_to IS NOT NULL;
