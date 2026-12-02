# Sensor box 3D model and renders

`node.py` builds the whole sensor box in Blender, checks that no two parts
collide, and renders the stills used in the white paper and the explode/assemble
animation and placement scenes on the home page.

## What is modelled

| Part | Source |
|------|--------|
| LILYGO T-Beam V1.2 | LilyGO's own STEP (`dimensions/T-Beam-V1X.7z` in [LilyGo-LoRa-Series](https://github.com/Xinyuan-LilyGO/LilyGo-LoRa-Series)) |
| Adafruit MiniBoost 5 V 1 A | Adafruit's STEP (`4654 MiniBoost 5V` in [Adafruit_CAD_Parts](https://github.com/adafruit/Adafruit_CAD_Parts), MIT) |
| PMS7003 | Modelled: 48 × 37 × 12 mm, inlet and outlet on the front face |
| BME280 breakout | Modelled: purple 6-pin board, 15 × 11.5 mm |
| Solar panel | Modelled: 136 × 110 mm (typical 5 V 2 W panel; measure ours) |
| Printed box | Our design: 112 × 84 mm footprint, sealed top room, louvred bottom room |
| Wiring | Eight wires from the T-Beam's header pins (per the V1.2 schematic) through a grommet; the MiniBoost in clear heat-shrink in the sensor room |
| DLOS8N gateway | Modelled from Dragino's 2D enclosure drawings (DLOS8 Enclosure-01..03): 260 mm tall, 91 × 82 mm, round front, flat back plate. Dragino publishes no 3D model or internal layout, so only the outside is drawn. Per Dragino's product photos, the fibreglass antenna clamps to the pole on its own and joins the gateway by a short coax into the bottom end cap |

The T-Beam has one LoRa antenna, on the gold right-angle SMA jack on top of the board,
which points off the board's long edge. LilyGO's file draws a whip and swivel at the
board's end instead; we drop them and draw the antenna on the jack. The board is turned so
the jack faces the front wall: the antenna screws on through that wall and turns up, away
from the pole. The panel lead comes in through a gland in the right wall, behind the board,
into the micro-USB socket.

The board sits on four printed posts under its mounting holes: 2.0 mm, for M2 screws,
95.1 × 27.7 mm centre to centre (`TB_HOLES` in `node.py`, taken from LilyGO's STEP).

## Run

Blender 4.4, headless. The STEP files are not committed; download them and convert
to glTF first (needs `cadquery-ocp`):

```bash
pip install cadquery-ocp
python step2glb.py T-Beam-V1X-PCB.stp cad/tbeam.glb
python step2glb.py "4654 MiniBoost 5V.step" cad/boost.glb

blender -b --python node.py -- cad out check          # collision check
blender -b --python node.py -- cad out stills parts   # white paper images
blender -b --python node.py -- cad out scrub          # 60 frames + labels.json for the website
blender -b --python node.py -- cad out gw_check gw_stills gw_scrub   # the gateway
```

### Website renders (Cycles)

The home page uses photoreal renders: Cycles on the GPU (OptiX), AgX colour,
soft area lights and a shadow-catcher floor, with the studio HDRI only in the
reflections.

```bash
blender -b --python node.py -- cad out hq_node hq_gw       # 60-frame explode sequences + labels.json
blender -b --python scenes.py -- cad out node.py street roof balcony   # placement scenes
```

`hq_node` (1600 px) and `hq_gw` (1200 × 1600 px) replace `scrub` and `gw_scrub`
for the website. Encode two WebP sets: full size (quality 86) into `.../hi/` and
half size (quality 80) into `.../lo/`, under `apps/dashboard/src/assets/node/` and
`.../gateway/`, and copy `labels.json` beside them. The site loads `hi` only on sharp
screens with a good connection.

`scenes.py` loads `node.py` and places the hardware in Tripoli settings under a
physical sky: a sensor on a street lamp post under generator cables, the gateway
clamped to a roof's parapet above a busy street, and a sensor on a balcony post
among plants and washing. Add `--preview`
for quick drafts. Scenes render at 2880 × 1800 with 512 samples; encode each at
2880, 1800 and 960 px wide (WebP, quality 90, 90 and 85) into
`apps/dashboard/src/assets/places/`. The 2880 px version is offered only on a good
connection.

`check` prints `COLLISIONS []` when nothing intersects. Intended contacts (a wire
ending in its plug, the lid on the walls, the gland through its hole) are listed
in `ALLOW` and printed object by object, so they can be reviewed too.

`scrub` renders the box opening in 60 transparent frames and writes where each
part's label belongs in every frame. Convert them to WebP (quality 72) and copy
them with `labels.json` to `apps/dashboard/src/assets/node/`. The About page
scrubs through them as the reader scrolls (`NodeScroll.vue`).
