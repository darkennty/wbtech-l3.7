package model

// One item represents one stock keeping unit; GroupCode links related variants.
type ProductDetails struct {
	SellerID        int      `json:"seller_id"`
	Brand           string   `json:"brand"`
	Manufacturer    string   `json:"manufacturer"`
	Country         string   `json:"country"`
	VendorCode      string   `json:"vendor_code"`
	GroupCode       string   `json:"group_code"`
	Unit            string   `json:"unit"`
	PackageLengthMM int      `json:"package_length_mm"`
	PackageWidthMM  int      `json:"package_width_mm"`
	PackageHeightMM int      `json:"package_height_mm"`
	GrossWeightG    int      `json:"gross_weight_g"`
	UnitsPerBox     int      `json:"units_per_box"`
	StorageZone     string   `json:"storage_zone"`
	TemperatureMin  *float64 `json:"temperature_min"`
	TemperatureMax  *float64 `json:"temperature_max"`
	ShelfLifeDays   int      `json:"shelf_life_days"`
	BatchTracking   bool     `json:"batch_tracking"`
	SerialTracking  bool     `json:"serial_tracking"`
	Fragile         bool     `json:"fragile"`
	Hazardous       bool     `json:"hazardous"`
	Stackable       bool     `json:"stackable"`
	StorageNotes    string   `json:"storage_notes"`
}
type ProductImage struct {
	ID    string `json:"id,omitempty"`
	URL   string `json:"url,omitempty"`
	Data  string `json:"data,omitempty"`
	Bytes []byte `json:"-"`
	Mime  string `json:"-"`
}
type ProductFilter struct {
	Query, Category, Status, Sort string
	Page, Limit                   int
}
type ProductList struct {
	Items []Item `json:"items"`
	Total int    `json:"total"`
	Page  int    `json:"page"`
	Limit int    `json:"limit"`
}
type Attribute struct {
	Min      float64  `json:"min"`
	Step     float64  `json:"step,omitempty"`
	Key      string   `json:"key"`
	Label    string   `json:"label"`
	Type     string   `json:"type"`
	Required bool     `json:"required"`
	Options  []string `json:"options,omitempty"`
}
type Category struct {
	ID         string      `json:"id"`
	Name       string      `json:"name"`
	Attributes []Attribute `json:"attributes"`
}
