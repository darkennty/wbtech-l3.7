DO $$ BEGIN IF EXISTS(SELECT 1 FROM wms_cells c JOIN wms_stock s ON s.cell_id=c.id WHERE c.climate IS NOT NULL AND s.quantity>0) THEN RAISE EXCEPTION 'Empty cells with individual storage conditions before rollback'; END IF; END $$;
ALTER TABLE wms_cells DROP CONSTRAINT wms_cell_temperature_check;
ALTER TABLE wms_cells DROP COLUMN climate,DROP COLUMN temperature_min,DROP COLUMN temperature_max;
