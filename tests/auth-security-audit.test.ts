import { describe, expect, it } from 'vitest';
import { redact } from '../backend/src/security/log.js';

describe('security log redaction', () => {
  it('removes credential-shaped values and private addresses', () => {
    const googleKey = 'AIza' + 'x'.repeat(35);
    const text = redact(`provider ${googleKey} tgs_test-token sb_secret_test-key postgres://user:pass@host/db audit@example.test`);
    for (const secret of [googleKey, 'test-token', 'test-key', 'user:pass', 'audit@example.test']) {
      expect(text).not.toContain(secret);
    }
  });
});
