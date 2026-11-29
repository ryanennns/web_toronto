# TTC Lines 1, 2 and 5 Track-Elevation Research Dataset

## Deliverables

The research package now contains the machine-readable material recovered in this run, with unresolved values left null rather than filled by assumptions. It contains **94 line-specific station records**: 38 for Line 1, 31 for Line 2 and 25 for Line 5; **56 numerical or chainage controls**; **19 explicitly identified Line 5 profile sheets**; and the full **16-drawing Line 2 track-chart set** referenced by TTC's Line 2 ATC procurement documents. TTC's current material confirms the 38/31/25 station counts and, for Line 5, the current station names and interchanges. citeturn354834search4turn843057search36turn843057search0

**Primary download:** [Complete TTC elevation research package ZIP](sandbox:/mnt/data/ttc_elevation_research_package.zip)

| Artifact | Contents |
|---|---|
| [stations_inventory.csv](sandbox:/mnt/data/ttc_elevation_research/stations_inventory.csv) | Complete Line 1/2/5 station inventory; separate rows for interchanges; unresolved coordinates/elevations are null |
| [elevation_controls.csv](sandbox:/mnt/data/ttc_elevation_research/elevation_controls.csv) | All numerical depth, elevation and chainage controls recovered |
| [line5_profile_sheet_manifest.csv](sandbox:/mnt/data/ttc_elevation_research/line5_profile_sheet_manifest.csv) | Identified Line 5 longitudinal-profile sheets and calibrated drawing scales |
| [line2_trackchart_manifest.csv](sandbox:/mnt/data/ttc_elevation_research/line2_trackchart_manifest.csv) | All 16 TTC Line 2 profile/track-chart drawings referenced by the ATC contract |
| [datum_manifest.csv](sandbox:/mnt/data/ttc_elevation_research/datum_manifest.csv) | Datum evidence and conversion status |
| [source_manifest.csv](sandbox:/mnt/data/ttc_elevation_research/source_manifest.csv) | Source URLs, purpose and retrieval status |
| [ttc_elevation_dataset.json](sandbox:/mnt/data/ttc_elevation_research/ttc_elevation_dataset.json) | Consolidated machine-readable dataset |
| [stations.geojson](sandbox:/mnt/data/ttc_elevation_research/stations.geojson) | GeoJSON station schema; geometry deliberately null where verified coordinates were not retrieved |
| [sample_coords_and_dtm.py](sandbox:/mnt/data/ttc_elevation_research/sample_coords_and_dtm.py) | Reproducible TTC-GTFS coordinate and Ontario-DTM sampling script |
| [coverage_summary.json](sandbox:/mnt/data/ttc_elevation_research/coverage_summary.json) | Coverage counts |
| [README.md](sandbox:/mnt/data/ttc_elevation_research/README.md) | Interpretation rules and limitations |

The critical distinction in the files is between `observed_documentary_depth_or_height`, `design`, `observed_existing_design_reference`, and `missing`. I did **not** convert a construction depth into an absolute rail elevation unless an absolute source elevation was independently present.

## Line 2 — strongest source, but datum normalization remains unresolved

TTC's Line 2 ATC package is the best source discovered for reconstructing an actual longitudinal profile. Its CBTC System Overview explicitly references **16 track charts**, including W8RT-932-3 through -20 and WRT-3537-1 through -7. citeturn343248search1turn885538search1

The indexed profile sheets are genuine longitudinal engineering charts rather than schematic maps. For example, **W8RT-932-4-B** shows Christie, Bathurst, Spadina and Sherbourne together with a continuous vertical profile and explicitly states **“ELEVATIONS SHOWN ARE TO CITY DATUM.”** citeturn343248search0 **W8RT-932-6** covers the Greenwood–Coxwell–Woodbine section and likewise contains a longitudinal profile referenced to City Datum. citeturn885538search0 **W8RT-932-19/1** covers the Warden-to-Kennedy end, with chainage roughly 860–940, a vertical scale labelled roughly 400–600, and a published plotting scale of 1 inch = 400 feet horizontally and 1 inch = 40 feet vertically. citeturn905091search6

The archival RCCAO material supplies an independent set of Line 2 depth controls. The recovered values are:

