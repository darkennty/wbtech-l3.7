BEGIN;
ALTER TABLE items
 ADD COLUMN status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','archived')),
 ADD COLUMN barcode TEXT NOT NULL DEFAULT '',
 ADD COLUMN version INTEGER NOT NULL DEFAULT 1,
 ADD COLUMN details JSONB NOT NULL DEFAULT '{"unit":"piece","units_per_box":1,"storage_zone":"dry","stackable":true}',
 ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE UNIQUE INDEX items_barcode_unique ON items(barcode) WHERE barcode <> '';
CREATE INDEX items_category_status ON items(category,status);
CREATE TABLE product_images (
 id TEXT PRIMARY KEY,
 item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 position INTEGER NOT NULL,
 mime TEXT NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')),
 content BYTEA NOT NULL
);
CREATE INDEX product_images_item ON product_images(item_id,position);
INSERT INTO product_images(id,item_id,position,mime,content)
 SELECT 'legacy-'||id,id,0,COALESCE(image_mime,'image/jpeg'),image_data FROM items WHERE image_data IS NOT NULL;
-- Audit stores image identifiers instead of binary content.
CREATE OR REPLACE FUNCTION log_item_changes() RETURNS TRIGGER AS $$
DECLARE v_user TEXT; before_data JSONB; after_data JSONB;
BEGIN
 v_user := COALESCE(NULLIF(current_setting('my.username',true),''),'Система');
 IF TG_OP <> 'INSERT' THEN before_data := to_jsonb(OLD)-'image_data'-'image_mime'; END IF;
 IF TG_OP <> 'DELETE' THEN after_data := to_jsonb(NEW)-'image_data'-'image_mime'; END IF;
 INSERT INTO inventory_log(item_id,action,old_data,new_data,changed_by)
 VALUES(COALESCE(NEW.id,OLD.id),TG_OP,before_data,after_data,v_user);
 RETURN NULL;
END; $$ LANGUAGE plpgsql;
COMMIT;
