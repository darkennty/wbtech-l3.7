-- Keep referenced demo points when rolling back city metadata.
ALTER TABLE wms_partners DROP COLUMN city;
ALTER TABLE wms_warehouses DROP COLUMN city;
