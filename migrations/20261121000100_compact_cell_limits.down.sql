-- Restore only cells still using the migrated limits; keep subsequent edits.
UPDATE wms_cells c SET max_weight_g=500000,max_units=200
WHERE c.max_weight_g=30000 AND c.max_units=20
AND EXISTS (SELECT 1 FROM wms_setup_log l WHERE l.entity='cells' AND l.entity_id=c.id AND l.actor='migration:compact-limits');
