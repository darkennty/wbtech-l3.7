ALTER TABLE wms_cells ADD COLUMN climate TEXT CHECK(climate IN ('dry','chilled','frozen','chemicals')),
 ADD COLUMN temperature_min NUMERIC,
 ADD COLUMN temperature_max NUMERIC;
ALTER TABLE wms_cells ADD CONSTRAINT wms_cell_temperature_check CHECK (
 (temperature_min IS NULL AND temperature_max IS NULL OR temperature_min IS NOT NULL AND temperature_max IS NOT NULL AND temperature_min>=-100 AND temperature_max<=100 AND temperature_min<=temperature_max)
 AND (climate IS NOT NULL OR temperature_min IS NULL AND temperature_max IS NULL)
 AND (climate IS NULL OR climate NOT IN ('chilled','frozen') OR temperature_min IS NOT NULL)
 AND (climate IS DISTINCT FROM 'frozen' OR temperature_max<=0)
);
