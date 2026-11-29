# Firmware — air-quality node

ESP32 firmware for the LILYGO T-Beam V1.2 (ESP32 + SX1276, EU868). It samples the
PMS7003 and BME280, encodes the 13-byte payload, sends it as a LoRaWAN uplink
(OTAA) and deep-sleeps.

Toolchain: ESP-IDF 6.1 and RadioLib 7.8. RadioLib is pinned once, in
`main/idf_component.yml`, and `main/CMakeLists.txt` is the single source list —
both build routes below use them.

## Layout

| Path | What |
|------|------|
| `core/` | Portable C: sensor HAL, payload codec, downlink config, remote-config state, health report (host- and target-buildable) |
| `adapters/esp32/` | On-target drivers: PMS7003, BME280, AXP2101 PMU, LoRaWAN, NVS config store |
| `src/main.cpp` | On-target entrypoint |
| `main/` | ESP-IDF `main` component (source list + RadioLib dependency) |
| `sim/`, `test/` | Host simulator and unit tests |

## Host tests (no hardware)

```bash
make -C firmware test
```

This includes `test/test_vectors.c`, which runs the payload encoder, the
downlink parser, the config report and the health report against the test vectors in
`packages/telemetry-codec/vectors/`.
The TypeScript codec's tests read the same files, so a payload or downlink
change made on one side only fails CI. Change the vectors first, then both codecs.

## Build

```bash
# PlatformIO — the route used to flash a board
cd firmware
pio run -e tbeam-v12

# or: idf.py in the official ESP-IDF container, nothing to install
scripts/firmware-esp32-build.sh      # from the repo root
```

PlatformIO needs Python's `venv` module. On Ubuntu/Debian:
`sudo apt install python3-venv`.

## LoRaWAN keys

The DevEUI, JoinEUI and AppKey are compile-time values that default to all
zeros, so **a board flashed without them cannot join**. Create the device in
ChirpStack first, then pass its values at build time. Never commit them.

```bash
export PLATFORMIO_BUILD_FLAGS='-DAQ_LORAWAN_DEV_EUI=0x70B3D57ED0060001ULL -DAQ_LORAWAN_JOIN_EUI=0x0000000000000000ULL -DAQ_LORAWAN_APP_KEY_BYTES={0x00,0x11,0x22,0x33,0x44,0x55,0x66,0x77,0x88,0x99,0xAA,0xBB,0xCC,0xDD,0xEE,0xFF}'
```

Keep each `-D...` free of spaces (PlatformIO splits the variable on whitespace)
and write the AppKey as 16 comma-separated bytes, in the order ChirpStack shows it.

## Flash and monitor

With the board on USB and the keys exported as above:

```bash
cd firmware
pio run -e tbeam-v12 -t upload
pio device monitor
```

A healthy first boot logs the PMU coming up, `initializing SX1276 radio`,
`new OTAA join`, then `uplink sent`.

## Remote configuration

The sample interval and the PM2.5 and temperature calibration offsets can be
changed from the server without a reflash. Queue a downlink on fPort 10 in
ChirpStack (`encodeDownlink()` in `packages/telemetry-codec` builds the bytes).
The node:

1. receives it in the receive window after its next uplink and applies it at
   once, so the new interval already governs the sleep that follows;
2. stores it in NVS, so it survives a power cut;
3. wakes about 2 minutes later and sends a config report on fPort 11 instead of a
   reading: the result of the command and every active setting. Ingestion caches
   it in Redis as `sensor:config:<devEui>`.

| Setting | Command | Accepted range |
|---------|---------|----------------|
| Sample interval | `setInterval` | 120 s to 6 h |
| PM2.5 offset | `setPmOffset` | ±50 µg/m³ |
| Temperature offset | `setTempOffset` | ±10 °C |

A value outside the range is rejected: the node keeps its setting and its report
says `out_of_range`. A failed report is not retried, so if no report arrives,
send the command again. After a cold boot the node also sends one report, after
its first reading, with the settings it loaded from flash. The logic lives in
`core/aq_config.c`, so the host build and the simulator run the same decisions.

## Health report

LoRa carries a few dozen bytes, so a node cannot send logs. Instead it sends a
16-byte health report on fPort 12 after every real boot (power-on, crash, reset
button; not a wake from deep sleep) and then once a day. It is its own short
wake, about 2 minutes after the uplink before it, so it never replaces a
reading; a pending config report goes first.

| Bytes | Field |
|-------|-------|
| 0 | report version (1) |
| 1–3 | firmware version, major.minor.patch (`AQ_FW_VERSION_*`, override with `-D`) |
| 4 | why it last booted: 0 unknown, 1 power on, 2 reset button, 3 software, 4 crash, 5 watchdog, 6 brownout, 7 deep sleep, 8 other |
| 5–8 | uptime since that boot, minutes (uint32 LE) |
| 9–10 | particle sensor read failures since boot (uint16 LE) |
| 11–12 | temperature/humidity sensor read failures since boot (uint16 LE) |
| 13 | LoRaWAN join attempts since boot (uint8) |
| 14–15 | uplinks that failed to send since boot (uint16 LE) |

