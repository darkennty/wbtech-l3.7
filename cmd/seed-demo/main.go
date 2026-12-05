// seed-demo adds a named, repeatable sample dataset through the application's
// validation and transactional WMS operations. It never clears existing data.
package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"log"

	"WBTech_L3.7/internal/config"
	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
	"WBTech_L3.7/internal/service"
	"github.com/wb-go/wbf/zlog"
)

const actor = "Демо: наполнение"
const prefix = "DEMO-V1"

type example struct {
	name, category, climate string
	price                   float64
	grams, l, w, h          int
	attrs                   map[string]string
}

func attrs(values ...string) map[string]string {
	m := map[string]string{}
	for n := 0; n < len(values); n += 2 {
		m[values[n]] = values[n+1]
	}
	return m
}
func examples() []example {
	return []example{
		{"Футболка хлопковая белая, M", "clothing", "dry", 890, 180, 300, 220, 30, attrs("size", "M", "color", "Белый", "material", "100% хлопок", "gender", "Унисекс", "season", "Всесезонный")},
		{"Худи с капюшоном графит, L", "clothing", "dry", 3290, 650, 400, 300, 80, attrs("size", "L", "color", "Графит", "material", "80% хлопок, 20% полиэстер", "season", "Демисезон")},
		{"Джинсы прямые синие, 32", "clothing", "dry", 4590, 700, 350, 280, 60, attrs("size", "32", "color", "Синий", "material", "98% хлопок, 2% эластан")},
		{"Куртка утеплённая чёрная, XL", "clothing", "dry", 7990, 1100, 500, 350, 150, attrs("size", "XL", "color", "Чёрный", "material", "Полиэстер", "season", "Зима")},
		{"Платье льняное бежевое, S", "clothing", "dry", 3890, 400, 350, 250, 50, attrs("size", "S", "color", "Бежевый", "material", "100% лён", "season", "Лето")},
		{"Рубашка Oxford голубая, M", "clothing", "dry", 2490, 300, 350, 250, 40, attrs("size", "M", "color", "Голубой", "material", "100% хлопок")},
		{"Носки спортивные, комплект 3 пары", "clothing", "dry", 590, 150, 200, 150, 50, attrs("size", "39–42", "color", "Белый", "material", "Хлопок, полиамид, эластан")},
		{"Шапка вязаная бордовая", "clothing", "dry", 790, 120, 200, 180, 40, attrs("size", "56–58", "color", "Бордовый", "material", "50% шерсть, 50% акрил", "season", "Зима")},
		{"Кроссовки беговые, 42", "shoes", "dry", 5490, 650, 350, 230, 140, attrs("size", "42", "color", "Серый", "material", "Текстиль", "sole", "ЭВА / резина", "insole_mm", "275")},
		{"Ботинки зимние, 43", "shoes", "dry", 8990, 1300, 380, 280, 170, attrs("size", "43", "color", "Коричневый", "material", "Натуральная кожа", "sole", "Резина")},
		{"Сандалии детские, 30", "shoes", "dry", 2490, 350, 260, 180, 100, attrs("size", "30", "color", "Синий", "material", "Натуральная кожа")},
		{"Туфли классические, 41", "shoes", "dry", 6990, 800, 350, 230, 130, attrs("size", "41", "color", "Чёрный", "material", "Натуральная кожа")},
		{"Тапочки домашние, 38", "shoes", "dry", 990, 250, 300, 200, 100, attrs("size", "38", "color", "Бежевый", "material", "Войлок")},
		{"Гель для стирки, 1 л", "chemicals", "chemicals", 449, 1000, 120, 80, 250, attrs("purpose", "Стирка цветного белья", "volume", "1000", "form", "Гель")},
		{"Средство для посуды, 500 мл", "chemicals", "chemicals", 169, 500, 80, 60, 220, attrs("purpose", "Мытьё посуды", "volume", "500", "form", "Жидкость")},
		{"Очиститель стёкол, 500 мл", "chemicals", "chemicals", 229, 500, 100, 70, 280, attrs("purpose", "Очистка окон и зеркал", "volume", "500", "form", "Жидкость")},
		{"Средство для пола, 1 л", "chemicals", "chemicals", 289, 1000, 100, 80, 280, attrs("purpose", "Влажная уборка пола", "volume", "1000", "form", "Жидкость")},
		{"Кондиционер для белья, 1 л", "chemicals", "chemicals", 349, 1000, 120, 80, 260, attrs("purpose", "Смягчение белья", "volume", "1000", "form", "Жидкость")},
		{"Гель для сантехники, 750 мл", "chemicals", "chemicals", 269, 750, 100, 70, 280, attrs("purpose", "Очистка сантехники", "volume", "750", "form", "Гель")},
		{"Рис длиннозёрный, 900 г", "food", "dry", 139, 900, 180, 90, 250, attrs("ingredients", "Рис шлифованный", "weight", "900", "energy", "350")},
		{"Макароны пенне, 450 г", "food", "dry", 119, 450, 220, 100, 160, attrs("ingredients", "Мука из твёрдой пшеницы, вода", "weight", "450", "allergens", "Глютен")},
		{"Кофе зерновой, 250 г", "food", "dry", 649, 250, 130, 80, 220, attrs("ingredients", "Кофе арабика", "weight", "250")},
		{"Чай чёрный листовой, 100 г", "food", "dry", 249, 100, 100, 60, 150, attrs("ingredients", "Чай чёрный", "weight", "100")},
		{"Мёд цветочный, 500 г", "food", "dry", 499, 500, 100, 100, 150, attrs("ingredients", "Мёд натуральный", "weight", "500")},
		{"Печенье овсяное, 300 г", "food", "dry", 159, 300, 200, 150, 80, attrs("ingredients", "Овсяная и пшеничная мука, сахар, масло", "weight", "300", "allergens", "Глютен")},
		{"Йогурт натуральный, 150 г", "food", "chilled", 69, 150, 80, 80, 90, attrs("ingredients", "Молоко, закваска", "weight", "150", "allergens", "Молоко")},
		{"Сыр полутвёрдый, 200 г", "food", "chilled", 239, 200, 150, 100, 40, attrs("ingredients", "Молоко, закваска, соль", "weight", "200", "allergens", "Молоко")},
		{"Масло сливочное, 180 г", "food", "chilled", 229, 180, 120, 80, 40, attrs("ingredients", "Сливки пастеризованные", "weight", "180", "allergens", "Молоко")},
		{"Пельмени домашние, 800 г", "food", "frozen", 429, 800, 250, 180, 60, attrs("ingredients", "Мука, говядина, свинина, лук, соль", "weight", "800", "allergens", "Глютен")},
		{"Овощная смесь замороженная, 400 г", "food", "frozen", 189, 400, 220, 150, 50, attrs("ingredients", "Брокколи, морковь, цветная капуста", "weight", "400")},
		{"Мороженое пломбир, 450 г", "food", "frozen", 349, 450, 180, 120, 100, attrs("ingredients", "Молоко, сливки, сахар", "weight", "450", "allergens", "Молоко")},
		{"Наушники беспроводные Aero", "electronics", "dry", 2990, 60, 120, 100, 50, attrs("model", "Aero TWS-10", "warranty", "12", "contents", "Наушники, кейс, кабель USB-C")},
		{"Клавиатура беспроводная Compact", "electronics", "dry", 2190, 450, 400, 150, 50, attrs("model", "Compact K-80", "warranty", "12")},
		{"Мышь оптическая Silent", "electronics", "dry", 990, 90, 140, 90, 60, attrs("model", "Silent M-20", "warranty", "12")},
		{"Чайник электрический, 1,7 л", "electronics", "dry", 2490, 1100, 240, 200, 250, attrs("model", "Kettle E-17", "power", "2000", "voltage", "220", "warranty", "24")},
		{"Настольная LED-лампа", "electronics", "dry", 1890, 700, 400, 200, 100, attrs("model", "Light L-12", "power", "12", "voltage", "220", "warranty", "12")},
		{"Внешний аккумулятор, 10000 мА·ч", "electronics", "dry", 1990, 230, 180, 100, 40, attrs("model", "Power P-10", "warranty", "12")},
		{"Табурет деревянный", "furniture", "dry", 2490, 3500, 450, 450, 150, attrs("material", "Массив сосны", "color", "Натуральный", "assembly", "Требуется сборка", "max_load", "100")},
		{"Стол журнальный Loft", "furniture", "dry", 6990, 10000, 850, 550, 160, attrs("material", "ЛДСП, сталь", "color", "Дуб / чёрный", "assembly", "Требуется сборка")},
		{"Полка настенная, 60 см", "furniture", "dry", 1590, 2000, 650, 250, 80, attrs("material", "ЛДСП", "color", "Белый", "assembly", "Требуется сборка")},
		{"Тумба прикроватная", "furniture", "dry", 4490, 7500, 500, 450, 180, attrs("material", "ЛДСП", "color", "Дуб", "assembly", "Требуется сборка")},
		{"Шампунь увлажняющий, 400 мл", "cosmetics", "dry", 349, 400, 80, 60, 220, attrs("purpose", "Уход за волосами", "volume", "400")},
		{"Крем для рук, 75 мл", "cosmetics", "dry", 179, 75, 130, 60, 40, attrs("purpose", "Увлажнение кожи рук", "volume", "75", "skin_type", "Все типы")},
		{"Гель для душа, 250 мл", "cosmetics", "dry", 249, 250, 80, 60, 180, attrs("purpose", "Очищение кожи тела", "volume", "250")},
		{"Мицеллярная вода, 200 мл", "cosmetics", "dry", 329, 200, 70, 50, 170, attrs("purpose", "Снятие макияжа", "volume", "200", "skin_type", "Чувствительная")},
		{"Крем для лица, 50 мл", "cosmetics", "dry", 699, 50, 70, 70, 60, attrs("purpose", "Увлажнение кожи лица", "volume", "50", "skin_type", "Нормальная")},
		{"Блокнот A5 в клетку", "other", "dry", 249, 250, 220, 160, 25, attrs("material", "Бумага, картон", "color", "Зелёный", "purpose", "Записи")},
		{"Бутылка спортивная, 750 мл", "other", "dry", 599, 160, 90, 90, 260, attrs("material", "Тритан", "color", "Синий", "purpose", "Питьевая вода")},
		{"Коврик для йоги, 6 мм", "other", "dry", 1290, 900, 650, 160, 160, attrs("material", "TPE", "color", "Фиолетовый", "purpose", "Фитнес и йога")},
		{"Контейнер для хранения, 5 л", "other", "dry", 399, 350, 300, 220, 150, attrs("material", "Полипропилен", "color", "Прозрачный", "purpose", "Хранение вещей")},
	}
}

