ALTER TABLE wms_partners DROP CONSTRAINT wms_partners_kind_check;
ALTER TABLE wms_partners ADD CONSTRAINT wms_partners_kind_check CHECK(kind IN ('supplier','pickup','seller'));
ALTER TABLE wms_lots ADD COLUMN owner_id INTEGER REFERENCES wms_partners(id);
ALTER TABLE wms_documents ADD COLUMN owner_id INTEGER REFERENCES wms_partners(id);
ALTER TABLE wms_lots DROP CONSTRAINT wms_lots_item_id_number_serial_key;
CREATE UNIQUE INDEX wms_lot_owner_unique ON wms_lots(item_id,number,serial,COALESCE(owner_id,0));
