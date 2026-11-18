package main

// Capacity reflects the intended demo assortment, not measured demand.
// Existing rack/tier/position addresses are always preserved.
func demoLayout(code string, warehouse int) [][3]int {
	counts := map[string]int{"DRY": 90, "FOOD": 72, "CHEM": 60, "COLD": 48, "FROZEN": 40, "RECV": 56, "SHIP": 64, "QC-DRY": 36, "QC-COLD": 32, "QC-FROZEN": 24, "QC-CHEM": 20}
	target := counts[code] + 6*warehouse
	tiers := 2
	if code == "DRY" || code == "FOOD" || code == "CHEM" || code == "COLD" {
		tiers = 3
	}
	patterns := [][]int{{6, 8, 5}, {8, 4, 6}, {5, 7, 9}, {4, 6, 8}}
	seed := warehouse
	for _, c := range code {
		seed += int(c)
	}
	widths := patterns[seed%len(patterns)]
	out := [][3]int{{1, 1, 1}, {1, 2, 1}, {2, 1, 1}, {2, 2, 1}}
	seen := map[[3]int]bool{}
	for _, address := range out {
		seen[address] = true
	}
	for rack := 1; len(out) < target; rack++ {
		for position := 1; position <= widths[(rack-1)%len(widths)] && len(out) < target; position++ {
			for tier := 1; tier <= tiers && len(out) < target; tier++ {
				address := [3]int{rack, tier, position}
				if !seen[address] {
					out = append(out, address)
					seen[address] = true
				}
			}
		}
	}
	return out
}
