# Rail elevations for Lines 1, 2 and 5

Each rapid transit line's top of rail, every 10 m, in the lidar terrain's
datum (CGVD2013), so the 3D client draws its tunnels under the ground it
shows and its open track on it. The geometry's `z` is that less the lake's
level (`threejs_client/public/terrain.json`, `water_level`), like the
streetcars'.

## Layers

1. **As published** — `research/` (the research package, as recovered;
   untouched), `supplementary_controls.csv` (more figures from the same
   sources, read in the originals), `line-5/epr-2010/sheet-*.json` (the 2010
   EPR's profile sheets as vectors, in the drawings' units and datum) and
   `line-2/track-charts/*.json` (Line 2's track charts as transcribed, in
   feet and their stated datum).
2. **Interpreted** — `controls.json`: a rule for every row of the CSVs (what
   it fixes, its sigma and class, or why it's skipped), and the datum
   blocks, each one's offset to CGVD2013 and how it was found.
3. **Model** — `common/lines/<line>/transit-line-profile.json` (written by
   `scripts/elevate-lines.ts`): the profile, the lidar ground, the cover
   bound, what the line runs in, each sample's confidence class, each
   station's depth and source, each control's residual, each design sheet's
   fit.

Confidence classes: **A** a maintained track chart (Line 2), **B** detailed
design (TYSSE's Highway 407), **C** preliminary design (Line 5's 2010 EPR) or
tied to the lidar ground (open track), **D** a documented depth, **E**
assumed.

## Rebuilding

```sh
npm run lines:structure   # OSM tunnel/bridge spans → <line>/structure.json
npm run epr:extract       # Line 5's EPR sheets → line-5/epr-2010/sheet-*.json (needs mutool)
npm run lines:elevate     # profiles → geometry z and transit-line-profile.json
npm test
```

Sources are cached in `.cache/` (git-ignored): `.cache/osm/` (relations),
`.cache/sources/` (the PDFs). Their URLs are in the JSON files; their
SHA-256s were:

| File | SHA-256 |
| --- | --- |
| EA_complete.pdf (2010 EPR) | 4758aa497aac75fe6b86c72697b506d5acb55934510554a34745014fe4bfa18f |
| line-2-atc-part-8.pdf | 2772a045108afbe7450a8452362e65d58818aa070750aa575721c4530e058d37 |
| RCCAO-STATION-TO-STATION-REPORT-APRIL2020.pdf | c83d4dc1fffe3e3669f8b81cc66acd32dea63ffb6851f5fd899492acbe359bff |
| 2009_Amendment_Tower158_AppD_Hwy407GEOengineeringReport_TYSSE.pdf | c408d5355a134ab3df02c2e3685b2150a7455da863d8c86505d988e7db8a96bf |
| ttc_elevation_recovered.zip (the research package) | 51546eb491e9457865907f30d5bc5f6a0041cb5f9d9084308f8524bc8903b716 |

## How each line's profile is made

`common/subway-profile.ts` fits the profile (`common/profile-solver.ts`, a
banded quadratic program solved by ADMM) to:

- **open track** (OSM): the lidar ground, σ 0.5 m (4 m in a portal's
  approach trough);
- **bridges and covered ways**: nothing — a straight span between abutments;
- **tunnels**: under the ground by 6 m (Line 5: 10 m), less towards a portal,
  unless a design profile is there;
- **design profiles**: Line 2's track charts (σ 0.3 m, A) and Line 5's EPR
  sheets (σ 0.75 m, C), every 10 m, their tunnels 2.5 m under the ground;
- **controls**: documented depths and design elevations (`controls.json`);
- **stations** nothing documents: a default depth (9 m; Line 5 18 m), E;

with grades of at most 3.5% (Line 5 5%), vertical curves of at least 1.5 km
(1 km), and platforms held level.

## Datums

| Block | Offset to CGVD2013 | How |
| --- | --- | --- |
| `ttc-city-datum` (Line 2 charts W8RT-932-3 to -6) | −0.319 m | the charts' own tie at STA 296+20: 349.23 City = 349.53 geodetic; then −0.41 m |
| `ttc-geodetic-1960s` (W8RT-932-10, -11) | −0.41 m | CGVD28 → CGVD2013 at Toronto, nominal |
| `tysse-2009` (Highway 407) | −0.41 m | as above; the report states no datum |
| `epr-2010` (Line 5's sheets) | solved, −0.14 m | the sheets' existing ground against the lidar: median of ~1,300 points |
| `eglinton-epr-2010` | solved, −0.58 m | a check on `epr-2010`: the Eglinton section's street level against the lidar |

## What the evidence says

- Line 2's six transcribed charts fit to 0.03–0.08 m rms. Their stationing
  is registered to the line by a least-squares fit to 26 station boxes (scale
  1.0000, 44 m rms), corrected to pass through five structure anchors: the
  printed portals (STA 274+25, 311+6x) and bridges (Humber, Rosedale, Bloor
  Viaduct, by their middles), matched to OSM's span ends 4–25 m from the
  fit. A bridge whose both abutments are printed runs where the chart says
  (Rosedale's is 165 m, OSM's way 100 m).
- Under a design, tunnels keep 2.5 m of lidar cover (less towards a portal);
  where the design's rail has less just inside a portal, the portal is
  moved in, at most 60 m (`portals_shifted`: 10–40 m at six Line 2 portals
  and one of Line 5's), as the 20 m lidar can't draw a valley's wall closer.
- RCCAO's "station depths" on Line 2 run 1.2 m (median 0.9 m) deeper than the
  charts' rail, over 18 stations: they're to the bottom of the station, not
  its rail.
- Line 5's 29 EPR sheets calibrate to 1:1000 and 1:400 (grid rms 1–2 cm) and
  join across match lines within 0.1 m but for T3/T4 (1 m apart in the
  drawings themselves).

## Gaps

- Line 1: no profile drawings; its Yonge and University stations are
  RCCAO depths (D) or assumed (E), TYSSE's stations 20–25 m (D), Highway 407
  design (B). Records: City of Toronto Archives Fonds 16 Series 260, 323,
  2480, 274; Fonds 200 Series 1189; TYSSE drawing A0328-G3200 (TTC).
- Line 2: no chart for Kipling to STA 114+24 or 713+27 to 780+42 (Main
  Street); W8RT-932-9/1 and -19/1 (Victoria Park to Kennedy, open track)
  untranscribed. The other charts the RFP lists (W8RT-932-7, -8, -12 to -20,
  WRT-3537-1 to -7) weren't in the parts read.
- Line 5: Kennedy and Don Valley (Science Centre) are assumed: their 2010
  sheets aren't vector drawings. The 2010 design isn't as built.
- The 2023 lidar has an excavation about 18 m deep just east of Yonge
  between Dundas and College: the client's 40 m terrain mesh dips over Line
  1's tunnel there (one 10 m sample, 0.3 m at relief 1), though the rail is
  5.4 m under the street.
