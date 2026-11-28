#include <string.h>

#include "../core/aq_health.h"
#include "../core/aq_payload.h"
#include "test_framework.h"

static void test_boot_queues_a_report(void) {
    aq_health_t h;
    aq_health_init(&h, AQ_RESET_PANIC);
    TEST_ASSERT(aq_health_due(&h));
    TEST_ASSERT_EQUAL_UINT(AQ_RESET_PANIC, h.reset_reason);
    TEST_ASSERT_EQUAL_UINT(0, h.uptime_s);

    aq_health_init(&h, 200); /* not a reason we know */
    TEST_ASSERT_EQUAL_UINT(AQ_RESET_UNKNOWN, h.reset_reason);
}

static void test_daily_report_and_short_sleep(void) {
    aq_health_t h;
    aq_health_init(&h, AQ_RESET_POWER_ON);
    TEST_ASSERT_EQUAL_UINT(AQ_HEALTH_DELAY_S, aq_health_sleep_s(&h, 300));
    TEST_ASSERT_EQUAL_UINT(60, aq_health_sleep_s(&h, 60)); /* never longer than planned */
    aq_health_done(&h);
    TEST_ASSERT(!aq_health_due(&h));
    TEST_ASSERT_EQUAL_UINT(300, aq_health_sleep_s(&h, 300));

    for (int i = 0; i < 287; i++) aq_health_tick(&h, 300); /* 23 h 55 min */
    TEST_ASSERT(!aq_health_due(&h));
    aq_health_tick(&h, 300);
    TEST_ASSERT(aq_health_due(&h));
    TEST_ASSERT_EQUAL_UINT(86400, h.uptime_s);

    aq_health_done(&h);
    TEST_ASSERT_EQUAL_UINT(0, h.since_report_s);
    TEST_ASSERT_EQUAL_UINT(86400, h.uptime_s); /* uptime keeps counting */
}

static void test_counters_saturate(void) {
    aq_health_t h;
    aq_health_init(&h, AQ_RESET_POWER_ON);
    aq_health_count_sample(&h, AQ_PRESENT_PM | AQ_PRESENT_ENV);
    TEST_ASSERT_EQUAL_UINT(0, h.pm_failures);
    aq_health_count_sample(&h, AQ_PRESENT_ENV);
    aq_health_count_sample(&h, 0);
    TEST_ASSERT_EQUAL_UINT(2, h.pm_failures);
    TEST_ASSERT_EQUAL_UINT(1, h.env_failures);

    h.pm_failures = 0xffff;
    aq_health_count_sample(&h, 0);
    TEST_ASSERT_EQUAL_UINT(0xffff, h.pm_failures);

    aq_health_count_joins(&h, 250);
    aq_health_count_joins(&h, 10);
    TEST_ASSERT_EQUAL_UINT(255, h.joins);

    h.uplink_failures = 0xfffe;
    aq_health_count_uplink_failure(&h);
    aq_health_count_uplink_failure(&h);
    TEST_ASSERT_EQUAL_UINT(0xffff, h.uplink_failures);

    h.uptime_s = UINT32_MAX - 5;
    aq_health_tick(&h, 300);
    TEST_ASSERT_EQUAL_UINT(UINT32_MAX, h.uptime_s);
}

static void test_encode_layout(void) {
    aq_health_t h;
    aq_health_init(&h, AQ_RESET_WATCHDOG);
    h.uptime_s = 90061; /* 1501 minutes and a second */
    h.pm_failures = 3;
    h.env_failures = 0x0102;
    h.joins = 2;
    h.uplink_failures = 7;
    uint8_t out[AQ_HEALTH_LEN];
    aq_health_encode(&h, 1, 2, 3, out);
    const uint8_t expected[AQ_HEALTH_LEN] = {AQ_HEALTH_VERSION, 1, 2, 3, AQ_RESET_WATCHDOG,
                                             0xdd, 0x05, 0, 0, 3, 0, 0x02, 0x01, 2, 7, 0};
    TEST_ASSERT(memcmp(out, expected, AQ_HEALTH_LEN) == 0);
}

int main(void) {
    printf("health report tests\n");
    RUN_TEST(test_boot_queues_a_report);
    RUN_TEST(test_daily_report_and_short_sleep);
    RUN_TEST(test_counters_saturate);
    RUN_TEST(test_encode_layout);
    TEST_SUMMARY();
}
