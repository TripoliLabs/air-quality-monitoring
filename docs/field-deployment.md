# Field deployment: where nodes and gateways go

How to place nodes and the gateway in Tripoli, what the rules are based on, and what
is still an assumption. Try a layout in the [gateway planner](planner.md) before
going out.

Nothing here replaces a test on the street. Concrete, steel and hills decide the real
result. See [Before fixing any site](#before-fixing-any-site).

## Nodes

### Height and position

These come from the EU air quality directive (2008/50/EC, Annex III, as amended by
2015/1480), which is the usual reference for siting a monitor.

| Rule | Value |
|---|---|
| Inlet height above the ground | 1.5 to 4 m. Higher only with a recorded reason |
| Distance from the kerb, for a traffic site | At most 10 m |
| Distance from a large junction | At least 25 m |
| Air around the inlet | Free to flow. Not in a corner or under a canopy |
| What one traffic site represents | At least 100 m of street |

The node measures the air people breathe, so it stays low. A node on a rooftop reads
cleaner air than the street below it.

### Spacing

One node every 100 m is more than fine dust needs.

- A traffic site represents **at least** 100 m of street, so 100 m is the smallest
  spacing that makes sense, not the target.
- The US EPA's network design rules (40 CFR Part 58, Appendix D) treat a
  neighbourhood, 0.5 to 4 km across, as the right scale for typical PM2.5 levels.
- A review of 41 roadside studies (Karner, Eisinger and Niemeier, 2010) found that
  particle mass shows no trend with distance from a road, while gases and ultrafine
  particle counts fall to background within 115 to 570 m.

**Working rule: about one node per 0.5 to 1 km, chosen by type of place, not on a
grid.** This spacing is our judgment from those sources. None of them states it.

For the first three nodes, pick three different kinds of place: a busy street, a quiet
residential street, and somewhere near a known source such as a generator cluster or
the port.

### Mounting

- **Antenna vertical**, with 30 to 50 cm clear of metal on all sides. One wavelength
  at 868 MHz is about 35 cm.
- **Not flat against** a railing, pole, water tank, AC unit or wall. Use a stand-off
  arm. Metal next to the antenna blocks one direction and detunes it.
- **Not inside a metal box.** Use a plastic enclosure.
- **On the side facing the gateway.** Reinforced concrete has steel in it and blocks
  the signal.
- **Away from sun-heated metal and walls**, which warm the temperature sensor.
- **GPS antenna** with a view of the sky.
- **Never power a node without its antenna.** Transmitting into nothing can damage
  the radio.

Metal does not corrupt data or shift the frequency. It only weakens the signal.

## Gateway

The gateway goes high, well above the nodes. Radio at 868 MHz needs a clear path, and
the nodes are down among buildings.

- **Pick high ground that looks over the area.** Abu Samra, on the edge facing the
  lower city and Mina, sees far more than a tall building down on the flat.
- **Expect shadows.** A gateway on a hill does not see behind the hill or down into
  the river valley below it. Those areas may need a second gateway.
- **Mast at the roof edge** on the side facing the nodes, antenna at the very top,
  above the parapet and above nearby tanks and dishes. Not in the middle of the roof.
- **Keep the stock antenna.** A high-gain antenna (8 dBi or more) sends a thin flat
  beam that passes over nodes that are close and far below. It would also push the
  gateway over the legal power limit.
- **Short, thick antenna cable** (low-loss, such as LMR-400). A long thin cable can
  lose more signal than any mounting mistake.
- **Ground the mast** and fit a lightning arrester on the antenna cable.

One high site first. Add a second only where measurements show weak links.

## Radio rules in Lebanon

| | |
|---|---|
| Band | 863 to 870 MHz |
| Power limit | 25 mW e.i.r.p. (14 dBm), antenna included |
| Exception | 869.4 to 869.65 MHz: 500 mW |
| Source | TRA specification TRATS013 v1.0, marked "DRAFT, October 2007" |
| Standard it cites | ETSI EN 300 220-3 |

- **Node:** the firmware sends at 12 dBm. With the stock antenna, assumed to be about
  2 dBi, that is 14 dBm.
- **Gateway:** downlink power is left at ChirpStack's regional default
  (`deploy/chirpstack/region_eu868.toml`). Whether that stays within the limit once
  the antenna is counted has not been checked.

## What is still an assumption

| Assumption | Tracked in |
|---|---|
| The T-Beam's stock antenna is about 2 dBi | #74 |
| The gateway's antenna is 3 dBi (one retailer says so; Dragino gives no figure) | #74 |
| The gateway's transmit power is within the limit | #74 |
| The 25 mW limit is e.i.r.p. and not e.r.p.; no duty-cycle rule beyond the EU's 1% | #79 |
| Real coverage from the chosen gateway site | #73 |
| The first three node sites | #75 |

## Before fixing any site

Carry one node to each planned spot, hold it at mounting height with the antenna
vertical, and read the signal in ChirpStack. Keep at least 10 dB of margin. The full
procedure is in #73.

## Sources

- [Directive 2008/50/EC, Annex III](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:02008L0050-20150918)
- [40 CFR Part 58, Appendix D](https://www.ecfr.gov/current/title-40/chapter-I/subchapter-C/part-58/appendix-Appendix%20D%20to%20Part%2058)
- [Karner, Eisinger, Niemeier (2010), Near-Roadway Air Quality](https://itspubs.ucdavis.edu/publication_detail.php?id=1419)
- TRA Lebanon, TRATS013 v1.0, Short Range Devices
