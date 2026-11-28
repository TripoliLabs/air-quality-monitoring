#include "aq_health.h"

#include <string.h>

#include "aq_payload.h" /* AQ_PRESENT_* */

static uint16_t add_u16(uint16_t v, unsigned n) {
    const uint32_t sum = (uint32_t)v + n;
    return sum > 0xffffu ? 0xffffu : (uint16_t)sum;
}

void aq_health_init(aq_health_t *h, uint8_t reset_reason) {
    memset(h, 0, sizeof(*h));
    h->reset_reason = reset_reason <= AQ_RESET_MAX ? reset_reason : AQ_RESET_UNKNOWN;
    h->pending = 1;
}

void aq_health_tick(aq_health_t *h, uint32_t elapsed_s) {
    h->uptime_s = (UINT32_MAX - h->uptime_s < elapsed_s) ? UINT32_MAX : h->uptime_s + elapsed_s;
    h->since_report_s =
        (UINT32_MAX - h->since_report_s < elapsed_s) ? UINT32_MAX : h->since_report_s + elapsed_s;
    if (h->since_report_s >= AQ_HEALTH_PERIOD_S) h->pending = 1;
}

void aq_health_count_sample(aq_health_t *h, uint8_t present) {
    if (!(present & AQ_PRESENT_PM)) h->pm_failures = add_u16(h->pm_failures, 1);
    if (!(present & AQ_PRESENT_ENV)) h->env_failures = add_u16(h->env_failures, 1);
}

void aq_health_count_joins(aq_health_t *h, unsigned n) {
    const unsigned sum = h->joins + n;
    h->joins = sum > 0xffu ? 0xffu : (uint8_t)sum;
}

void aq_health_count_uplink_failure(aq_health_t *h) {
    h->uplink_failures = add_u16(h->uplink_failures, 1);
}

int aq_health_due(const aq_health_t *h) {
    return h->pending != 0;
}

void aq_health_done(aq_health_t *h) {
    h->pending = 0;
    h->since_report_s = 0;
}

uint32_t aq_health_sleep_s(const aq_health_t *h, uint32_t planned_s) {
    return (h->pending && planned_s > AQ_HEALTH_DELAY_S) ? AQ_HEALTH_DELAY_S : planned_s;
}

static void put_u16(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xff);
    p[1] = (uint8_t)(v >> 8);
}

void aq_health_encode(const aq_health_t *h, uint8_t fw_major, uint8_t fw_minor, uint8_t fw_patch,
                      uint8_t out[AQ_HEALTH_LEN]) {
    const uint32_t minutes = h->uptime_s / 60u;
    out[0] = AQ_HEALTH_VERSION;
    out[1] = fw_major;
    out[2] = fw_minor;
    out[3] = fw_patch;
    out[4] = h->reset_reason;
    out[5] = (uint8_t)(minutes & 0xff);
    out[6] = (uint8_t)((minutes >> 8) & 0xff);
    out[7] = (uint8_t)((minutes >> 16) & 0xff);
    out[8] = (uint8_t)((minutes >> 24) & 0xff);
    put_u16(&out[9], h->pm_failures);
    put_u16(&out[11], h->env_failures);
    out[13] = h->joins;
    put_u16(&out[14], h->uplink_failures);
}
