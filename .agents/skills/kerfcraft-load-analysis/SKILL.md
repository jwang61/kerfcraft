---
name: kerfcraft-load-analysis
description: >-
  Performs quantitative structural load and deflection verification for woodworking
  projects: shelf/beam sag (Sagulator / Euler-Bernoulli math with wood species MOE/MOR),
  wall-anchor and bracket cantilever leverage (Snap Toggles, metal/wood studs, French
  cleats), fastener withdrawal/shear in thin stock, glue-line checks, and freestanding
  racking/tipping stability. Use whenever sizing a shelf, bench, stool, table, cabinet,
  or wall-mounted project, or whenever stud spacing, stock thickness, or expected load
  changes.
---

# KerfCraft Structural Load Analysis & Verification

Use this skill to verify that a woodworking design will not sag visibly, pull out of the wall, strip fasteners, or tip/rack under real-world loads. Always compute numbers explicitly (with Python when helpful) rather than eyeballing.

Consult [references/wood-and-hardware-tables.md](./references/wood-and-hardware-tables.md) for wood species MOE/MOR values, anchor safe working loads, and fastener formulas.

## 1. Define Load Cases & Target Safety Factors
Before calculating, state the assumed load case clearly (or use the user's target load):
- **Dead load ($W_d$):** Self-weight of the wood + hardware (from species density $\times$ volume).
- **Live load ($W_l$):** Realistic worst-case service load (e.g., books $\approx 25\text{–}35\text{ lb/ft}$, monitors/audio gear, human seating $\ge 250\text{ lb}$ static + $1.5\times$ dynamic sit-down factor).
- **Design criteria:**
  - **Visible sag limit:** $\delta_{\text{total}} \le 0.02\text{ in/ft}$ of unsupported span (including $1.5\times$ sustained-load creep for solid wood/plywood, $2.0\times$ for MDF/particleboard).
  - **Wood bending (MOR):** Safety factor $\text{SF} \ge 4.0$ against Modulus of Rupture.
  - **Wall anchors & fasteners:** Safety factor $\text{SF} \ge 4.0$ against published ultimate pull-out/shear (i.e., stay within published Safe Working Load / SWL).
  - **Freestanding stability:** Tipping safety factor $\ge 1.5$ under realistic front/side edge loads.

## 2. Check 1 — Beam / Shelf Sag & Bending (Sagulator Math)
For a shelf or stretcher of depth/width $b$, thickness $h$, unsupported span $L$, and species Modulus of Elasticity $E$:
- Moment of inertia: $I = \frac{b h^3}{12}$
- **Uniformly distributed load $W$:**
  - Instantaneous mid-span sag: $\delta_0 = \frac{5 W L^3}{384 E I}$
  - Max bending stress: $\sigma_{\max} = \frac{3 W L}{4 b h^2}$
- **Center point load $P$:**
  - Instantaneous mid-span sag: $\delta_0 = \frac{P L^3}{48 E I}$
  - Max bending stress: $\sigma_{\max} = \frac{3 P L}{2 b h^2}$
- **Side / front cantilever overhang $a$** (point load $P$ at tip):
  - Tip deflection: $\delta_{\text{tip}} = \frac{P a^3}{3 E I}$
- Apply creep factor ($1.5\times$ solid wood / Baltic birch, $2.0\times$ MDF) to get $\delta_{\text{long-term}}$ and compare against $0.02 \times (L / 12)$.
- Flag thin stock ($h \le 5/8"$) on wide spans ($L > 24"$) or long front overhangs ($a > 3.5"$).

## 3. Check 2 — Wall-Anchor & Bracket Leverage
Wall-mounted shelves fail at the **top wall anchor in pull-out tension** long before brackets bend or wood breaks:
- **Vertical shear per bracket:** $V_b = \frac{W_{\text{total}}}{N_{\text{brackets}}}$, shared across $n_w$ wall fasteners per bracket ($V_{\text{anchor}} = V_b / n_w$).
- **Cantilever pull-out tension on top anchor(s):**
  - Load center of gravity distance from wall: $d_{\text{cg}}$ (typically $D / 2$ for uniform load, or $0.75 D$ for front-heavy placement).
  - Vertical lever arm $h_{\text{arm}}$ = distance from the bottom toe of the bracket (pivot point against drywall) to the top wall anchor.
  - Top-anchor tension per bracket: $T_{\text{top}} = \frac{V_b \cdot d_{\text{cg}}}{h_{\text{arm}}}$.
- **Combined shear + tension interaction check:**
  $$\frac{T_{\text{top}}}{T_{\text{SWL}}} + \frac{V_{\text{anchor}}}{V_{\text{SWL}}} \le 1.0$$
- **Substrate reality check:**
  - **Metal studs (25-ga / 20-ga):** Never approve standard wood screws or plastic drywall plugs. Require `1/4"-20` or `3/16"-24` **TOGGLER Snaptoggle** bridging behind the steel stud flange, and check both the drywall+stud SWL and steel flange crippling under high front-loaded torque.
  - **Wood studs:** Check minimum embedment ($\ge 1.5"$ into stud framing, excluding `1/2"` drywall) for `#10` or `1/4"` structural/lag screws.
  - **French cleats:** Check cleat fastener spacing into studs and cleat bearing lip thickness.

## 4. Check 3 — Fastener, Joint & Freestanding Stability
- **Thin-stock wood screws (e.g., bracket-to-shelf screws in `1/2"`–`5/8"` wood):**
  - Verify screw penetration depth $p = L_{\text{screw}} - t_{\text{bracket}}$ and remaining show-face margin $m = h - p \ge 0.125"$ (`1/8"`).
  - Estimate withdrawal & shear capacity in hardwood/softwood (see reference table) and verify uplift resistance if someone pulls down on a front overhang or bumps the shelf from below.
- **Glue-line & wood-movement checks:**
  - Long-grain edge glue joints (e.g., two `7.5"` boards glued to `15"`) are stronger than surrounding wood when well-jointed, but **cross-grain screw restraint** across wide solid-wood panels (`> 12"` deep) can split the panel seasonally—recommend slightly elongated/slotted front bracket holes or `#8` pan-head screws snugged without over-tightening on wide solid panels.
- **Freestanding pieces (stools, tables, cabinets):**
  - Check leg compression/buckling, apron/stretcher racking resistance, and tipping moment when a realistic horizontal or edge vertical load is applied.

## 5. Output Format
Present a concise **Structural Load Verification Report** containing:
1. **Assumed Load Case** (dead weight + design live load + center of gravity).
2. **Verification Summary Table:** `Check`, `Formula / Basis`, `Demand`, `Allowable (w/ SF)`, `Margin / SF`, `Status (PASS / WARN / FAIL)`.
3. **Governing Failure Mode & Rated Safe Working Load:** State explicitly what breaks/deflects first and the recommended safe max load (uniform and front-edge).
4. **Actionable Mitigations** for any `WARN` or `FAIL` item (e.g., taller bracket arm to increase $h_{\text{arm}}$, shorter front recess, thicker stock, or adding a third stud anchor).