// A neutral category illustration generated from simple shapes.
func cover(n int, category string) string {
	img := image.NewRGBA(image.Rect(0, 0, 480, 360))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{244, 247, 242, 255}), image.Point{}, draw.Src)
	paint := color.RGBA{uint8(50 + n*13%120), uint8(100 + n*17%100), uint8(90 + n*19%130), 255}
	rect := func(x, y, w, h int, c color.Color) {
		draw.Draw(img, image.Rect(x, y, x+w, y+h), image.NewUniform(c), image.Point{}, draw.Src)
	}
	switch category {
	case "clothing":
		rect(160, 95, 160, 170, paint)
		rect(110, 95, 60, 75, paint)
		rect(310, 95, 60, 75, paint)
		rect(205, 95, 70, 25, color.RGBA{244, 247, 242, 255})
	case "shoes":
		rect(100, 190, 280, 65, paint)
		rect(100, 140, 90, 65, paint)
		rect(95, 255, 290, 15, color.RGBA{45, 65, 60, 255})
	case "chemicals", "cosmetics":
		rect(180, 125, 120, 150, paint)
		rect(200, 95, 80, 40, paint)
		rect(205, 80, 70, 20, color.RGBA{45, 65, 60, 255})
		rect(195, 170, 90, 55, color.White)
	case "electronics":
		rect(125, 100, 230, 150, paint)
		rect(140, 115, 200, 115, color.RGBA{210, 225, 218, 255})
		rect(220, 250, 40, 35, paint)
		rect(180, 280, 120, 10, paint)
	case "furniture":
		rect(110, 130, 260, 35, paint)
		rect(130, 165, 25, 120, paint)
		rect(325, 165, 25, 120, paint)
	default:
		rect(150, 95, 180, 180, paint)
		rect(225, 95, 30, 180, color.RGBA{221, 230, 198, 255})
	}
	var b bytes.Buffer
	if e := png.Encode(&b, img); e != nil {
		panic(e)
	}
	return base64.StdEncoding.EncodeToString(b.Bytes())
}
func ptr(v float64) *float64 { return &v }

