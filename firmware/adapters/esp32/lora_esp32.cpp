/**
 * ESP32 LoRaWAN adapter (on-target). Transmits the encoded 13-byte payload as a
 * LoRaWAN uplink via the SX1276 radio on the LILYGO T-Beam V1.2 (EU868, OTAA).
 *
 * Implemented with RadioLib (https://github.com/jgromes/RadioLib), which drives
 * the SX1276 and runs the LoRaWAN MAC (OTAA join → session keys → Unconfirmed
 * Data Up). RadioLib is C++, so this file is .cpp; it exposes the C symbol
 * `lorawan_send()` (lora_esp32.h) that main.cpp calls. Any downlink received in
 * the RX1/RX2 windows after the uplink is handed back to the caller.
 *
 * BUILD GUARD: the real implementation is compiled only when RadioLib's header
 * is on the include path. RadioLib is an ESP-IDF managed component
 * (main/idf_component.yml), so both build routes — PlatformIO
 * (`pio run -e tbeam-v12`) and idf.py (`scripts/firmware-esp32-build.sh`) —
 * compile it. Without it the file falls back to a stub that logs and returns
 * an error.
 *
 * !! HARDWARE VERIFICATION REQUIRED !!  Radio pin map and EU868 sub-band must
 * be verified on the physical board before flashing.
 *
 * SECURITY: DevEUI / JoinEUI / AppKey / NwkKey are compile-time config and
 * default to clearly-fake all-zero placeholders. Real keys are injected at
 * build/flash time (e.g. -DAQ_LORAWAN_APP_KEY_BYTES=... or a private header) and
 * MUST NEVER be committed (see CLAUDE.md "Never commit ... LoRaWAN keys").
 */
#include <stdint.h>

#include "esp_log.h"
#include "lora_esp32.h"

static const char *TAG = "lorawan";

/* ----------------------------------------------------------------------------
 * LoRaWAN OTAA credentials (compile-time). PLACEHOLDERS — override at build time.
 * --------------------------------------------------------------------------*/
#ifndef AQ_LORAWAN_JOIN_EUI
#define AQ_LORAWAN_JOIN_EUI 0x0000000000000000ULL /* a.k.a. AppEUI */
#endif
#ifndef AQ_LORAWAN_DEV_EUI
#define AQ_LORAWAN_DEV_EUI 0x0000000000000000ULL
#endif
/* 16-byte AES keys as brace-init byte lists. */
#ifndef AQ_LORAWAN_APP_KEY_BYTES
#define AQ_LORAWAN_APP_KEY_BYTES                                                                    \
    { 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 }
#endif
/* NwkKey is only used for LoRaWAN 1.1; for 1.0.x (this project, see CLAUDE.md)
 * it is ignored — default it to the AppKey value. */
#ifndef AQ_LORAWAN_NWK_KEY_BYTES
#define AQ_LORAWAN_NWK_KEY_BYTES AQ_LORAWAN_APP_KEY_BYTES
#endif

#if defined(__has_include)
#if __has_include(<RadioLib.h>)
#define AQ_HAVE_RADIOLIB 1
#endif
#endif

#ifdef AQ_HAVE_RADIOLIB
/* ===========================  REAL IMPLEMENTATION  ========================= */
#include <RadioLib.h>
#include <string.h>

#include "esp_attr.h" /* RTC_DATA_ATTR */

/* RadioLib 7.x ships its own ESP-IDF HAL (EspHal, pulled in by RadioLib.h) — no
 * vendored copy needed. SPI host wired to the SX1276 on the T-Beam (VSPI / SPI3
 * on classic ESP32) and its clock — CONFIRM ON HARDWARE. */
#ifndef AQ_LORA_SPI_HOST
#define AQ_LORA_SPI_HOST SPI3_HOST
#endif
#ifndef AQ_LORA_SPI_HZ
#define AQ_LORA_SPI_HZ (2 * 1000 * 1000)
#endif

