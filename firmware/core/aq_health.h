#ifndef AQ_HEALTH_H
#define AQ_HEALTH_H

#include <stdint.h>

/**
 * Node health report: a few numbers that say how a node is doing, so the server
 * can show a fleet's health without any logs leaving the board (LoRa carries a
 * few dozen bytes, not text). Portable, so the ESP32 build and the host
 * simulator make the same decisions.
 *
 * The node sends one after every real boot (power-on, crash, reset button) and
 * then once a day. It is its own short wake, AQ_HEALTH_DELAY_S after the uplink
 * before it, so it never replaces a reading. A pending config report goes first.
 *
 * Health report, sent on fPort AQ_HEALTH_FPORT (AQ_HEALTH_LEN bytes, LE):
 *   offset  size  field
 *   0       1     report version (AQ_HEALTH_VERSION)
 *   1       1     firmware major
 *   2       1     firmware minor
 *   3       1     firmware patch
 *   4       1     why the node last booted (AQ_RESET_*)
 *   5       4     uptime since that boot, minutes          uint32
 *   9       2     particle sensor read failures since boot  uint16, saturating
 *   11      2     temp/humidity sensor read failures        uint16, saturating
 *   13      1     LoRaWAN join attempts since boot          uint8,  saturating
 *   14      2     uplinks that failed to send since boot    uint16, saturating
 * Mirrored in packages/telemetry-codec; both are checked against the shared
 * vectors in packages/telemetry-codec/vectors/health.csv.
 */
#define AQ_HEALTH_FPORT 12
#define AQ_HEALTH_LEN 16
#define AQ_HEALTH_VERSION 1

/* Once a day after the boot report. */
#define AQ_HEALTH_PERIOD_S 86400u
/* Gap between the uplink before it and the health wake (EU868 duty cycle at SF12). */
#define AQ_HEALTH_DELAY_S 120u

/* Firmware version, reported in every health report. Override with -D. */
#ifndef AQ_FW_VERSION_MAJOR
#define AQ_FW_VERSION_MAJOR 0
#endif
#ifndef AQ_FW_VERSION_MINOR
#define AQ_FW_VERSION_MINOR 2
#endif
#ifndef AQ_FW_VERSION_PATCH
#define AQ_FW_VERSION_PATCH 0
#endif

/* Why the node last booted. Waking from deep sleep is not a boot. */
#define AQ_RESET_UNKNOWN 0
#define AQ_RESET_POWER_ON 1   /* power applied, or the battery recovered */
#define AQ_RESET_EXTERNAL 2   /* the reset button */
#define AQ_RESET_SOFTWARE 3   /* the firmware restarted itself */
#define AQ_RESET_PANIC 4      /* a crash */
#define AQ_RESET_WATCHDOG 5   /* the firmware hung */
#define AQ_RESET_BROWNOUT 6   /* the supply sagged too low */
#define AQ_RESET_DEEP_SLEEP 7 /* RTC state lost across a sleep */
#define AQ_RESET_OTHER 8
#define AQ_RESET_MAX AQ_RESET_OTHER

/** Health bookkeeping. Lives in RTC RAM, so it survives deep sleep and is reset
 * by a real boot. */
typedef struct {
    uint32_t uptime_s;       /* since the last boot */
    uint32_t since_report_s; /* since the last health report */
    uint16_t pm_failures;
    uint16_t env_failures;
    uint16_t uplink_failures;
    uint8_t joins;
    uint8_t reset_reason; /* AQ_RESET_* */
    uint8_t pending;      /* a health report is due */
} aq_health_t;

/** Start after a real boot. Queues the boot report. */
void aq_health_init(aq_health_t *h, uint8_t reset_reason);

/** Add the time since the previous wake started (awake time + the sleep). Queues
 * the daily report once AQ_HEALTH_PERIOD_S has passed since the last one. */
void aq_health_tick(aq_health_t *h, uint32_t elapsed_s);

/** Count the sensor groups a sample missed (`present` holds AQ_PRESENT_* bits). */
void aq_health_count_sample(aq_health_t *h, uint8_t present);

/** Count `n` LoRaWAN join attempts. */
void aq_health_count_joins(aq_health_t *h, unsigned n);

/** Count an uplink that did not go out. */
void aq_health_count_uplink_failure(aq_health_t *h);

/** 1 if this wake should send a health report. */
int aq_health_due(const aq_health_t *h);

/** Call once the health wake's uplink is done, sent or not. Not retried: the
 * next one comes a day later, and the server shows when it last heard one. */
void aq_health_done(aq_health_t *h);

/** Seconds to sleep: `planned_s`, shortened to AQ_HEALTH_DELAY_S when a report is due. */
uint32_t aq_health_sleep_s(const aq_health_t *h, uint32_t planned_s);

/** Encode the health report with the given firmware version. */
void aq_health_encode(const aq_health_t *h, uint8_t fw_major, uint8_t fw_minor, uint8_t fw_patch,
                      uint8_t out[AQ_HEALTH_LEN]);

#endif /* AQ_HEALTH_H */