var layoutOnly = flag.Bool("layout-only", false, "Expand demo warehouse cells without changing products or receipts")

func main() {
	flag.Parse()
	if e := run(); e != nil {
		log.Fatal(e)
	}
}
func run() error {
	ctx := context.Background()
	zlog.InitConsole()
	db, e := repository.NewPostgresDB(ctx, config.Load().DatabaseDSN)
	if e != nil {
		return fmt.Errorf("database unavailable (check environment)")
	}
	defer db.Master.Close()
	lock, e := db.Master.Conn(ctx)
	if e != nil {
		return e
	}
	defer lock.Close()
	if _, e = lock.ExecContext(ctx, `SELECT pg_advisory_lock(71837002)`); e != nil {
		return e
	}
	defer lock.ExecContext(ctx, `SELECT pg_advisory_unlock(71837002)`)
	repo := repository.NewRepository(db, zlog.Logger)
	svc := service.NewService(repo)
	setup := func(kind, code string, v any) (int, error) {
		var id int
		table := map[string]string{"warehouses": "wms_warehouses", "partners": "wms_partners"}[kind]
		err := db.Master.QueryRowContext(ctx, `SELECT id FROM `+table+` WHERE code=$1`, code).Scan(&id)
		if err == nil {
			return id, nil
		}
		if err != sql.ErrNoRows {
			return 0, err
		}
		raw, _ := json.Marshal(v)
		return svc.WMS.SaveConfiguration(ctx, kind, 0, raw, actor)
	}
	supplier, e := setup("partners", prefix+"-SUP", model.Partner{Facility: model.Facility{Code: prefix + "-SUP", Name: "ООО «РегионСнаб Логистика»", Address: "", Active: true}, Kind: "supplier"})
	if e != nil {
		return e
	}
	seller, err := setup("partners", prefix+"-SELL", model.Partner{Facility: model.Facility{Code: prefix + "-SELL", Name: "ООО «Региональная торговая компания»", Active: true}, Kind: "seller"})
	if err != nil {
		return err
	}

	for _, seller := range []model.Partner{
		{Facility: model.Facility{Code: "DEMO-SELLER-01", Name: "ООО «Лист и Лён»", Address: "Иваново", Active: true}, Kind: "seller", Contact: ""},
		{Facility: model.Facility{Code: "DEMO-SELLER-02", Name: "ИП Соколова Марина Андреевна", Address: "Казань", Active: true}, Kind: "seller", Contact: ""},
		{Facility: model.Facility{Code: "DEMO-SELLER-03", Name: "ООО «Чистая Формула»", Address: "Нижний Новгород", Active: true}, Kind: "seller", Contact: ""},
		{Facility: model.Facility{Code: "DEMO-SELLER-04", Name: "ООО «Кухня и Дом»", Address: "Самара", Active: true}, Kind: "seller", Contact: ""},
		{Facility: model.Facility{Code: "DEMO-SELLER-05", Name: "ИП Лебедев Артём Сергеевич", Address: "Екатеринбург", Active: true}, Kind: "seller", Contact: ""},
		{Facility: model.Facility{Code: "DEMO-SELLER-06", Name: "ООО «ТехноПричал»", Address: "Новосибирск", Active: true}, Kind: "seller", Contact: ""},
		{Facility: model.Facility{Code: "DEMO-SELLER-07", Name: "ООО «Мягкая Линия»", Address: "Пермь", Active: true}, Kind: "seller", Contact: ""},
		{Facility: model.Facility{Code: "DEMO-SELLER-08", Name: "ИП Орлова Полина Викторовна", Address: "Краснодар", Active: true}, Kind: "seller", Contact: ""},
		{Facility: model.Facility{Code: "DEMO-SELLER-09", Name: "ООО «Зерно и Ягода»", Address: "Воронеж", Active: true}, Kind: "seller", Contact: ""},
		{Facility: model.Facility{Code: "DEMO-SELLER-10", Name: "ООО «Северный Гардероб»", Address: "Санкт-Петербург", Active: true}, Kind: "seller", Contact: ""},
	} {
		if _, err := setup("partners", seller.Code, seller); err != nil {
			return err
		}
	}

	for n, name := range []string{"ООО «ТекстильОпт Поставка»", "ООО «ПродРесурс Опт»", "ООО «ЧистоСнаб»", "ООО «ДомТех Комплект»"} {
		if _, err := setup("partners", fmt.Sprintf("%s-SUP-%d", prefix, n+2), model.Partner{Facility: model.Facility{Code: fmt.Sprintf("%s-SUP-%d", prefix, n+2), Name: name, Active: true}, Kind: "supplier"}); err != nil {
			return err
		}
	}
	for _, pickup := range []model.Partner{
		{Facility: model.Facility{Code: "DEMO-PVZ-1-1", Name: "ПВЗ Москва — Тверской", City: "Москва", Address: "Москва, Тверской район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-1-2", Name: "ПВЗ Москва — Басманный", City: "Москва", Address: "Москва, Басманный район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-1-3", Name: "ПВЗ Москва — Пресненский", City: "Москва", Address: "Москва, Пресненский район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-2-1", Name: "ПВЗ Казань — Авиастроительный", City: "Казань", Address: "Казань, Авиастроительный район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-2-2", Name: "ПВЗ Казань — Вахитовский", City: "Казань", Address: "Казань, Вахитовский район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-2-3", Name: "ПВЗ Казань — Кировский", City: "Казань", Address: "Казань, Кировский район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-2-4", Name: "ПВЗ Казань — Московский", City: "Казань", Address: "Казань, Московский район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-2-5", Name: "ПВЗ Казань — Ново-Савиновский", City: "Казань", Address: "Казань, Ново-Савиновский район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-2-6", Name: "ПВЗ Казань — Приволжский", City: "Казань", Address: "Казань, Приволжский район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-2-7", Name: "ПВЗ Казань — Советский", City: "Казань", Address: "Казань, Советский район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-3-1", Name: "ПВЗ Санкт-Петербург — Центральный", City: "Санкт-Петербург", Address: "Санкт-Петербург, Центральный район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-3-2", Name: "ПВЗ Санкт-Петербург — Московский", City: "Санкт-Петербург", Address: "Санкт-Петербург, Московский район", Active: true}, Kind: "pickup"},
		{Facility: model.Facility{Code: "DEMO-PVZ-3-3", Name: "ПВЗ Санкт-Петербург — Приморский", City: "Санкт-Петербург", Address: "Санкт-Петербург, Приморский район", Active: true}, Kind: "pickup"},
	} {
		if _, err := setup("partners", pickup.Code, pickup); err != nil {
			return err
		}
	}

	type zoneDef struct {
		code, name, purpose, climate string
		cats                         []string
	}
	defs := []zoneDef{{"DRY", "Непродовольственные товары", "storage", "dry", []string{"clothing", "shoes", "electronics", "furniture", "cosmetics", "other"}}, {"FOOD", "Бакалея", "storage", "dry", []string{"food"}}, {"COLD", "Холодильная зона", "storage", "chilled", []string{"food"}}, {"FROZEN", "Морозильная зона", "storage", "frozen", []string{"food"}}, {"CHEM", "Бытовая химия", "storage", "chemicals", []string{"chemicals"}}, {"RECV", "Приёмка", "receiving", "dry", nil}, {"SHIP", "Отгрузка", "shipping", "dry", nil}, {"QC-DRY", "Карантин: сухое хранение", "quarantine", "dry", nil}, {"QC-COLD", "Карантин: холодильник", "quarantine", "chilled", nil}, {"QC-FROZEN", "Карантин: морозильник", "quarantine", "frozen", nil}, {"QC-CHEM", "Карантин: бытовая химия", "quarantine", "chemicals", nil}}
	existingStructure, err := svc.WMS.Structure(ctx)
	if err != nil {
		return err
	}
	warehouses := []int{}
	cells := map[string][]int{}
	for n, name := range []string{"Москва — Центральный", "Казань — Региональный", "Санкт-Петербург — Северный"} {
		code := fmt.Sprintf("%s-WH-%d", prefix, n+1)
		wh, err := setup("warehouses", code, model.Facility{Code: code, Name: name, City: []string{"Москва", "Казань", "Санкт-Петербург"}[n], Address: "", Active: true})
		if err != nil {
			return err
		}
		warehouses = append(warehouses, wh)
		for _, def := range defs {
			var zid int
			err = db.Master.QueryRowContext(ctx, `SELECT id FROM wms_zones WHERE warehouse_id=$1 AND code=$2`, wh, def.code).Scan(&zid)
			if err == sql.ErrNoRows {
				z := model.Zone{WarehouseID: wh, Code: def.code, Name: def.name, Purpose: def.purpose, Climate: def.climate, Categories: def.cats, Active: true}
				if def.climate == "chilled" {
					z.TemperatureMin = ptr(2)
					z.TemperatureMax = ptr(4)
				}
				if def.climate == "frozen" {
					z.TemperatureMin = ptr(-22)
					z.TemperatureMax = ptr(-18)
				}
				raw, _ := json.Marshal(z)
				zid, err = svc.WMS.SaveConfiguration(ctx, "zones", 0, raw, actor)
			}
			if err != nil {
				return err
			}
			if def.purpose == "receiving" || def.purpose == "shipping" {
				for _, z := range existingStructure.Zones {
					if z.ID == zid && (z.Name == "Приёмка сухих товаров" || z.Name == "Отгрузка сухих товаров") {
						z.Name = def.name
						raw, _ := json.Marshal(z)
						if _, err = svc.WMS.SaveConfiguration(ctx, "zones", zid, raw, actor); err != nil {
							return err
						}
					}
				}
				for k, climate := range []string{"chilled", "frozen", "chemicals"} {
					for tier := 1; tier <= 2; tier++ {
						for pos := 1; pos <= 10; pos++ {
							var cid int
							err = db.Master.QueryRowContext(ctx, `SELECT id FROM wms_cells WHERE zone_id=$1 AND rack=$2 AND tier=$3 AND position=$4`, zid, 10+k, tier, pos).Scan(&cid)
							if err == nil {
								continue
							}
							if err != sql.ErrNoRows {
								return err
							}
							cell := model.Cell{ZoneID: zid, Code: fmt.Sprintf("%s-%02d-%02d-%02d", def.code, 10+k, tier, pos), Rack: 10 + k, Tier: tier, Position: pos, LengthMM: 1500, WidthMM: 1000, HeightMM: 1000, MaxWeightG: 30000, MaxUnits: 20, Climate: climate}
							if climate == "chilled" {
								cell.TemperatureMin = ptr(2)
								cell.TemperatureMax = ptr(4)
							}
							if climate == "frozen" {
								cell.TemperatureMin = ptr(-22)
								cell.TemperatureMax = ptr(-18)
							}
							raw, _ := json.Marshal(cell)
							if _, err = svc.WMS.SaveConfiguration(ctx, "cells", 0, raw, actor); err != nil {
								return err
							}
						}
					}
				}
			}
			for _, address := range demoLayout(def.code, n) {
				cc := fmt.Sprintf("%s-%02d-%02d-%02d", def.code, address[0], address[1], address[2])
				var cid int
				err = db.Master.QueryRowContext(ctx, `SELECT id FROM wms_cells WHERE zone_id=$1 AND rack=$2 AND tier=$3 AND position=$4`, zid, address[0], address[1], address[2]).Scan(&cid)
				if err == sql.ErrNoRows {
					c := model.Cell{ZoneID: zid, Code: cc, Rack: address[0], Tier: address[1], Position: address[2], LengthMM: 1500, WidthMM: 1000, HeightMM: 1000, MaxWeightG: 30000, MaxUnits: 20}
					raw, _ := json.Marshal(c)
					cid, err = svc.WMS.SaveConfiguration(ctx, "cells", 0, raw, actor)
				}
				if err != nil {
					return err
				}
				key := fmt.Sprintf("%d/%s", wh, def.code)
				cells[key] = append(cells[key], cid)
			}
		}
	}
	if *layoutOnly {
		fmt.Println("Warehouse layouts expanded. Existing cells, products and stock were preserved.")
		return nil
	}
	products := []model.Item{}
	for n, ex := range examples() {
		vendor := fmt.Sprintf("%s-P%03d", prefix, n+1)
		var id int
		e = db.Master.QueryRowContext(ctx, `SELECT id FROM items WHERE details->>'vendor_code'=$1`, vendor).Scan(&id)
		if e == sql.ErrNoRows {
			d := model.ProductDetails{Brand: "Без бренда", Manufacturer: "", Country: "Россия", VendorCode: vendor, GroupCode: prefix + "-" + ex.category, Unit: "piece", PackageLengthMM: ex.l, PackageWidthMM: ex.w, PackageHeightMM: ex.h, GrossWeightG: ex.grams + 100, UnitsPerBox: 6, StorageZone: ex.climate, Stackable: true, StorageNotes: ""}
			if ex.category == "food" {
				d.BatchTracking = true
				d.ShelfLifeDays = 180
				if ex.climate == "chilled" {
					d.ShelfLifeDays = 30
					d.TemperatureMin = ptr(0)
					d.TemperatureMax = ptr(6)
				}
				if ex.climate == "frozen" {
					d.TemperatureMin = ptr(-25)
					d.TemperatureMax = ptr(-18)
				}
			}
			if ex.category == "electronics" {
				d.SerialTracking = true
				d.Fragile = true
			}
			if ex.category == "furniture" {
				d.UnitsPerBox = 1
			}
			if ex.category == "chemicals" {
				d.BatchTracking = true
			}
			if ex.category == "cosmetics" {
				d.BatchTracking = true
				d.ShelfLifeDays = 730
			}
			i := model.Item{Name: ex.name, Category: ex.category, Status: "active", Description: ex.name, Price: ex.price, WeightG: ex.grams, LengthMM: ex.l - 10, WidthMM: ex.w - 10, HeightMM: ex.h - 10, Details: d, Characteristics: ex.attrs, Images: []model.ProductImage{{Data: cover(n+1, ex.category)}}}
			id, _, e = svc.CreateItem(ctx, i, actor)
		}
		if e != nil {
			return fmt.Errorf("product %d: %w", n+1, e)
		}
		i, err := svc.GetItem(ctx, id)
		if err != nil {
			return err
		}
		products = append(products, *i)
	}
	for wi, wh := range warehouses {
		for _, zone := range []string{"DRY", "FOOD", "COLD", "FROZEN", "CHEM"} {
			ref := fmt.Sprintf("%s-RECEIPT-%d-%s", prefix, wi+1, zone)
			var docID int
			e = db.Master.QueryRowContext(ctx, `SELECT id FROM wms_documents WHERE reference=$1 AND created_by=$2 ORDER BY id LIMIT 1`, ref, actor).Scan(&docID)
			if e == sql.ErrNoRows {
				d := model.WMSDocument{Kind: "receipt", OwnerID: seller, ToWarehouseID: wh, PartnerID: supplier, Reference: ref, Reason: "Начальное поступление"}
				for n, i := range products {
					target := "DRY"
					switch i.Details.StorageZone {
					case "chilled":
						target = "COLD"
					case "frozen":
						target = "FROZEN"
					case "chemicals":
						target = "CHEM"
					default:
						if i.Category == "food" {
							target = "FOOD"
						}
					}
					if target != zone {
						continue
					}
					lot := fmt.Sprintf("DEMO-LOT-%03d", n+1)
					made, expiry := "", ""
					if i.Details.ShelfLifeDays > 0 {
						date := i.CreatedAt.UTC().AddDate(0, 0, -3)
						made = date.Format("2006-01-02")
						expiry = date.AddDate(0, 0, i.Details.ShelfLifeDays).Format("2006-01-02")
					}
					count := 1
					qty := 5 + (n+wi*3)%11
					if i.Category == "furniture" {
						qty = 2
					}
					if i.Details.SerialTracking {
						count = 3
						qty = 1
					}
					for k := 0; k < count; k++ {
						serial := ""
						if i.Details.SerialTracking {
							serial = fmt.Sprintf("DEMO-SN-%03d-%d-%d", n+1, wi+1, k+1)
						}
						cs := cells[fmt.Sprintf("%d/%s", wh, zone)]
						d.Lines = append(d.Lines, model.WMSLine{ItemID: i.ID, Quantity: qty, ToCellID: cs[n%len(cs)], Condition: "good", LotNumber: lot, Serial: serial, ManufacturedOn: made, ExpiresOn: expiry})
					}
				}
				saved, err := svc.WMS.SaveDocument(ctx, d, actor)
				if err != nil {
					return err
				}
				docID = saved.ID
			} else if e != nil {
				return e
			}
			d, err := svc.WMS.Document(ctx, docID)
			if err != nil {
				return err
			}
			if d.Status == "draft" {
				_, err = svc.WMS.Act(ctx, docID, "post", model.WMSAction{Version: d.Version, RequestKey: ref + "-post"}, actor, "admin")
				if err != nil {
					return fmt.Errorf("receipt %s: %w", ref, err)
				}
			}
		}
	}
	fmt.Println("Demo dataset ready: 3 warehouses, 33 zones, expanded multi-tier cells, 50 products, 15 receipts, 1 supplier and 2 pickup points.")
	fmt.Println("Existing sample records are reused; completed receipts are never posted again.")
	return nil
}
