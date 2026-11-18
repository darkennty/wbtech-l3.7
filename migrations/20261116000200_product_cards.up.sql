CREATE SEQUENCE item_sku_seq;
ALTER TABLE items
    ADD COLUMN sku VARCHAR(32) UNIQUE,
    ADD COLUMN description TEXT NOT NULL DEFAULT '',
    ADD COLUMN category VARCHAR(40) NOT NULL DEFAULT 'other',
    ADD COLUMN image_data BYTEA,
    ADD COLUMN image_mime VARCHAR(32),
    ADD COLUMN length_mm INTEGER NOT NULL DEFAULT 0 CHECK (length_mm >= 0),
    ADD COLUMN width_mm INTEGER NOT NULL DEFAULT 0 CHECK (width_mm >= 0),
    ADD COLUMN height_mm INTEGER NOT NULL DEFAULT 0 CHECK (height_mm >= 0),
    ADD COLUMN weight_g INTEGER NOT NULL DEFAULT 0 CHECK (weight_g >= 0),
    ADD COLUMN characteristics JSONB NOT NULL DEFAULT '{}'::jsonb;
UPDATE items SET sku = 'SKU-' || LPAD(nextval('item_sku_seq')::text, 8, '0');
ALTER TABLE items ALTER COLUMN sku SET NOT NULL;
