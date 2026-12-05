-- Refuse rollback when owner-specific batches cannot fit the old unique key.
ALTER TABLE wms_lots ADD CONSTRAINT wms_lots_item_id_number_serial_key UNIQUE(item_id,number,serial);
DROP INDEX wms_lot_owner_unique;
ALTER TABLE wms_documents DROP COLUMN owner_id;
ALTER TABLE wms_lots DROP COLUMN owner_id;
ALTER TABLE wms_partners DROP CONSTRAINT wms_partners_kind_check;
UPDATE wms_partners SET kind='supplier' WHERE kind='seller';
ALTER TABLE wms_partners ADD CONSTRAINT wms_partners_kind_check CHECK(kind IN ('supplier','pickup'));