/* SX1276 radio pin map for the T-Beam V1.x — CONFIRM ON HARDWARE. */
#ifndef AQ_LORA_PIN_SCK
#define AQ_LORA_PIN_SCK 5
#endif
#ifndef AQ_LORA_PIN_MISO
#define AQ_LORA_PIN_MISO 19
#endif
#ifndef AQ_LORA_PIN_MOSI
#define AQ_LORA_PIN_MOSI 27
#endif
#ifndef AQ_LORA_PIN_CS
#define AQ_LORA_PIN_CS 18
#endif
#ifndef AQ_LORA_PIN_RST
#define AQ_LORA_PIN_RST 23
#endif
#ifndef AQ_LORA_PIN_DIO0
#define AQ_LORA_PIN_DIO0 26
#endif
#ifndef AQ_LORA_PIN_DIO1
#define AQ_LORA_PIN_DIO1 33
#endif

/* HAL + radio + LoRaWAN node. Constructed once (static). */
static EspHal s_hal(AQ_LORA_PIN_SCK, AQ_LORA_PIN_MISO, AQ_LORA_PIN_MOSI, AQ_LORA_SPI_HOST,
                    AQ_LORA_SPI_HZ);
static SX1276 s_radio =
    new Module(&s_hal, AQ_LORA_PIN_CS, AQ_LORA_PIN_DIO0, AQ_LORA_PIN_RST, AQ_LORA_PIN_DIO1);
#ifndef AQ_LORA_TX_POWER_DBM
#define AQ_LORA_TX_POWER_DBM 12 /* conducted; ~14 dBm e.i.r.p. with the stock antenna */
#endif

static LoRaWANNode s_node(&s_radio, &EU868);

/* LoRaWAN state persisted across deep sleep in RTC RAM, so we do NOT re-join on
 * every 5-minute wake. A fresh OTAA join per wake is 288 joins/day/device —
 * violating join-backoff, churning DevNonces (risking a network-side reject),
 * and wasting the solar budget on join RX windows. The *nonces* buffer carries
 * the monotonic DevNonce; the *session* buffer carries the derived keys + frame
 * counters. Both survive deep sleep in RTC RAM (lost only on a full power cut,
 * after which a fresh join is correct). RTC RAM is limited — these buffers are a
 * few hundred bytes, well within budget.
 *
 * API NOTE: the getBufferNonces / getBufferSession (and setBuffer...) persistence
 * calls and the RADIOLIB_LORAWAN_..._BUF_SIZE sizes are the RadioLib 7.x LoRaWAN
 * API, matching the 7.8 pin in main/idf_component.yml. */
RTC_DATA_ATTR static uint8_t s_nonces[RADIOLIB_LORAWAN_NONCES_BUF_SIZE];
RTC_DATA_ATTR static uint8_t s_session[RADIOLIB_LORAWAN_SESSION_BUF_SIZE];
RTC_DATA_ATTR static bool s_have_nonces = false;
RTC_DATA_ATTR static bool s_have_session = false;

static bool s_joined = false;
/* OTAA joins tried on this wake (a restored session is not a join). */
static unsigned s_join_attempts = 0;

/* Snapshot the current nonces + session into RTC RAM. */
static void lorawan_save_state(void) {
    memcpy(s_nonces, s_node.getBufferNonces(), RADIOLIB_LORAWAN_NONCES_BUF_SIZE);
    s_have_nonces = true;
    memcpy(s_session, s_node.getBufferSession(), RADIOLIB_LORAWAN_SESSION_BUF_SIZE);
    s_have_session = true;
}

