package model

import "time"

type Facility struct {
	City    string `json:"city"`
	ID      int    `json:"id"`
	Code    string `json:"code"`
	Name    string `json:"name"`
	Address string `json:"address"`
	Active  bool   `json:"active"`
}
type Partner struct {
	Facility
	Kind    string `json:"kind"`
	Contact string `json:"contact"`
}
type Zone struct {
	ID             int      `json:"id"`
	WarehouseID    int      `json:"warehouse_id"`
	Code           string   `json:"code"`
	Name           string   `json:"name"`
	Purpose        string   `json:"purpose"`
	Climate        string   `json:"climate"`
	Categories     []string `json:"categories"`
	TemperatureMin *float64 `json:"temperature_min"`
	TemperatureMax *float64 `json:"temperature_max"`
	Active         bool     `json:"active"`
}
type Cell struct {
	Climate        string   `json:"climate"`
	TemperatureMin *float64 `json:"temperature_min"`
	TemperatureMax *float64 `json:"temperature_max"`
	ID             int      `json:"id"`
	ZoneID         int      `json:"zone_id"`
	Code           string   `json:"code"`
	Rack           int      `json:"rack"`
	Tier           int      `json:"tier"`
	Position       int      `json:"position"`
	LengthMM       int      `json:"length_mm"`
	WidthMM        int      `json:"width_mm"`
	HeightMM       int      `json:"height_mm"`
	MaxWeightG     int64    `json:"max_weight_g"`
	MaxUnits       int      `json:"max_units"`
	Blocked        bool     `json:"blocked"`
	Quantity       int      `json:"quantity"`
	Reserved       int      `json:"reserved"`
	UsedWeightG    int64    `json:"used_weight_g"`
	UsedVolumeMM3  int64    `json:"used_volume_mm3"`
}
type WMSStructure struct {
	Warehouses []Facility `json:"warehouses"`
	Partners   []Partner  `json:"partners"`
	Zones      []Zone     `json:"zones"`
	Cells      []Cell     `json:"cells"`
}
type Stock struct {
	OwnerID        int            `json:"owner_id"`
	Owner          string         `json:"owner"`
	ID             int            `json:"id"`
	ItemID         int            `json:"item_id"`
	SKU            string         `json:"sku"`
	Name           string         `json:"name"`
	Category       string         `json:"category"`
	Details        ProductDetails `json:"details"`
	WarehouseID    int            `json:"warehouse_id"`
	Warehouse      string         `json:"warehouse"`
	CellID         int            `json:"cell_id"`
	Cell           string         `json:"cell"`
	Zone           string         `json:"zone"`
	LotID          int            `json:"lot_id"`
	LotNumber      string         `json:"lot_number"`
	Serial         string         `json:"serial"`
	ManufacturedOn string         `json:"manufactured_on"`
	ExpiresOn      string         `json:"expires_on"`
	SupplierID     int            `json:"supplier_id"`
	Supplier       string         `json:"supplier"`
	Condition      string         `json:"condition"`
	Quantity       int            `json:"quantity"`
	Reserved       int            `json:"reserved"`
	Available      int            `json:"available"`
	Version        int            `json:"version"`
}
type StockFilter struct {
	OwnerID                                           int
	Query, Condition                                  string
	WarehouseID, CellID, ItemID, StockID, Page, Limit int
	AvailableOnly                                     bool
}
type StockList struct {
	Stock []Stock `json:"stock"`
	Total int     `json:"total"`
	Page  int     `json:"page"`
	Limit int     `json:"limit"`
}
type WMSLine struct {
	SourceLineID     int    `json:"source_line_id"`
	ReturnedQuantity int    `json:"returned_quantity"`
	ID               int    `json:"id"`
	ItemID           int    `json:"item_id"`
	StockID          int    `json:"stock_id"`
	ToCellID         int    `json:"to_cell_id"`
	Quantity         int    `json:"quantity"`
	LotNumber        string `json:"lot_number"`
	Serial           string `json:"serial"`
	ManufacturedOn   string `json:"manufactured_on"`
	ExpiresOn        string `json:"expires_on"`
	Condition        string `json:"condition"`
	ExpectedQuantity int    `json:"expected_quantity"`
	StockVersion     int    `json:"stock_version"`
	ReceivedQuantity int    `json:"received_quantity"`
	LostQuantity     int    `json:"lost_quantity"`
	SKU              string `json:"sku"`
	Name             string `json:"name"`
	FromCell         string `json:"from_cell"`
	ToCell           string `json:"to_cell"`
}
type WMSDocument struct {
	OwnerID          int        `json:"owner_id"`
	AssignedTo       string     `json:"assigned_to"`
	SourceDocumentID int        `json:"source_document_id"`
	ID               int        `json:"id"`
	Number           string     `json:"number"`
	Kind             string     `json:"kind"`
	Status           string     `json:"status"`
	FromWarehouseID  int        `json:"from_warehouse_id"`
	ToWarehouseID    int        `json:"to_warehouse_id"`
	PartnerID        int        `json:"partner_id"`
	Reference        string     `json:"reference"`
	Reason           string     `json:"reason"`
	Version          int        `json:"version"`
	CreatedBy        string     `json:"created_by"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`
	Lines            []WMSLine  `json:"lines"`
	Events           []WMSEvent `json:"events"`
}
type WMSEvent struct {
	Action    string    `json:"action"`
	Actor     string    `json:"actor"`
	Detail    any       `json:"detail"`
	CreatedAt time.Time `json:"created_at"`
}
type ReceiptLine struct {
	LineID    int    `json:"line_id"`
	CellID    int    `json:"cell_id"`
	Quantity  int    `json:"quantity"`
	Missing   int    `json:"missing"`
	Condition string `json:"condition"`
}
type WMSAction struct {
	AssignedTo string        `json:"assigned_to"`
	Version    int           `json:"version"`
	RequestKey string        `json:"request_key"`
	Reason     string        `json:"reason"`
	Receipts   []ReceiptLine `json:"receipts"`
}
type DocumentFilter struct {
	Query, Kind, Status, AssignedTo string
	TasksOnly                       bool
	WarehouseID, Page, Limit        int
}
type DocumentList struct {
	Documents []WMSDocument `json:"documents"`
	Total     int           `json:"total"`
	Page      int           `json:"page"`
	Limit     int           `json:"limit"`
}