| Line 2 station | Documentary depth/height |
|---|---:|
| St George | 40 ft below surface |
| Bay | 46 ft lower level; 32 ft upper level |
| Bloor-Yonge | 45 ft below surface |
| Sherbourne | 40 ft |
| Broadview | 40 ft |
| Chester | 45 ft |
| Pape | 45 ft |
| Donlands | 33 ft |
| Greenwood | 32 ft |
| Coxwell | 35–40 ft |
| Woodbine | 40 ft |
| Spadina | 37 ft |
| Bathurst | 35 ft |
| Christie | 40 ft |
| Ossington | 40 ft |
| Dufferin | 30 ft |
| Lansdowne | 36 ft |
| Dundas West | 40 ft |
| Main Street | 39 ft |
| High Park | 24 ft |
| Runnymede | 33 ft |
| Jane | 44 ft |
| Old Mill | 29 ft at the west end; most of the station is above the Humber Valley |
| Royal York | 32 ft |
| Victoria Park | station structure reported 18 ft above street level |

These values come from TTC construction-contract material summarized from the City of Toronto Archives; they are **local depth or structural-height controls, not elevations above sea level**. citeturn855542view1turn855542view2turn855542view3turn855542view4

The major unresolved issue is the legacy **City Datum**. Because the track charts explicitly use City Datum, it would be unsafe to treat their ordinate values as CGVD28 or CGVD2013 without a primary survey definition. The package therefore preserves those charts as raw-datum sources rather than applying an assumed offset. citeturn343248search0turn885538search0

I was not able to perform the requested calibrated vector/pixel extraction of every plotted Line 2 vertex. The PDF is large enough that the browser's PDF renderer/index exposed individual sheets and metadata but the underlying PDF could not be transferred into the local computation runtime. Consequently, the dataset contains the complete chart manifest and documentary controls, but not invented point-by-point elevations read from low-resolution search previews.

## Line 5 — continuous design-profile coverage is substantially recoverable

The 2010 Eglinton Crosstown Environmental Project Report contains actual **plan-and-profile engineering drawings** with separate horizontal and vertical scales. Sheet T12, for example, covers STA 110+000–110+350 and provides a 0–20 m horizontal scale and 0–4 m vertical scale. citeturn783880search2 Sheet T16 covers STA 111+400–111+750 through Chaplin. citeturn885088search0 Sheet T19 covers STA 112+450–112+800. citeturn337065search0 The complete EA also exposes T3, STA 106+850–107+200, with 1:1000 horizontal and 1:400 vertical scales. citeturn513091search0

The package records the verified T12–T28 tunnel-series coverage from **STA 110+000 through STA 115+950**, plus T3 and west-surface sheet W15R. That is 19 positively identified profile sheets. The station-centre chainages recovered from the 2010 special-trackwork drawing are particularly valuable because they let the profile be registered against named stations:

| Current station | 2010 design name | Design chainage |
|---|---|---:|
| Keelesdale | Keele | 106+700 |
| Caledonia | Caledonia | 107+460 |
| Fairbank | Dufferin | 108+780 |
| Oakwood | Oakwood | 109+420 |
| Cedarvale | Eglinton West / Allen | 109+990 |
| Forest Hill | Bathurst | 110+860 |
| Chaplin | Chaplin | 111+520 |
| Avenue | Avenue | 112+300 |
| Eglinton | Yonge | 113+140 |
| Mount Pleasant | Mt Pleasant | 113+920 |
| Leaside | Bayview | 114+960 |
| Laird | Laird | 116+040 |

These chainages are printed directly on the 2010 design diagram; several station names have subsequently changed. citeturn783880search1turn843057search36

The most useful absolute Line 5 numerical control recovered is at **Eglinton/Yonge**. The 2010 longitudinal station section shows:

- existing pedestrian-tunnel level: **156.06 m**, paired with relative level −5.90 m;
- LRT mezzanine level: **146.83 m**, paired with −15.13 m;
- LRT platform level: **141.88 m**, paired with −20.08 m.

Those paired values imply a drawing zero/reference elevation of **161.96 m**. The drawing explicitly labels 141.88 m as **LRT PLATFORM LEVEL**, not top-of-rail, so the dataset does not falsely relabel it TOR. citeturn603191search4

The EPR also establishes that underground stations used a low-floor centre-platform arrangement and gives typical station vertical geometry, but those generic dimensions are not sufficient to turn every station into an absolute rail elevation. citeturn603191search2

The limitation is again digitization rather than source availability: I could inspect the rendered profiles and verify the graph scales, stationing and sheet extents, but the original PDF/vector payload could not be brought into the computation environment. I therefore stopped short of emitting hundreds of pseudo-precise profile points based on screenshots. For a geometry-critical 3D simulation, that is preferable to contaminating the model with ±metre eyeballed coordinates presented as survey-quality data.

