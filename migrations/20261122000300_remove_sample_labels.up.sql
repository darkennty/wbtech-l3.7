WITH changed AS (
 UPDATE wms_partners SET
 address=replace(replace(replace(address,' · учебные данные',''),' · демонстрационный ПВЗ',''),'Учебный адрес ПВЗ',''),
 contact=CASE WHEN contact IN ('Вымышленный продавец для демонстрации','Учебный пункт выдачи') THEN '' ELSE contact END
 WHERE address LIKE '%учебные данные%' OR address LIKE '%демонстрационный ПВЗ%' OR address='Учебный адрес ПВЗ' OR contact IN ('Вымышленный продавец для демонстрации','Учебный пункт выдачи')
 RETURNING *
) INSERT INTO wms_setup_log(entity,entity_id,actor,data) SELECT 'partners',id,'cleanup:sample-labels',to_jsonb(changed) FROM changed;
