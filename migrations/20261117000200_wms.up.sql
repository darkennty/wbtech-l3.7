BEGIN;
CREATE TABLE wms_warehouses (
 id SERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT true, legacy BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE wms_partners (
 id SERIAL PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('supplier','pickup')), code TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE wms_zones (
 id SERIAL PRIMARY KEY, warehouse_id INTEGER NOT NULL REFERENCES wms_warehouses(id), code TEXT NOT NULL, name TEXT NOT NULL,
 purpose TEXT NOT NULL CHECK(purpose IN ('storage','receiving','shipping','quarantine')),
 climate TEXT NOT NULL CHECK(climate IN ('dry','chilled','frozen','chemicals')), categories JSONB NOT NULL DEFAULT '[]',
 temperature_min NUMERIC, temperature_max NUMERIC, active BOOLEAN NOT NULL DEFAULT true,
 UNIQUE(warehouse_id,code), CHECK((temperature_min IS NULL AND temperature_max IS NULL) OR (temperature_min IS NOT NULL AND temperature_max IS NOT NULL AND temperature_min<=temperature_max))
);
CREATE TABLE wms_cells (
 id SERIAL PRIMARY KEY, zone_id INTEGER NOT NULL REFERENCES wms_zones(id), code TEXT NOT NULL,
 rack INTEGER NOT NULL CHECK(rack>0), tier INTEGER NOT NULL CHECK(tier>0), position INTEGER NOT NULL CHECK(position>0),
 length_mm INTEGER NOT NULL CHECK(length_mm>0), width_mm INTEGER NOT NULL CHECK(width_mm>0), height_mm INTEGER NOT NULL CHECK(height_mm>0),
 max_weight_g BIGINT NOT NULL CHECK(max_weight_g>0), max_units INTEGER NOT NULL CHECK(max_units>0), blocked BOOLEAN NOT NULL DEFAULT false,
 UNIQUE(zone_id,code), UNIQUE(zone_id,rack,tier,position)
);
CREATE TABLE wms_lots (
 id BIGSERIAL PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), number TEXT NOT NULL DEFAULT '', serial TEXT NOT NULL DEFAULT '',
 manufactured_on DATE, expires_on DATE, supplier_id INTEGER REFERENCES wms_partners(id),
 UNIQUE(item_id,number,serial), CHECK(expires_on IS NULL OR manufactured_on IS NULL OR expires_on>manufactured_on)
);
CREATE UNIQUE INDEX wms_serial_unique ON wms_lots(item_id,serial) WHERE serial<>'';
CREATE TABLE wms_stock (
 id BIGSERIAL PRIMARY KEY, cell_id INTEGER NOT NULL REFERENCES wms_cells(id), lot_id BIGINT NOT NULL REFERENCES wms_lots(id),
 condition TEXT NOT NULL CHECK(condition IN ('good','quarantine','damaged')), quantity INTEGER NOT NULL DEFAULT 0,
 reserved INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1,
 UNIQUE(cell_id,lot_id,condition), CHECK(quantity>=0 AND reserved>=0 AND reserved<=quantity)
);
CREATE TABLE wms_documents (
 id BIGSERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('receipt','return','move','transfer','shipment','supplier_return','writeoff','count','inspection')),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','reserved','shipped','partial','completed','cancelled')),
 from_warehouse_id INTEGER REFERENCES wms_warehouses(id), to_warehouse_id INTEGER REFERENCES wms_warehouses(id), partner_id INTEGER REFERENCES wms_partners(id),
 source_document_id BIGINT REFERENCES wms_documents(id), reference TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1,
 created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE SEQUENCE wms_document_number;
