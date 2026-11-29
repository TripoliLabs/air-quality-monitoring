# Gateway planner

A map tool for deciding where gateways and nodes go. You place them, and it tells you
which links should work, judged from the ground and the buildings between the two
antennas. It can also propose gateway sites and better spots for a node.

It lives at `/planner` on the website. It is not in the navigation: it is a working
tool for the team.

It is an estimate. Use it to choose where to go and test, then test with a real node
(issue #73).

## Who can use it

| | Open the planner | See plans | Change plans |
|---|---|---|---|
| No access key | Sign-in screen only | Only a plan shared by link, read-only | No |
| Viewer key | Yes | All | No |
| Editor key | Yes | All | Yes |

- **Everyone has their own key.** Each key carries a name, so every plan shows who saved
  it last. A key can be revoked on its own, at once.
- **Two people cannot overwrite each other.** A save says which version it started from.
  If someone else saved in between, the save is refused and you choose: keep yours as a
  copy, or drop yours and load theirs.
- **Sharing by link.** An editor can mark a plan "anyone with the link can look". That
  gives read-only access to that one plan. Nothing else becomes visible.

### How sign-in works

You paste your key once. The server answers with a cookie that the page's scripts
cannot read (HttpOnly, SameSite=Strict, Secure in production), valid for 30 days. The
key itself is never kept in the browser's storage.

The server stores only a SHA-256 of each key, so a copy of the database opens nothing.
Keys are 256 random bits. A change sent with the cookie is accepted only when it comes
from the site's own pages.

### Minting and revoking keys

Only the holder of the server's admin key (`ADMIN_API_KEY` in `/opt/atrigrid/.env`)
can do this.

```bash
export ATRIGRID_ADMIN_KEY=...            # the server's admin key
node scripts/planner/cli.mts key new "Hadi" editor       # prints the key once
node scripts/planner/cli.mts key new "Visitor" viewer
node scripts/planner/cli.mts key list
node scripts/planner/cli.mts key revoke <id>
```

Send each person their key privately. It cannot be read again; if it is lost, revoke
it and mint a new one.

**A key for a tool or an AI assistant.** Mint it straight into a file, so it is never
shown on screen:

```bash
node scripts/planner/cli.mts key new "Assistant" editor --save
```

It is written to `~/.config/atrigrid/planner-token`, readable only by you. The
command-line tool reads it from there.

## Using the map

- **3D, Buildings and Relief** switches, top corner of the map. Relief colours the
  ground by height, pale green by the sea to brown on the high ground, and draws
  contour lines: every 100 m from afar, every 50 m closer, every 10 m close in. The
  relief and the buildings are drawn from the same data the calculation uses.
- **Move the pointer** over the map to read the ground height and the building height.
- **Add gateway / Add node**, above the map, then click where it goes. The tool stays
  on, so keep clicking to place more; press Done or Escape to finish. Drag a marker to
  move it.
- **Select a site** to open its panel: name, antenna height, and whether that height
  is measured from the ground (a pole, a wall, a balcony) or from the roof of the
  building under it. On a building, **Where on the building** sets both in one step:
  street level, a floor (3.2 m each), or the roof on a 3 m mast.
- **In 3D a marker stands at its antenna's height.** A gateway on a roof sits on top
  of the building, with a thin stem down to its spot on the ground and its height
  above the street written on it. A node shows its height when picked or pointed at.
- **A node's colour** is its best link: green good, amber weak, red none.
- **Select a node** to see its link to every gateway. The strip under the map opens
  into a cross-section of the path; it stays open or closed as you left it.
- **Select a gateway** and press "Show coverage" for a map of where a node at street
  level would have a link.
- **Remove** a site with the cross in the list, the button in its panel, or the Delete
  key. **Clear all** empties the map.
- **Undo and Redo** cover everything placed, moved, removed or changed, including
  Clear all. They do not cover the plan's name or who may see it.
- **Save** with the button or Ctrl+S. The bar shows whether there are unsaved changes.
- **More** (the three dots) holds sharing by link, downloading the plan as a file,
  and deleting it.

| Key | Does |
|---|---|
| G | Add gateways |
| N | Add nodes |
| V or Escape | Back to selecting |
| Delete | Remove the selected site |
| Ctrl+Z | Undo |
| Ctrl+Shift+Z or Ctrl+Y | Redo |
| Ctrl+S | Save |

### Suggestions

- **Gateways** tries the highest rooftop in every block. With nodes in the plan it
  looks within 2.5 km of them and picks the roofs that reach the most nodes. With no
  nodes yet it judges street points in the part of the map you are looking at. Each
  further suggestion is the roof that adds the most to the ones before it.
- **Nodes** needs at least one gateway. It finds street spots with a good link, at
  least the chosen distance apart (500 m unless changed) and at least 100 m from a
  gateway, starting near the gateways and working outwards. It spreads nodes evenly
  over what the gateways reach. It knows nothing of traffic or industry: which
  streets matter is for people to decide.
- **Add one, several, or all.** Adding a suggestion leaves the others in place.
- **The same plan and the same area give the same answer every time.** The dashed
  box on the map shows the area that was searched. For gateways with no nodes placed,
  that area follows the map view, lined up on a 600 m grid, so a small pan or zoom
  does not change the answer but a different part of the city does.
- **Find a better spot**, on a node, looks within 80 m for a place with a better link
  and tells you if raising the antenna (up to 15 m) would fix it.

A suggestion is a place to go and look at. It does not know who owns the roof, whether
there is power, or whether you can get up there.

## How it is worked out

For each gateway and node pair:

1. Sample the straight line between the two antennas every 5 m. At each point take
   the ground height plus the building height. The Earth's curve is included.
2. **Line of sight.** Compare the line with the first Fresnel zone, the space around it
   that radio needs. At 868 MHz that is 13 m wide in the middle of a 2 km path.
   Clear means 60% of it is free everywhere. Blocked means something crosses the line.
3. **Loss.** Free-space loss, plus diffraction over up to three obstacles (the Deygout
   method with ITU-R P.526 knife edges).
4. **Clutter allowance.** 10 dB by default, taken off every path that is not clear.
   Without it the model comes out about 13 dB more hopeful than the Okumura-Hata urban
   formula (50 m gateway, 3 m node, 2 km). Field tests should replace this number.
5. **Signal each way.** The weaker direction decides. Joining, confirmations and remote
   settings all need the downlink.
6. **Verdict.**
   - Good: some spreading factor works with the fade margin (10 dB) kept.
   - Weak: it works at SF12 but with less than the margin.
   - No link: below what the radio can decode.

Default radio figures: node 12 dBm with a 2 dBi antenna, gateway 11 dBm with a 3 dBi
antenna and 0.5 dB of cable. That keeps both at or under Lebanon's 14 dBm limit. The
antenna gains are assumptions (issue #74). Receiver limits are the SX1276's, from its
datasheet, for both directions; the gateway's radio is a little better.

Buildings within 12 m of either antenna are left out, because the antenna is fixed to
one of them.

### What it does not know

- Reflections between buildings, which often help in streets.
- Trees, walls, balconies, water tanks, the inside of buildings.
- Roof shapes: each building is a flat block of one height.
- Interference from other transmitters.

## The data

| What | Source | Detail | Licence |
|---|---|---|---|
| Ground height | Copernicus DEM GLO-30 | 30 m grid | Free with attribution |
| Building outlines and heights | GlobalBuildingAtlas | 29,820 buildings | Heights CC BY-NC 4.0; outlines ODbL and CC BY-NC 4.0 |
| Average building height | GHSL GHS-BUILT-H R2023A | 100 m squares, 2018 | CC BY 4.0 |
| Tagged heights and floors | OpenStreetMap | 236 buildings | ODbL |
| Buildings the atlas lacks | OpenStreetMap | 121 buildings, fetched 29 Nov 2026 | ODbL |

The area covered is 34.37 to 34.48 N, 35.78 to 35.92 E: Tripoli, Mina, and the hills
east and south of the city.

**The building heights carry a non-commercial licence.** Atrigrid is a non-profit
civic project, so this fits. Anyone reusing the two files in
`apps/dashboard/public/planner-data/` must respect it. The code is AGPL; these data
files are not.

### How good it is

- **Ground.** Copernicus is accurate to a few metres. It is a surface model, so it
  includes part of the height of buildings. The build takes that back out: from each
  30 m cell it subtracts the built share times the mean building height, never going
  below the lowest ground within 60 m. This is an approximation.
- **Building heights.** The atlas alone rates tall buildings in Tripoli far too low.
  Against the 236 buildings OpenStreetMap has a height or floor count for, it was 7 m
  too low at the median, and blocks of 20 m and more came out near 8 m. The build
  scales the buildings in every 100 m square until their average matches GHSL, which
  brings the median error to +0.4 m. Single buildings can still be several metres off.
  The 236 tagged buildings use their tagged value.
- **Age.** The outlines and heights describe roughly 2018 to 2023. A new tower is not
  in the data, and some older buildings were missed.
- **Missing buildings.** The build adds every OpenStreetMap building the atlas lacks.
  On 29 November 2026 that was 121 buildings: OpenStreetMap had 5,510 here, and 5,389
  were already in the atlas. An added building takes its tagged height, or else the
  typical height of the buildings within about 150 m. A missing building makes links
  behind it look better than they are.

So: trust it for hills and for the general height of a neighbourhood, and treat a link
that only just clears one building as undecided.

### Rebuilding the data

```bash
uv run scripts/planner/build_terrain.py --cache ~/.cache/atrigrid-terrain
```

The first run downloads about 3 GB into the cache folder. It writes
`tripoli.agtp` (ground and building heights, 0.6 MB) and
`tripoli-buildings.geojson.gz` (outlines for the 3D view, 0.9 MB). `--bbox` builds
another area; the building files it downloads cover 30 to 35 N, 35 to 40 E.

### Adding a building that is missing

The data is a fixed file. It does not update by itself.

1. On [openstreetmap.org](https://www.openstreetmap.org), sign in, choose Edit, and
   trace the building over the aerial photo. Tag it as a building and give it its
   number of floors (`building:levels`).
2. Rebuild the data, after deleting `osm-buildings.json` from the cache folder so the
   build fetches OpenStreetMap again.
3. Commit the two files in `apps/dashboard/public/planner-data/`.

## Command line

The same calculation, for scripts and for an AI assistant. It needs Node 24.

```bash
node scripts/planner/cli.mts help
```

| Command | What it does |
|---|---|
| `plans` | Lists saved plans |
| `show <plan>` | Sites and radio settings |
| `analyze <plan>` | Every node against every gateway |
| `link <plan> <gateway> <node>` | One link in detail |
| `suggest-gateways <plan> [--count 3] [--area S,W,N,E] [--apply]` | Best rooftops |
| `suggest-nodes <plan> [--count 5] [--spacing 500] [--apply]` | New node sites with a good link, spaced apart |
| `suggest-node <plan> <node> [--apply]` | A better spot or height |
| `point <lat> <lon>` | Ground and building height there |
| `add`, `move`, `set`, `remove`, `radio` | Change a plan |
| `create`, `export`, `delete` | Manage plans |

`<plan>` is the id of a saved plan, or a JSON file. A file needs no key and no
network, which is handy for trying things. Add `--json` for output a program can read.
`ATRIGRID_API` points the tool at another server; the default is the live site.

Changes made here go through the same version check as the page: if someone saved the
plan in between, the command fails and says so.

## Server

- Endpoints are under `/api/planner` (`apps/api/src/planner/`).
- Two tables in the app database: `planner_members` and `planner_plans`
  (migration `0003_planner`).
- The server stores plans and checks access. It does no radio calculation: that runs
  in the browser and in the command-line tool, from `apps/dashboard/src/lib/planner/`.
- Signing in is limited to ten tries a minute per address.

## Later

- Sign in with a GitHub account instead of a pasted key. This needs a GitHub OAuth app
  to be registered for the site. Keys would stay for tools.
- Calibrate the clutter allowance from the walk test (issue #73).
- A second terrain file if the network grows beyond the area covered.
