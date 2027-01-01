# Wood Properties & Hardware Load Reference Tables

## 1. Common Woodworking Materials (12% MC, USDA Wood Handbook / Wood Database)

| Material | Density (lb/ft³) | MOE $E$ (psi) | MOR (psi) | Creep Factor | Notes |
|---|---:|---:|---:|---:|---|
| **Sapele** | 42 | 1,750,000 | 15,900 | 1.5× | Dense, stiff interlocked ribbon grain |
| **Black Walnut** | 38 | 1,680,000 | 14,600 | 1.5× | Stable, slightly softer than oak/maple |
| **Hard Maple** | 44 | 1,830,000 | 15,800 | 1.5× | Very stiff; pre-drill all screws carefully |
| **White Oak** | 47 | 1,780,000 | 15,200 | 1.5× | Heavy, high screw-holding strength |
| **Red Oak** | 44 | 1,820,000 | 14,300 | 1.5× | Open grain, strong |
| **Eastern White Pine** | 25 | 1,240,000 | 8,600 | 1.5× | Soft; lower screw withdrawal |
| **Baltic Birch Plywood** | 42 | 1,450,000 | 10,000 | 1.5× | Multi-ply isotropic stability |
| **Standard Fir/Pine Plywood** | 34 | 1,100,000 | 7,000 | 1.5× | Check outer ply grain direction |
| **MDF** | 48 | 350,000 | 4,000 | 2.0× | High sag & poor edge screw-holding |

> **Self-weight formula:** $W_d\text{ (lb)} = \frac{L\text{ (in)} \times W\text{ (in)} \times T\text{ (in)}}{1728} \times \text{Density (lb/ft}^3\text{)}$.

---

## 2. Wall Anchor Published Ratings (4:1 Safety Factor Applied for SWL)

| Anchor & Substrate | Drill Bit | Ultimate Tension | **Safe Working Load (Tension, 4:1)** | **Safe Working Load (Shear, 4:1)** | Notes |
|---|---|---:|---:|---:|---|
| **TOGGLER Snaptoggle BB `1/4"-20`** in `1/2"` drywall | `1/2"` | 265 lb | **66 lb** | **60 lb** | Drywall paper/gypsum governs |
| **TOGGLER Snaptoggle BB `1/4"-20`** through `1/2"` drywall + **25-ga / 20-ga metal stud** | `1/2"` | 350–450+ lb | **85–110 lb** | **90–120 lb** | Channel bridges steel flange; use 85 lb conservative SWL for unknown gauge |
| **TOGGLER Snaptoggle BA `3/16"-24`** in `1/2"` drywall | `1/2"` | 238 lb | **59 lb** | **55 lb** | Slightly smaller bolt head |
| **`#10 × 2-1/2"` Structural Wood Screw** into wood stud (`1.5"`+ embedment) | `1/8"` pilot | 450+ lb | **110 lb** | **125 lb** | Must hit center of wood stud |
| **`1/4" × 3"` Lag / Structural Screw** into wood stud (`2.0"`+ embedment) | `5/32"` pilot | 700+ lb | **175 lb** | **200 lb** | Heavy shelving / floating brackets |

> **Metal stud warning:** Light-gauge interior partition studs are typically 25-gauge (`0.018"`) or 20-gauge (`0.033"`). While Snap Toggles hold strongly in tension/shear, excessive downward torque on a narrow bracket toe can dent `1/2"` drywall or locally dimple thin steel flanges—always keep combined shear+tension ratio $\le 1.0$ using the conservative 85 lb SWL unless stud gauge is confirmed heavy (16–18 ga).

---

## 3. Wood Screw Withdrawal & Shear in Thin Stock (NDS-Based Conservative SWL)

For `#8` wood screws (`D = 0.164"`) with thread penetration $p$ (inches) into wood:
- **Dense Hardwood (Sapele, Oak, Maple, $G \approx 0.60\text{–}0.67$):**
  - Ultimate withdrawal $\approx 2850 \cdot G^{2.5} \cdot D \cdot p \approx 130\text{–}170\text{ lb}$ per `3/8"` (`0.375"`) penetration → **SWL (4:1) $\approx 32\text{–}40\text{ lb}$ per screw**.
  - Lateral shear SWL (through `1/8"` steel bracket, `3/8"` bite) $\approx 45\text{–}60\text{ lb}$ per screw.
- **Softwood / Pine ($G \approx 0.38$):**
  - **SWL (4:1) $\approx 12\text{–}15\text{ lb}$ withdrawal per `3/8"` bite**.
- **Rule of thumb:** Always pre-drill hardwood with a `7/64"` pilot bit (with a tape depth stop) so `#8` threads form cleanly without splitting thin `5/8"` stock or snapping screw heads.
