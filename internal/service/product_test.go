package service

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	"image/png"
	"testing"

	"WBTech_L3.7/internal/model"
)

func productFixture() model.Item {
	var b bytes.Buffer
	_ = png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 2, 2)))
	return model.Item{Name: "Футболка", Description: "Хлопковая футболка", Category: "clothing", Status: "active", Price: 1990,
		Characteristics: map[string]string{"size": "M", "color": "Зелёный", "material": "Хлопок"},
		Images:          []model.ProductImage{{Data: base64.StdEncoding.EncodeToString(b.Bytes())}},
		Details:         model.ProductDetails{Brand: "Тест", PackageLengthMM: 300, PackageWidthMM: 200, PackageHeightMM: 20, GrossWeightG: 250}}
}

func TestProductValidation(t *testing.T) {
	for _, tc := range []struct {
		name, field string
		change      func(*model.Item)
	}{
		{"complete active card", "", func(i *model.Item) {}},
		{"minimal draft", "", func(i *model.Item) { *i = model.Item{Name: "Черновик"} }},
		{"category attributes", "attr_size", func(i *model.Item) { delete(i.Characteristics, "size") }},
		{"foreign attributes", "category", func(i *model.Item) { i.Characteristics["voltage"] = "220" }},
		{"enum value", "attr_gender", func(i *model.Item) { i.Characteristics["gender"] = "Invalid" }},
		{"image required", "images", func(i *model.Item) { i.Images = nil }},
		{"fake image", "images", func(i *model.Item) { i.Images[0].Data = base64.StdEncoding.EncodeToString([]byte("not an image")) }},
		{"duplicate image", "images", func(i *model.Item) { i.Images = []model.ProductImage{{ID: "same"}, {ID: "same"}} }},
		{"gross versus net", "gross_weight_g", func(i *model.Item) { i.WeightG = 500 }},
		{"price precision", "price", func(i *model.Item) { i.Price = 12.345 }},
		{"barcode checksum", "barcode", func(i *model.Item) { i.Barcode = "4006381333932" }},
		{"food needs lots", "shelf_life_days", func(i *model.Item) {
			i.Category = "food"
			i.Characteristics = map[string]string{"ingredients": "Вода", "weight": "500"}
		}},
		{"chemical storage", "storage_zone", func(i *model.Item) {
			i.Category = "chemicals"
			i.Characteristics = map[string]string{"purpose": "Стирка", "volume": "500"}
		}},
		{"frozen temperature", "temperature_min", func(i *model.Item) { i.Details.StorageZone = "frozen" }},
		{"food separated from chemicals", "storage_zone", func(i *model.Item) { i.Category = "food"; i.Details.StorageZone = "chemicals" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			i := productFixture()
			tc.change(&i)
			err := validateProduct(&i)
			if tc.field == "" {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			var v *ValidationError
			if !errors.As(err, &v) || v.Fields[tc.field] == "" {
				t.Fatalf("expected field %s: %#v", tc.field, err)
			}
		})
	}
	i := productFixture()
	if err := validateProduct(&i); err != nil || len(i.Images[0].Bytes) == 0 || i.Images[0].Mime != "image/png" || i.Images[0].Data != "" {
		t.Fatal("image not decoded", err)
	}
}

func TestBarcodeChecksum(t *testing.T) {
	for _, value := range []string{"96385074", "036000291452", "4006381333931", "10012345000017"} {
		if !validBarcode(value) {
			t.Errorf("valid barcode rejected: %s", value)
		}
	}
	for _, value := range []string{"4006381333932", "123456789", "letters", ""} {
		if validBarcode(value) {
			t.Errorf("invalid barcode accepted: %s", value)
		}
	}
}

func TestCategorySpecificFields(t *testing.T) {
	for _, tc := range []struct {
		name, category string
		attrs          map[string]string
		field          string
	}{
		{"dishwasher tablets without volume", "chemicals", map[string]string{"purpose": "Для посудомоечных машин", "form": "Таблетки", "count": "60"}, ""},
		{"solid soap without volume", "cosmetics", map[string]string{"purpose": "Очищение", "form": "Мыло", "weight": "100"}, ""},
		{"shoe size system", "shoes", map[string]string{"size": "7.5 UK", "color": "Чёрный", "material": "Кожа"}, ""},
		{"electronic accessory without model", "electronics", map[string]string{"contents": "Кабель USB-C"}, ""},
		{"water without ingredient list or mass", "food", map[string]string{"volume": "500"}, ""},
		{"fractional tablets", "chemicals", map[string]string{"purpose": "Мытьё", "count": "2.5"}, "attr_count"},
		{"negative volume", "cosmetics", map[string]string{"purpose": "Уход", "volume": "-1"}, "attr_volume"},
		{"zero quantity", "other", map[string]string{"count": "0"}, "attr_count"},
		{"zero nutritional energy", "food", map[string]string{"energy": "0"}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			i := productFixture()
			i.Category, i.Characteristics = tc.category, tc.attrs
			if i.Category == "chemicals" {
				i.Details.StorageZone = "chemicals"
			}
			if i.Category == "food" {
				i.Details.BatchTracking = true
				i.Details.ShelfLifeDays = 365
			}
			err := validateProduct(&i)
			if tc.field == "" {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			var v *ValidationError
			if !errors.As(err, &v) || v.Fields[tc.field] == "" {
				t.Fatalf("expected %s, got %v", tc.field, err)
			}
		})
	}
	for _, c := range ProductCategories() {
		seen := map[string]bool{}
		for _, a := range c.Attributes {
			if seen[a.Key] {
				t.Fatalf("duplicate %s/%s", c.ID, a.Key)
			}
			seen[a.Key] = true
		}
	}
}
