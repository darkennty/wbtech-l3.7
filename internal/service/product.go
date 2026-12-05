package service

import (
	"bytes"
	"encoding/base64"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"WBTech_L3.7/internal/model"
	_ "golang.org/x/image/webp"
)

func attr(key, label, kind string, required bool, options ...string) model.Attribute {
	return model.Attribute{Key: key, Label: label, Type: kind, Required: required, Options: options}
}
func ProductCategories() []model.Category {
	return []model.Category{
		{ID: "clothing", Name: "Одежда", Attributes: []model.Attribute{
			attr("size", "Размер", "text", true),
			attr("color", "Цвет", "text", true),
			attr("material", "Состав материала", "text", true),
			attr("gender", "Для кого", "select", false, "Женщины", "Мужчины", "Унисекс", "Дети"),
			attr("season", "Сезон", "select", false, "Всесезонный", "Лето", "Зима", "Демисезон"),
			attr("care", "Рекомендации по уходу", "text", false),
			attr("fit", "Посадка / силуэт", "text", false),
			attr("contents", "Комплектность", "text", false),
		}},
		{ID: "shoes", Name: "Обувь", Attributes: []model.Attribute{
			attr("size", "Размер и размерная система (например, 38 EU)", "text", true),
			attr("color", "Цвет", "text", true),
			attr("material", "Материал верха", "text", true),
			attr("lining", "Материал подкладки", "text", false),
			attr("sole", "Материал подошвы", "text", false),
			numericAttr("insole_mm", "Длина стельки, мм", 0.001, 0.001),
			attr("season", "Сезон", "select", false, "Всесезонный", "Лето", "Зима", "Демисезон"),
			attr("fastening", "Тип застёжки", "text", false),
		}},
		{ID: "chemicals", Name: "Бытовая химия", Attributes: []model.Attribute{
			attr("purpose", "Назначение", "text", true),
			attr("form", "Форма выпуска", "select", false, "Жидкость", "Гель", "Порошок", "Таблетки", "Аэрозоль", "Капсулы", "Гранулы", "Паста", "Блок", "Салфетки", "Другое"),
			numericAttr("volume", "Объём содержимого, мл", 0.001, 0.001),
			numericAttr("weight", "Масса содержимого, г", 0.001, 0.001),
			numericAttr("count", "Количество таблеток / капсул / штук в упаковке", 1, 1),
			attr("dosage", "Дозировка / расход на применение", "text", false),
			attr("compatibility", "Совместимость / поверхности", "text", false),
			attr("hazard_class", "Класс опасности по маркировке", "text", false),
			attr("ingredients", "Состав", "text", false),
			attr("precautions", "Меры предосторожности по маркировке", "text", false),
		}},
		{ID: "food", Name: "Продукты питания", Attributes: []model.Attribute{
			attr("ingredients", "Состав по маркировке", "text", false),
			numericAttr("weight", "Масса содержимого, г", 0.001, 0.001),
			numericAttr("volume", "Объём содержимого, мл", 0.001, 0.001),
			numericAttr("count", "Количество порций / штук в упаковке", 1, 1),
			attr("allergens", "Аллергены по маркировке", "text", false),
			numericAttr("energy", "Энергетическая ценность, ккал/100 г или 100 мл", 0, 0.001),
			numericAttr("protein", "Белки, г/100 г или 100 мл", 0, 0.001),
			numericAttr("fat", "Жиры, г/100 г или 100 мл", 0, 0.001),
			numericAttr("carbohydrates", "Углеводы, г/100 г или 100 мл", 0, 0.001),
			attr("storage", "Хранение после вскрытия", "text", false),
			attr("shelf_life", "Срок годности по маркировке", "text", false),
		}},
		{ID: "electronics", Name: "Электроника", Attributes: []model.Attribute{
			attr("model", "Модель / совместимый тип устройства", "text", false),
			attr("brand", "Бренд на маркировке (если отличается)", "text", false),
			numericAttr("power", "Потребляемая мощность, Вт", 0.001, 0.001),
			numericAttr("voltage", "Напряжение питания, В", 0.001, 0.001),
			attr("supply", "Источник питания", "text", false),
			attr("interfaces", "Разъёмы / интерфейсы", "text", false),
			attr("compatibility", "Совместимость", "text", false),
			attr("battery", "Тип и ёмкость аккумулятора", "text", false),
			numericAttr("warranty", "Гарантия, месяцев", 0, 1),
			attr("contents", "Комплектация", "text", false),
		}},
		{ID: "furniture", Name: "Мебель", Attributes: []model.Attribute{
			attr("material", "Материал", "text", true),
			attr("color", "Цвет", "text", true),
			numericAttr("max_load", "Допустимая нагрузка, кг", 0.001, 0.001),
			attr("assembly", "Сборка", "select", false, "В сборе", "Требуется сборка"),
			numericAttr("parts_count", "Количество грузовых мест", 1, 1),
			attr("contents", "Комплектность / состав грузовых мест", "text", false),
			attr("mounting", "Тип установки / крепления", "text", false),
			attr("upholstery", "Материал обивки", "text", false),
		}},
		{ID: "cosmetics", Name: "Косметика", Attributes: []model.Attribute{
			attr("purpose", "Назначение", "text", true),
			attr("form", "Форма выпуска", "select", false, "Жидкость", "Гель", "Крем", "Порошок", "Спрей", "Стик", "Мыло", "Маска", "Салфетки", "Другое"),
			numericAttr("volume", "Объём содержимого, мл", 0.001, 0.001),
			numericAttr("weight", "Масса содержимого, г", 0.001, 0.001),
			numericAttr("count", "Количество штук в упаковке", 1, 1),
			attr("ingredients", "Состав INCI / по маркировке", "text", false),
			attr("skin_type", "Тип кожи / волос", "text", false),
			attr("shade", "Оттенок / тон", "text", false),
			numericAttr("after_opening", "Срок использования после вскрытия, месяцев", 0, 1),
			attr("precautions", "Меры предосторожности", "text", false),
		}},
		{ID: "other", Name: "Прочие товары", Attributes: []model.Attribute{
			attr("purpose", "Назначение / тип товара", "text", false),
			attr("material", "Материал", "text", false),
			attr("color", "Цвет", "text", false),
			attr("model", "Модель", "text", false),
			numericAttr("count", "Количество штук в упаковке", 1, 1),
			attr("contents", "Комплектность", "text", false),
			attr("compatibility", "Совместимость", "text", false),
		}},
	}
}

