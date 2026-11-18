BEGIN;
DROP TABLE product_images;
DROP INDEX items_barcode_unique;
DROP INDEX items_category_status;
ALTER TABLE items DROP COLUMN status,DROP COLUMN barcode,DROP COLUMN version,DROP COLUMN details,DROP COLUMN created_at;
COMMIT;
