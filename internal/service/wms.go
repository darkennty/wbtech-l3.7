package service

import "WBTech_L3.7/internal/repository"

// WMS mutations live in repository transactions so document state, reservations,
// stock and movement history either commit together or do not change at all.
type WMSService struct{ *repository.WMSRepository }

func NewWMSService(repo *repository.WMSRepository) *WMSService { return &WMSService{repo} }
