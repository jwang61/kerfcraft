---
name: kerfcraft-adversarial-review
description: >-
  Runs an independent, empty-context adversarial design audit by spawning a fresh
  read-only subagent with zero conversation history that tries to break the design
  before wood is cut. Checks requirements fidelity, cutlist/geometry math, fastener
  clearances, structural load paths, wood movement, shop safety, and consistency
  across `.kerfcraft.json`, Blender renders, and PDF build guides. Use before
  finalizing any KerfCraft design or build guide.
---

# KerfCraft Empty-Context Adversarial Design Verification

Long design sessions quietly turn unchecked assumptions into "facts" and bias the designing agent toward approving its own work. This skill breaks confirmation bias by running an **independent, empty-context critic** that has **never seen the design conversation** and is explicitly instructed to **disprove rather than approve**.

## 1. Strict Empty-Context Protocol (Do Not Leak History)
To keep the audit genuinely blind, you MUST invoke a read-only subagent (`invoke_subagent` with `TypeName: "research"` and `Role: "Adversarial Design Critic"`) passing **ONLY**:
1. **User's raw requirements & constraints** (dimensions, species, hardware, wall type, special features—stated neutrally without your justifications or "why we chose X" commentary).
2. **Exact file paths to the final artifacts** (`.kerfcraft.json` if present, build guide HTML/PDF, Blender PNG renders, and load analysis summary).
3. **Path to the audit rubric:** `/Users/juswang/src/kerfcraft/.agents/skills/kerfcraft-adversarial-review/references/audit-rubric.md`.
4. **Explicit adversarial mandate:**
   - Read the rubric and inspect every artifact directly (including visually inspecting every PNG render and PDF page with `read_file`).
   - Assume the design has hidden mistakes, contradictions, or unsafe assumptions until proven otherwise by independent calculation and visual inspection.
   - Do **not** edit any files; return only the structured verdict report.

> **Never include** your earlier reasoning, "all checks passed" claims, or leading hints like "verify that `#8 x 1/2"` is safe." Let the critic re-derive clearances and spot flaws from scratch.

## 2. Six Attack Surfaces (Audited by the Fresh-Context Critic)
The rubric in [references/audit-rubric.md](./references/audit-rubric.md) requires the critic to attack:
1. **Requirements & Constraint Fidelity:** Does every artifact match the user's actual numbers (stud spacing, board dimensions, thickness, features, hardware)?
2. **Cutlist & Geometry Math:** Do part sizes sum to outer dimensions? Do cutouts, radii, overlaps, and overhangs match across JSON, SVG diagrams, and text?
3. **Fastener & Hardware Clearances:** Re-calculate screw penetration vs. stock thickness, bolt length vs. wall cavity, bracket interference with cutouts/grommets, and drill-bit sizes.
4. **Structural Load-Path Weaknesses:** Are there unexamined failure modes (cantilever pull-out, thin-stock sag, metal-stud crippling, unsupported overhang, racking/tipping)?
5. **Wood Movement, Joinery & Shop Safety:** Cross-grain expansion traps, unbalanced finishing on thin panels, unsafe router/table-saw setups, or brad-nail shortcuts.
6. **Cross-Artifact Visual & Text Consistency:** Do the Blender renders, 2D SVG/diagrams, tables, and step-by-step instructions all agree with zero stale numbers, clipped graphics, or orphaned layouts?

## 3. Verdict Gate & Follow-Up Loop
The critic MUST issue one of three verdicts:
- **`SHIP`** — Zero `BLOCK` or `FIX FIRST` findings (minor polish notes only). Safe to cut wood.
- **`FIX FIRST`** — Concrete discrepancies, missing specs, or medium-risk design/documentation flaws found. Fix every item before presenting as final (or flag clearly to the user).
- **`BLOCK`** — Safety hazard, fastener blow-through, structural failure, or broken geometry/dimensions. Must be resolved and re-audited before building.

When the critic returns `FIX FIRST` or `BLOCK`:
1. Report the critic's findings transparently (do not hide or minimize them).
2. Fix the underlying model, math, or PDF/JSON artifacts.
3. For `BLOCK` issues (or major structural/dimensional fixes), run a quick second blind check on the updated artifacts before declaring `SHIP`.