Counters stop at their maximum instead of wrapping. The logic lives in
`core/aq_health.c`; the shared vectors are in
`packages/telemetry-codec/vectors/health.csv`.

On the server, ingestion stores the report with the radio side of every uplink
(signal and SNR from the strongest gateway, and lost uplinks from gaps in the
frame counter) in the `node_health` table. The API serves it at
`GET /sensors/health`, and the dashboard's Network page shows it, with warnings
for a node that restarts often or recently crashed, loses more than 10% of its
messages, or has a weak signal.

## Wiring the sensors (T-Beam V1.2)

No extra board is needed: the header has a pin for every sensor wire. Pin roles
below are from LilyGO's [V1.2 schematic](https://github.com/Xinyuan-LilyGO/LilyGo-LoRa-Series/blob/master/schematic/LilyGo_TBeam_V1.2.pdf).
The V1.2 header order differs from the widely shared V1.1 pin map (21 and 22,
for example, are swapped), so go by the labels printed on the board.

| Header | Pins (schematic order) |
|--------|------------------------|
| U12 | VSYS · GND · 2 · 13 · 14 · 25 · 33 · 32 · 35 · 15 · RST · 39 · 36 |
| U14 | TX · RX · 23 · 4 · 0 · GND · 3.3 V · GND · 22 · 21 · 3.3 V · LoRa DIO2 · LoRa DIO1 |

| Part | Connection |
|------|------------|
| BME280 | VCC → 3.3 V · GND → GND · SDA → 21 · SCL → 22 (I2C address 0x76; CSB and SDO left free) |
| MiniBoost 5 V | IN → the other 3.3 V pin · GND → GND · OUT → PMS7003 VCC |
| PMS7003 | VCC → MiniBoost OUT · GND → MiniBoost GND · TX → 13 · RX ← 14 (3.3 V logic) |

That uses 3 GND pins (one each) and both 3.3 V pins; nothing is spliced. The
sensors connect through 4-pin JST-XH plugs so a broken one can be swapped on the
pole.

**Power.** Both 3.3 V pins come from the AXP2101's DCDC3 rail (`VCC_2_5V` on the
schematic). `esp32_pmu_init()` sets it to 3.3 V and switches it on at every boot,
and logs a warning if the read-back doesn't match. The rail stays on through
deep sleep: switching it off would leave the unpowered BME280's I2C pull-ups
dragging the shared bus, which the PMU itself sits on, towards ground. The
PMS7003's fan is put to sleep with a serial command between readings instead.

Two pins to avoid for power:

- **"5V" (VSYS)** is the PMU's system rail. It follows the battery at night and
  rises towards the USB/panel voltage in the sun, so it is not a steady 5 V.
- There is **no battery pin** on the header.

The MiniBoost draws roughly 170 mA from the 3.3 V rail while the PMS7003's fan
runs (about 100 mA at 5 V); to be measured on the bench.

## Radio power (Lebanon)

Lebanon's TRA specification for short-range devices (TRATS013) allows 25 mW
e.i.r.p. (14 dBm) across most of 863–870 MHz, less than the 16 dBm the EU868
plan permits. The node sets its transmit power to 12 dBm at every wake
(`AQ_LORA_TX_POWER_DBM`), which with the T-Beam's stock antenna (about 2 dBi)
stays within 14 dBm e.i.r.p. The 2 dBi figure is an assumption: LilyGO publishes
none (issue #74). Re-check this if a higher-gain antenna is fitted.
The TRA's published notes on duty cycle and licensing for this band are
incomplete; keep the EU868 1% duty cycle, which the firmware already respects.

## Running without sensors

A node whose sensors have all failed, or a bench board with none wired, still
joins and sends every interval. The payload carries the battery voltage with
every sensor-presence bit clear, so ingestion logs a heartbeat and stores no
reading. This keeps a node with a dead sensor reachable for config downlinks and
visibly alive. ChirpStack shows the join and the uplinks, which is enough to test
the radio path on its own.

## Flashing from WSL

Pass the board's USB port into WSL with `usbipd` (from an administrator
PowerShell: `usbipd bind --busid <id>` then `usbipd attach --wsl --busid <id>`).
The link is unreliable at the default 921600 baud; flash with
`PLATFORMIO_UPLOAD_SPEED=230400`.

## Hardware verification status

Verified on a LILYGO T-Beam V1.2 868 MHz (SX1276, AXP2101) against a Dragino
DLOS8N gateway and ChirpStack: PMU bring-up, radio init on the default pin map,
OTAA join, and an uplink on fPort 2 decoded by ingestion.

Not yet verified on hardware: the sensor rail (DCDC3) on the header's 3.3 V
pins, the PMS7003 UART and BME280 I2C drivers with real sensors attached,
battery readings, deep-sleep current, session restore across wake cycles, and
remote configuration (a downlink applied, reported on fPort 11 and kept across a
power cut), and the health report on fPort 12 (reset reasons and uptime as the
board reports them). The SX1262 variant of the T-Beam needs a different radio class and
pin map.