/* Restore a persisted session if we have one, else perform a fresh OTAA join. */
static int lorawan_join(void) {
    uint64_t joinEUI = AQ_LORAWAN_JOIN_EUI;
    uint64_t devEUI = AQ_LORAWAN_DEV_EUI;
    uint8_t appKey[16] = AQ_LORAWAN_APP_KEY_BYTES;
    uint8_t nwkKey[16] = AQ_LORAWAN_NWK_KEY_BYTES;

    ESP_LOGI(TAG, "initializing SX1276 radio");
    int16_t state = s_radio.begin();
    if (state != RADIOLIB_ERR_NONE) {
        ESP_LOGE(TAG, "radio.begin() failed: %d", state);
        return -1;
    }

    s_node.beginOTAA(joinEUI, devEUI, nwkKey, appKey);
    /* Feed back the persisted DevNonce counter + session so activateOTAA() can
     * resume instead of re-joining. */
    if (s_have_nonces) {
        s_node.setBufferNonces(s_nonces);
    }
    if (s_have_session) {
        s_node.setBufferSession(s_session);
    }

    state = s_node.activateOTAA();
    if (state != RADIOLIB_LORAWAN_SESSION_RESTORED) s_join_attempts++;
    if (state != RADIOLIB_LORAWAN_NEW_SESSION && state != RADIOLIB_LORAWAN_SESSION_RESTORED) {
        ESP_LOGE(TAG, "OTAA join failed: %d", state);
        return -1;
    }

    /* Lebanon's TRA allows 25 mW e.i.r.p. (14 dBm) in 863-870 MHz (TRATS013), below
     * the EU868 plan's 16 dBm default. 12 dBm at the radio plus the stock antenna's
     * ~2 dBi stays within it. Re-applied every wake, since ADR can raise it. */
    const int16_t power = s_node.setTxPower(AQ_LORA_TX_POWER_DBM);
    if (power != RADIOLIB_ERR_NONE) {
        ESP_LOGW(TAG, "setTxPower(%d) failed: %d", AQ_LORA_TX_POWER_DBM, power);
    }
    if (state == RADIOLIB_LORAWAN_NEW_SESSION) {
        ESP_LOGI(TAG, "new OTAA join");
        lorawan_save_state(); /* persist the new DevNonce immediately */
    } else {
        ESP_LOGI(TAG, "LoRaWAN session restored — re-join skipped");
    }
    s_joined = true;
    return 0;
}

extern "C" int lorawan_send(const uint8_t *data, uint8_t len, uint8_t fport,
                            aq_lorawan_downlink_t *down) {
    if (down != NULL) {
        down->received = 0;
        down->len = 0;
    }
    if (!s_joined) {
        if (lorawan_join() != 0) {
            return -1;
        }
    }
    /* Unconfirmed Data Up (isConfirmed defaults to false), then RX1/RX2. */
    uint8_t rx[AQ_LORAWAN_DOWNLINK_MAX];
    size_t rx_len = 0;
    LoRaWANEvent_t event_down;
    int16_t state = s_node.sendReceive(data, len, fport, rx, &rx_len, false, NULL, &event_down);
    if (state < RADIOLIB_ERR_NONE) {
        ESP_LOGE(TAG, "uplink failed: %d", state);
        return -1;
    }
    /* Persist the advanced frame counters so the next wake resumes cleanly. */
    lorawan_save_state();
    ESP_LOGI(TAG, "uplink sent on fPort %u (%u bytes)", fport, len);

    /* state > 0 is the RX window a downlink arrived in. A MAC-only downlink
     * (fPort 0, handled inside RadioLib) carries no application payload. */
    if (state > 0 && rx_len > 0 && down != NULL) {
        if (rx_len > sizeof(down->data)) rx_len = sizeof(down->data);
        memcpy(down->data, rx, rx_len);
        down->len = rx_len;
        down->fport = event_down.fPort;
        down->received = 1;
        ESP_LOGI(TAG, "downlink in RX%d on fPort %u (%u bytes)", state, event_down.fPort,
                 (unsigned)rx_len);
    }
    return 0;
}

extern "C" unsigned lorawan_join_attempts(void) {
    return s_join_attempts;
}

#else /* !AQ_HAVE_RADIOLIB */
/* =============================  FALLBACK STUB  ============================= */
/* RadioLib is not on the include path (lean CMake build). Keep the symbol so the
 * firmware links and runs end-to-end except for the real RF hop. */
extern "C" int lorawan_send(const uint8_t *data, uint8_t len, uint8_t fport,
                            aq_lorawan_downlink_t *down) {
    (void)data;
    if (down != NULL) {
        down->received = 0;
        down->len = 0;
    }
    ESP_LOGW(TAG,
             "LoRaWAN not compiled in (RadioLib absent) — dropping %u-byte uplink on fPort %u. "
             "Add the RadioLib managed component (main/idf_component.yml) for real transmission.",
             len, fport);
    return -1;
}

extern "C" unsigned lorawan_join_attempts(void) {
    return 0;
}
#endif /* AQ_HAVE_RADIOLIB */