## Line 1 — documentary controls plus one strong TYSSE TOR profile control

For the 2017 Toronto–York Spadina Subway Extension, the strongest numerical discovery is the Highway 407 geo-engineering report. It states that the design was based on TTC's **TYSSE Alignment Plan and Profile drawing A0328-G3200** and gives top-of-rail directly: approximately **175.0 m at STA 18+182** at the south end of the Highway 407 station box, rising to approximately **176.5 m at STA 18+341** at the north end. citeturn283235search0turn283235search2 These values are preserved as raw design TOR controls because the accessible excerpt did not explicitly identify the vertical datum.

The RCCAO archival summary provides substantial additional Line 1 depth controls. St Andrew is reported 44 ft deep, Osgoode 37 ft, St Patrick 40 ft and Queen's Park 32 ft; St George's Line 1 level is 21 ft below the surface. citeturn855542view0turn855542view1 On the northern Yonge extension, Lawrence's north end is 21.3 m deep, the Glen Echo/Yonge tunnels exceed 28 m depth, York Mills' north end is 15.8 m, Sheppard's south end is 18.9 m, and Finch's excavation is 11.7 m below the surface. citeturn855542view4turn855542view5 On the Spadina section, Dupont is 38 ft deep and St Clair West is explicitly **50 ft at track level**. citeturn855542view5turn855542view6

The same archival appendix says the material was summarized from **City of Toronto Archives, Fonds 16, Series 836, Subseries 2, File 33, Box 380746, Folio 11**. That is the most specific archival pointer recovered for acquiring original contract material rather than relying indefinitely on the secondary summary. citeturn855542view0

I did not find a publicly downloadable equivalent of the Line 2 track-chart set covering the entire older Line 1. The TYSSE evidence proves that at least one detailed alignment/profile drawing exists, while public engineering reports expose isolated numerical controls rather than the entire profile. citeturn283235search0

## Datums, coordinates and terrain

The City of Toronto still explicitly specifies **CGVD28, Pre-1978 Adjustment** in engineering-survey and development-support requirements. citeturn843057search39turn843057search24 Ontario, meanwhile, adopted **CGVD2013** as its official modern vertical datum, while retaining CGVD28 for legacy applications during transition. citeturn843057search12turn843057search13 Ontario also states that conversion between CGVD28 and CGVD2013 is performed using the official national transformation grids/tools; it is not appropriately represented as a universal constant offset. citeturn843057search17

The public Ontario LiDAR-derived DTM is a bare-earth raster intended for terrain elevation work, and therefore is an appropriate surface control source once a station coordinate is known. citeturn843057search14 TTC's current GTFS is publicly published and contains the stop geometry needed to seed that sampling process. The current feed was being fetched successfully by Transitland in November 2026. citeturn999265search0

I could **not execute the GTFS ZIP download or the Ontario ImageServer point queries from the local artifact runtime**. Accordingly, the station CSV contains null coordinate and terrain-elevation fields rather than synthetic terrain values. The included [sample_coords_and_dtm.py](sandbox:/mnt/data/ttc_elevation_research/sample_coords_and_dtm.py) performs that missing step reproducibly in an internet-enabled Python environment and keeps failed/unmatched results null.

This means the package does **not yet contain actual sampled terrain values for all 94 station-line records**. Claiming otherwise would violate the requested requirement not to substitute unverified ground elevations.

## What is usable now

For the simulation, the highest-confidence controls are the **Line 2 engineering profile documents in raw City Datum**, the **TYSSE Highway 407 Line 1 TOR values**, the **Line 5 design chainage system and Eglinton/Yonge absolute station-section elevations**, and the RCCAO construction-depth observations. citeturn343248search0turn283235search0turn603191search4turn855542view0

The package deliberately does not yet supply a “final elevation for every station” column. There are not enough resolved absolute controls to justify one without silently combining incompatible datums or subtracting approximate excavation depths from unsampled terrain. The present dataset is instead structured so that verified controls can be progressively normalized without destroying provenance.

The next genuinely missing inputs are narrowly defined: the original/high-resolution Line 2 charts or equivalent PDF extraction access; TTC/City documentation defining the exact legacy **City Datum** used on those charts; the full TYSSE A0328-G3200 profile and corresponding older Line 1 profile drawings; executable access to TTC GTFS and Ontario DTM services for the 94 station-line records; and, where no public engineering profile exists, TTC engineering records through FOI or an archives visit. No FOI request, archives visit or physical field measurement was performed in this research run.