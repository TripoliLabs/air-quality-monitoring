import { RESET_REASON_NAMES } from '@aq/contracts';
import { RESET_REASONS } from '@aq/telemetry-codec';
import { describe, expect, it } from 'vitest';

// The codec decodes a reset reason and the API contract validates it; ingestion
// passes one to the other, so the two lists must stay the same.
describe('reset reasons', () => {
  it('are the same in the codec and the API contract', () => {
    expect([...RESET_REASON_NAMES]).toEqual([...RESET_REASONS]);
  });
});
