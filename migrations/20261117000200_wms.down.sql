BEGIN;
DROP TABLE IF EXISTS wms_setup_log,wms_events,wms_ledger,wms_document_lines,wms_documents,wms_stock,wms_lots,wms_cells,wms_zones,wms_partners,wms_warehouses;
DROP SEQUENCE IF EXISTS wms_document_number;
COMMIT;
