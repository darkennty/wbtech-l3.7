-- Reduce only the old demo defaults. Preserve custom capacities, occupied cells
-- that need more space and routes of unfinished operations.
WITH eligible AS (
 SELECT c.* FROM wms_cells c
 WHERE c.max_weight_g=500000 AND c.max_units=200
 AND NOT EXISTS (
   SELECT 1 FROM wms_document_lines l JOIN wms_documents d ON d.id=l.document_id
   LEFT JOIN wms_stock s ON s.id=l.stock_id
   WHERE d.status NOT IN ('completed','cancelled','rejected')
   AND (l.to_cell_id=c.id OR s.cell_id=c.id)
 )
 AND (SELECT COALESCE(sum(s.quantity),0) FROM wms_stock s WHERE s.cell_id=c.id)<=20
 AND (SELECT COALESCE(sum(s.quantity::bigint*COALESCE((i.details->>'gross_weight_g')::bigint,0)),0)
      FROM wms_stock s JOIN wms_lots l ON l.id=s.lot_id JOIN items i ON i.id=l.item_id WHERE s.cell_id=c.id)<=30000
), audit AS (
 INSERT INTO wms_setup_log(entity,entity_id,actor,data)
 SELECT 'cells',id,'migration:compact-limits',jsonb_build_object('before',to_jsonb(eligible),'max_weight_g',30000,'max_units',20)
 FROM eligible RETURNING entity_id
)
UPDATE wms_cells SET max_weight_g=30000,max_units=20 WHERE id IN (SELECT entity_id FROM audit);