CREATE TABLE wms_document_lines (
 id BIGSERIAL PRIMARY KEY, document_id BIGINT NOT NULL REFERENCES wms_documents(id), item_id INTEGER NOT NULL REFERENCES items(id),
 source_line_id BIGINT REFERENCES wms_document_lines(id), stock_id BIGINT REFERENCES wms_stock(id), to_cell_id INTEGER REFERENCES wms_cells(id), quantity INTEGER NOT NULL CHECK(quantity>=0),
 lot_number TEXT NOT NULL DEFAULT '', serial TEXT NOT NULL DEFAULT '', manufactured_on DATE, expires_on DATE,
 condition TEXT NOT NULL DEFAULT 'good' CHECK(condition IN ('good','quarantine','damaged')),
 expected_quantity INTEGER NOT NULL DEFAULT 0, stock_version INTEGER NOT NULL DEFAULT 0,
 received_quantity INTEGER NOT NULL DEFAULT 0, lost_quantity INTEGER NOT NULL DEFAULT 0,
 CHECK(received_quantity>=0 AND lost_quantity>=0 AND received_quantity+lost_quantity<=quantity)
);
CREATE INDEX wms_lines_document ON wms_document_lines(document_id);
CREATE INDEX wms_lines_stock ON wms_document_lines(stock_id);
CREATE INDEX wms_lines_source ON wms_document_lines(source_line_id);
CREATE INDEX wms_lines_item ON wms_document_lines(item_id);
CREATE INDEX wms_stock_lot ON wms_stock(lot_id);
CREATE INDEX wms_documents_filter ON wms_documents(status,kind,updated_at DESC);
CREATE TABLE wms_ledger (
 id BIGSERIAL PRIMARY KEY, document_id BIGINT REFERENCES wms_documents(id), line_id BIGINT REFERENCES wms_document_lines(id),
 stock_id BIGINT NOT NULL REFERENCES wms_stock(id), delta INTEGER NOT NULL, balance INTEGER NOT NULL CHECK(balance>=0),
 actor TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX wms_ledger_stock ON wms_ledger(stock_id,id DESC);
CREATE TABLE wms_events (
 id BIGSERIAL PRIMARY KEY, document_id BIGINT NOT NULL REFERENCES wms_documents(id), action TEXT NOT NULL, actor TEXT NOT NULL,
 request_key TEXT, request_hash TEXT NOT NULL DEFAULT '', detail JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(document_id,request_key)
);
CREATE TABLE wms_setup_log (id BIGSERIAL PRIMARY KEY,entity TEXT NOT NULL,entity_id INTEGER NOT NULL,actor TEXT NOT NULL,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
-- Keep legacy balances visible and auditable without inventing supplier or batch data.
DO $$ DECLARE w INTEGER; z INTEGER; c INTEGER;
BEGIN
 IF EXISTS(SELECT 1 FROM items WHERE quantity>0) THEN
  INSERT INTO wms_warehouses(code,name,address,legacy) VALUES('LEGACY','Начальные остатки','Перенесены из прежнего учёта; выполните инвентаризацию и размещение',true) RETURNING id INTO w;
  INSERT INTO wms_zones(warehouse_id,code,name,purpose,climate) VALUES(w,'IMPORT','Неразмещённые остатки','quarantine','dry') RETURNING id INTO z;
  INSERT INTO wms_cells(zone_id,code,rack,tier,position,length_mm,width_mm,height_mm,max_weight_g,max_units) VALUES(z,'IMPORT-1',1,1,1,100000,100000,100000,100000000000,2147483647) RETURNING id INTO c;
  INSERT INTO wms_lots(item_id,number) SELECT id,'Начальные остатки' FROM items WHERE quantity>0;
  INSERT INTO wms_stock(cell_id,lot_id,condition,quantity) SELECT c,l.id,'quarantine',i.quantity FROM items i JOIN wms_lots l ON l.item_id=i.id WHERE i.quantity>0;
  INSERT INTO wms_ledger(stock_id,delta,balance,actor) SELECT id,quantity,quantity,'Миграция' FROM wms_stock;
 END IF;
END $$;
COMMIT;
