BEGIN;

CREATE TABLE users (
    id serial PRIMARY KEY,
    username varchar(50) NOT NULL UNIQUE CHECK (username = lower(username)),
    name varchar(100) NOT NULL,
    role varchar(20) NOT NULL CHECK (role IN ('admin', 'manager', 'viewer')),
    active boolean NOT NULL DEFAULT true,
    password_hash text NOT NULL,
    must_change_password boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
    token_hash text PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE access_log (
    id bigserial PRIMARY KEY,
    actor_id integer REFERENCES users,
    user_id integer NOT NULL REFERENCES users,
    action text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE item_sku_seq;
CREATE TABLE items (
    id serial PRIMARY KEY,
    sku varchar(32) NOT NULL UNIQUE,
    name varchar(255) NOT NULL,
    quantity integer NOT NULL DEFAULT 0,
    price numeric(12, 2) NOT NULL,
    description text NOT NULL DEFAULT '',
    category varchar(40) NOT NULL DEFAULT 'other',
    length_mm integer NOT NULL DEFAULT 0 CHECK (length_mm >= 0),
    width_mm integer NOT NULL DEFAULT 0 CHECK (width_mm >= 0),
    height_mm integer NOT NULL DEFAULT 0 CHECK (height_mm >= 0),
    weight_g integer NOT NULL DEFAULT 0 CHECK (weight_g >= 0),
    characteristics jsonb NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
    barcode text NOT NULL DEFAULT '',
    version integer NOT NULL DEFAULT 1,
    details jsonb NOT NULL DEFAULT '{"unit":"piece","units_per_box":1,"storage_zone":"dry","stackable":true}',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX items_barcode_unique ON items (barcode) WHERE barcode <> '';
CREATE INDEX items_category_status ON items (category, status);

CREATE TABLE product_images (
    id text PRIMARY KEY,
    item_id integer NOT NULL REFERENCES items ON DELETE CASCADE,
    position integer NOT NULL,
    mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
    content bytea NOT NULL
);
CREATE INDEX product_images_item ON product_images (item_id, position);

CREATE TABLE inventory_log (
    id serial PRIMARY KEY,
    item_id integer,
    action varchar(10),
    old_data jsonb,
    new_data jsonb,
    changed_by varchar(50),
    changed_at timestamptz DEFAULT now()
);

CREATE FUNCTION log_item_changes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO inventory_log (item_id, action, old_data, new_data, changed_by)
    VALUES (coalesce(NEW.id, OLD.id), TG_OP, to_jsonb(OLD), to_jsonb(NEW),
            coalesce(nullif(current_setting('my.username', true), ''), 'Система'));
    RETURN NULL;
END;
$$;
CREATE TRIGGER trg_items_log AFTER INSERT OR UPDATE OR DELETE ON items
    FOR EACH ROW EXECUTE FUNCTION log_item_changes();

CREATE TABLE wms_warehouses (
    id serial PRIMARY KEY,
    code text NOT NULL UNIQUE,
    name text NOT NULL,
    city text NOT NULL DEFAULT '',
    address text NOT NULL DEFAULT '',
    active boolean NOT NULL DEFAULT true
);

CREATE TABLE wms_partners (
    id serial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('supplier', 'pickup', 'seller')),
    code text NOT NULL UNIQUE,
    name text NOT NULL,
    city text NOT NULL DEFAULT '',
    address text NOT NULL DEFAULT '',
    contact text NOT NULL DEFAULT '',
    active boolean NOT NULL DEFAULT true
);

CREATE TABLE wms_zones (
    id serial PRIMARY KEY,
    warehouse_id integer NOT NULL REFERENCES wms_warehouses,
    code text NOT NULL,
    name text NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('storage', 'receiving', 'shipping', 'quarantine')),
    climate text NOT NULL CHECK (climate IN ('dry', 'chilled', 'frozen', 'chemicals')),
    categories jsonb NOT NULL DEFAULT '[]',
    temperature_min numeric,
    temperature_max numeric,
    active boolean NOT NULL DEFAULT true,
    UNIQUE (warehouse_id, code),
    CHECK ((temperature_min IS NULL AND temperature_max IS NULL) OR
           (temperature_min IS NOT NULL AND temperature_max IS NOT NULL AND temperature_min <= temperature_max))
);

CREATE TABLE wms_cells (
    id serial PRIMARY KEY,
    zone_id integer NOT NULL REFERENCES wms_zones,
    code text NOT NULL,
    rack integer NOT NULL CHECK (rack > 0),
    tier integer NOT NULL CHECK (tier > 0),
    position integer NOT NULL CHECK (position > 0),
    length_mm integer NOT NULL CHECK (length_mm > 0),
    width_mm integer NOT NULL CHECK (width_mm > 0),
    height_mm integer NOT NULL CHECK (height_mm > 0),
    max_weight_g bigint NOT NULL CHECK (max_weight_g > 0),
    max_units integer NOT NULL CHECK (max_units > 0),
    blocked boolean NOT NULL DEFAULT false,
    climate text CHECK (climate IN ('dry', 'chilled', 'frozen', 'chemicals')),
    temperature_min numeric,
    temperature_max numeric,
    UNIQUE (zone_id, code),
    UNIQUE (zone_id, rack, tier, position),
    CHECK ((temperature_min IS NULL AND temperature_max IS NULL OR
            temperature_min IS NOT NULL AND temperature_max IS NOT NULL AND
            temperature_min >= -100 AND temperature_max <= 100 AND temperature_min <= temperature_max)
        AND (climate IS NOT NULL OR temperature_min IS NULL AND temperature_max IS NULL)
        AND (climate IS NULL OR climate NOT IN ('chilled', 'frozen') OR temperature_min IS NOT NULL)
        AND (climate IS DISTINCT FROM 'frozen' OR temperature_max <= 0))
);

CREATE TABLE wms_lots (
    id bigserial PRIMARY KEY,
    item_id integer NOT NULL REFERENCES items,
    number text NOT NULL DEFAULT '',
    serial text NOT NULL DEFAULT '',
    manufactured_on date,
    expires_on date,
    supplier_id integer REFERENCES wms_partners,
    owner_id integer REFERENCES wms_partners,
    CHECK (expires_on > manufactured_on)
);
CREATE UNIQUE INDEX wms_serial_unique ON wms_lots (item_id, serial) WHERE serial <> '';
CREATE UNIQUE INDEX wms_lot_owner_unique ON wms_lots (item_id, number, serial, coalesce(owner_id, 0));

CREATE TABLE wms_stock (
    id bigserial PRIMARY KEY,
    cell_id integer NOT NULL REFERENCES wms_cells,
    lot_id bigint NOT NULL REFERENCES wms_lots,
    condition text NOT NULL CHECK (condition IN ('good', 'quarantine', 'damaged')),
    quantity integer NOT NULL DEFAULT 0,
    reserved integer NOT NULL DEFAULT 0,
    version integer NOT NULL DEFAULT 1,
    UNIQUE (cell_id, lot_id, condition),
    CHECK (quantity >= 0 AND reserved >= 0 AND reserved <= quantity)
);
CREATE INDEX wms_stock_lot ON wms_stock (lot_id);

CREATE SEQUENCE wms_document_number;
CREATE TABLE wms_documents (
    id bigserial PRIMARY KEY,
    number text NOT NULL UNIQUE,
    kind text NOT NULL CHECK (kind IN ('receipt', 'return', 'move', 'transfer', 'shipment', 'supplier_return', 'writeoff', 'count', 'inspection')),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reserved', 'shipped', 'partial', 'completed', 'cancelled', 'assigned', 'rejected')),
    from_warehouse_id integer REFERENCES wms_warehouses,
    to_warehouse_id integer REFERENCES wms_warehouses,
    partner_id integer REFERENCES wms_partners,
    owner_id integer REFERENCES wms_partners,
    source_document_id bigint REFERENCES wms_documents,
    reference text NOT NULL DEFAULT '',
    reason text NOT NULL DEFAULT '',
    version integer NOT NULL DEFAULT 1,
    assigned_to varchar(50) REFERENCES users (username),
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (status NOT IN ('assigned', 'rejected') OR (kind = 'move' AND assigned_to IS NOT NULL))
);
CREATE INDEX wms_documents_filter ON wms_documents (status, kind, updated_at DESC);
CREATE INDEX wms_documents_assignee_idx ON wms_documents (assigned_to, status) WHERE assigned_to IS NOT NULL;

CREATE TABLE wms_document_lines (
    id bigserial PRIMARY KEY,
    document_id bigint NOT NULL REFERENCES wms_documents,
    item_id integer NOT NULL REFERENCES items,
    source_line_id bigint REFERENCES wms_document_lines,
    stock_id bigint REFERENCES wms_stock,
    to_cell_id integer REFERENCES wms_cells,
    quantity integer NOT NULL CHECK (quantity >= 0),
    lot_number text NOT NULL DEFAULT '',
    serial text NOT NULL DEFAULT '',
    manufactured_on date,
    expires_on date,
    condition text NOT NULL DEFAULT 'good' CHECK (condition IN ('good', 'quarantine', 'damaged')),
    expected_quantity integer NOT NULL DEFAULT 0,
    stock_version integer NOT NULL DEFAULT 0,
    received_quantity integer NOT NULL DEFAULT 0,
    lost_quantity integer NOT NULL DEFAULT 0,
    CHECK (received_quantity >= 0 AND lost_quantity >= 0 AND received_quantity + lost_quantity <= quantity)
);
CREATE INDEX wms_lines_document ON wms_document_lines (document_id);
CREATE INDEX wms_lines_stock ON wms_document_lines (stock_id);
CREATE INDEX wms_lines_source ON wms_document_lines (source_line_id);
CREATE INDEX wms_lines_item ON wms_document_lines (item_id);

CREATE TABLE wms_ledger (
    id bigserial PRIMARY KEY,
    document_id bigint REFERENCES wms_documents,
    line_id bigint REFERENCES wms_document_lines,
    stock_id bigint NOT NULL REFERENCES wms_stock,
    delta integer NOT NULL,
    balance integer NOT NULL CHECK (balance >= 0),
    actor text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wms_ledger_stock ON wms_ledger (stock_id, id DESC);

CREATE TABLE wms_events (
    id bigserial PRIMARY KEY,
    document_id bigint NOT NULL REFERENCES wms_documents,
    action text NOT NULL,
    actor text NOT NULL,
    request_key text,
    request_hash text NOT NULL DEFAULT '',
    detail jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (document_id, request_key)
);

CREATE TABLE wms_setup_log (
    id bigserial PRIMARY KEY,
    entity text NOT NULL,
    entity_id integer NOT NULL,
    actor text NOT NULL,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