func numericAttr(key, label string, min, step float64) model.Attribute {
	a := attr(key, label, "number", false)
	a.Min = min
	a.Step = step
	return a
}

var barcodePattern = regexp.MustCompile(`^[0-9]{8,14}$`)

func validBarcode(s string) bool {
	if !barcodePattern.MatchString(s) || !slices.Contains([]int{8, 12, 13, 14}, len(s)) {
		return false
	}
	sum := 0
	weight := 3
	for n := len(s) - 2; n >= 0; n-- {
		sum += int(s[n]-'0') * weight
		weight = 4 - weight
	}
	return (10-sum%10)%10 == int(s[len(s)-1]-'0')
}
func validateProduct(i *model.Item) error {
	f := map[string]string{}
	i.Name = strings.TrimSpace(i.Name)
	i.Description = strings.TrimSpace(i.Description)
	i.Barcode = strings.TrimSpace(i.Barcode)
	if i.Status == "" {
		i.Status = "draft"
	}
	if i.Category == "" {
		i.Category = "other"
	}
	if !slices.Contains([]string{"draft", "active", "archived"}, i.Status) {
		f["status"] = "Выберите статус карточки."
	}
	if utf8.RuneCountInString(i.Name) < 2 || utf8.RuneCountInString(i.Name) > 255 {
		f["name"] = "Название должно содержать от 2 до 255 символов."
	}
	if utf8.RuneCountInString(i.Description) > 5000 {
		f["description"] = "Описание — до 5000 символов."
	}
	if i.Barcode != "" && !validBarcode(i.Barcode) {
		f["barcode"] = "Введите корректный GTIN/EAN/UPC: 8, 12, 13 или 14 цифр с контрольной цифрой."
	}
	if math.IsNaN(i.Price) || math.IsInf(i.Price, 0) || i.Price < 0 || i.Price > 9999999999.99 || math.Abs(i.Price*100-math.Round(i.Price*100)) > 0.0001 {
		f["price"] = "Цена: от 0 до 9 999 999 999,99 ₽, не более двух знаков после запятой."
	}
	if i.Quantity < 0 || i.Quantity > 2147483647 {
		f["quantity"] = "Количество должно быть целым неотрицательным числом."
	}
	d := &i.Details
	if d.SellerID < 0 {
		f["seller_id"] = "Выберите продавца из списка."
	}
	d.Brand = strings.TrimSpace(d.Brand)
	d.Manufacturer = strings.TrimSpace(d.Manufacturer)
	d.Country = strings.TrimSpace(d.Country)
	d.VendorCode = strings.TrimSpace(d.VendorCode)
	d.GroupCode = strings.TrimSpace(d.GroupCode)
	d.StorageNotes = strings.TrimSpace(d.StorageNotes)
	for key, v := range map[string]string{"brand": d.Brand, "manufacturer": d.Manufacturer, "country": d.Country, "vendor_code": d.VendorCode, "group_code": d.GroupCode} {
		if utf8.RuneCountInString(v) > 120 {
			f[key] = "Не более 120 символов."
		}
	}
	if d.Unit == "" {
		d.Unit = "piece"
	}
	if !slices.Contains([]string{"piece", "pack", "set"}, d.Unit) {
		f["unit"] = "Выберите единицу учёта."
	}
	if d.StorageZone == "" {
		d.StorageZone = "dry"
	}
	if !slices.Contains([]string{"dry", "chilled", "frozen", "chemicals"}, d.StorageZone) {
		f["storage_zone"] = "Выберите зону хранения."
	}
	if d.UnitsPerBox == 0 {
		d.UnitsPerBox = 1
	}
	if d.UnitsPerBox < 1 || d.UnitsPerBox > 100000 {
		f["units_per_box"] = "От 1 до 100 000 единиц в коробе."
	}
	if d.ShelfLifeDays < 0 || d.ShelfLifeDays > 36500 {
		f["shelf_life_days"] = "От 0 до 36 500 дней."
	}
	if utf8.RuneCountInString(d.StorageNotes) > 1000 {
		f["storage_notes"] = "Не более 1000 символов."
	}
	for key, v := range map[string]int{"length_mm": i.LengthMM, "width_mm": i.WidthMM, "height_mm": i.HeightMM, "package_length_mm": d.PackageLengthMM, "package_width_mm": d.PackageWidthMM, "package_height_mm": d.PackageHeightMM} {
		if v < 0 || v > 100000 {
			f[key] = "Размер: от 0 до 100 000 мм."
		}
	}
	for key, v := range map[string]int{"weight_g": i.WeightG, "gross_weight_g": d.GrossWeightG} {
		if v < 0 || v > 100000000 {
			f[key] = "Вес: от 0 до 100 000 000 г."
		}
	}
	if d.GrossWeightG > 0 && d.GrossWeightG < i.WeightG {
		f["gross_weight_g"] = "Вес с упаковкой не может быть меньше веса товара."
	}
	for key, v := range map[string]*float64{"temperature_min": d.TemperatureMin, "temperature_max": d.TemperatureMax} {
		if v != nil && (math.IsNaN(*v) || math.IsInf(*v, 0) || *v < -100 || *v > 100) {
			f[key] = "Температура: от −100 до +100 °C."
		}
	}
	if (d.TemperatureMin == nil) != (d.TemperatureMax == nil) {
		f["temperature_min"] = "Укажите обе границы температурного диапазона."
	}
	if d.TemperatureMin != nil && d.TemperatureMax != nil && *d.TemperatureMin > *d.TemperatureMax {
		f["temperature_max"] = "Максимум должен быть не ниже минимума."
	}
	var category *model.Category
	for _, c := range ProductCategories() {
		if c.ID == i.Category {
			cc := c
			category = &cc
		}
	}
	if category == nil {
		f["category"] = "Выберите категорию из списка."
	} else {
		allowed := map[string]bool{}
		if i.Characteristics == nil {
			i.Characteristics = map[string]string{}
		}
		for _, a := range category.Attributes {
			allowed[a.Key] = true
			v := strings.TrimSpace(i.Characteristics[a.Key])
			if v == "" {
				delete(i.Characteristics, a.Key)
			} else {
				i.Characteristics[a.Key] = v
			}
			k := "attr_" + a.Key
			if utf8.RuneCountInString(v) > 1000 {
				f[k] = "Не более 1000 символов."
			}
			if v != "" && a.Type == "number" {
				n, e := strconv.ParseFloat(v, 64)
				if e != nil || math.IsNaN(n) || math.IsInf(n, 0) || n < a.Min || n > 100000000 || (a.Step == 1 && math.Trunc(n) != n) {
					f[k] = "Укажите допустимое число в единицах поля; количество и месяцы — целые числа."
				}
			}
			if v != "" && a.Type == "select" && !slices.Contains(a.Options, v) {
				f[k] = "Выберите значение из списка."
			}
			if i.Status == "active" && a.Required && v == "" {
				f[k] = "Заполните характеристику перед активацией."
			}
		}
		for k, v := range i.Characteristics {
			if !allowed[k] && v != "" {
				f["category"] = "Характеристики не соответствуют выбранной категории."
			}
		}
	}
	if len(i.Images) > 6 {
		f["images"] = "Не более 6 фотографий."
	}
	seen := map[string]bool{}
	total := 0
	for n := range i.Images {
		im := &i.Images[n]
		if im.ID != "" {
			if seen[im.ID] || im.Data != "" {
				f["images"] = "Фотографии не должны повторяться."
			}
			seen[im.ID] = true
			continue
		}
		data := im.Data
		if strings.HasPrefix(data, "data:") {
			parts := strings.SplitN(data, ",", 2)
			if len(parts) == 2 {
				data = parts[1]
			}
		}
		raw, e := base64.StdEncoding.DecodeString(data)
		total += len(raw)
		if e != nil || len(raw) == 0 || len(raw) > 5<<20 {
			f["images"] = "Каждая фотография — JPEG, PNG или WebP до 5 МБ."
			continue
		}
		mime := http.DetectContentType(raw)
		cfg, _, e := image.DecodeConfig(bytes.NewReader(raw))
		if !slices.Contains([]string{"image/jpeg", "image/png", "image/webp"}, mime) || e != nil || cfg.Width < 1 || cfg.Height < 1 || int64(cfg.Width)*int64(cfg.Height) > 40000000 {
			f["images"] = "Файл должен быть изображением JPEG, PNG или WebP до 40 мегапикселей."
			continue
		}
		im.Bytes = raw
		im.Mime = mime
		im.Data = ""
	}
	if total > 20<<20 {
		f["images"] = "Общий размер новых фотографий — до 20 МБ."
	}
	if i.Status == "active" {
		for k, v := range map[string]string{"description": i.Description, "brand": d.Brand} {
			if strings.TrimSpace(v) == "" {
				f[k] = "Заполните перед активацией карточки."
			}
		}
		if len(i.Images) == 0 {
			f["images"] = "Добавьте хотя бы одну фотографию перед активацией."
		}
		if i.Price <= 0 {
			f["price"] = "Укажите цену больше нуля перед активацией."
		}
		for k, v := range map[string]int{"package_length_mm": d.PackageLengthMM, "package_width_mm": d.PackageWidthMM, "package_height_mm": d.PackageHeightMM, "gross_weight_g": d.GrossWeightG} {
			if v == 0 {
				f[k] = "Укажите логистические габариты и вес перед активацией."
			}
		}
		if i.Category == "food" && (d.ShelfLifeDays == 0 || !d.BatchTracking) {
			f["shelf_life_days"] = "Для продуктов укажите срок годности и включите учёт партий."
		}
		if i.Category == "chemicals" && d.StorageZone != "chemicals" {
			f["storage_zone"] = "Для бытовой химии выберите отдельную зону хранения."
		}
		if i.Category == "food" && d.StorageZone == "chemicals" {
			f["storage_zone"] = "Продукты питания нельзя хранить в зоне бытовой химии."
		}
		if slices.Contains([]string{"chilled", "frozen"}, d.StorageZone) && d.TemperatureMin == nil {
			f["temperature_min"] = "Укажите температурный диапазон."
		}
		if d.StorageZone == "frozen" && d.TemperatureMax != nil && *d.TemperatureMax > 0 {
			f["temperature_max"] = "Для морозильной зоны максимум не должен превышать 0 °C."
		}
	}
	if len(f) > 0 {
		return &ValidationError{Fields: f}
	}
	return nil
}
