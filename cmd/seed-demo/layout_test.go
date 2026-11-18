package main

import "testing"

func TestDemoLayouts(t *testing.T) {
	codes := []string{"DRY", "FOOD", "CHEM", "COLD", "FROZEN", "RECV", "SHIP", "QC-DRY", "QC-COLD", "QC-FROZEN", "QC-CHEM"}
	for wh := 0; wh < 3; wh++ {
		counts := map[int]bool{}
		for _, code := range codes {
			cells := demoLayout(code, wh)
			if len(cells) < 10 || counts[len(cells)] {
				t.Fatalf("warehouse %d: duplicated or small capacity in %s", wh, code)
			}
			counts[len(cells)] = true
			seen := map[[3]int]bool{}
			tiers := map[int]int{}
			for _, c := range cells {
				if seen[c] || c[0] < 1 || c[1] < 1 || c[2] < 1 {
					t.Fatal("invalid address", c)
				}
				seen[c] = true
				tiers[c[1]]++
			}
			for _, c := range [][3]int{{1, 1, 1}, {1, 2, 1}, {2, 1, 1}, {2, 2, 1}} {
				if !seen[c] {
					t.Fatal("original address lost", c)
				}
			}
			if len(tiers) < 2 {
				t.Fatal("missing tier")
			}
			for _, n := range tiers {
				if n < 10 {
					t.Fatal("each tier should offer at least ten cells", code, n)
				}
			}
		}
	}
}
