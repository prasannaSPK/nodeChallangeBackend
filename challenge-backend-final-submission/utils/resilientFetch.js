const { logger } = require('./logger');

/**
 * CircuitBreaker
 *
 * Tracks failures against the external addEvent service and switches between
 * three states to protect both our server and the external dependency.
 *
 * States
 * ------
 * CLOSED   – Normal operation. All requests are forwarded to the external API.
 * OPEN     – Too many failures detected. All requests are rejected immediately
 *            (fast-fail) without touching the external API.
 * HALF_OPEN – Cooldown has elapsed. Exactly ONE probe request is allowed
 *             through to test whether the service has recovered.
 *             • If the probe succeeds → circuit moves back to CLOSED.
 *             • If the probe fails   → circuit moves back to OPEN.
 */
class CircuitBreaker {
  constructor() {
    this.failureTimestamps = [];  // rolling window of failure epoch-ms timestamps
    this.state = 'CLOSED';        // current state
    this.circuitOpenTime = null;  // when the circuit was last tripped

    // Tunable constants (match assessment requirements)
    this.FAILURE_THRESHOLD   = 3;      // failures needed within the window to trip
    this.TIME_WINDOW_MS      = 30000;  // rolling window length: 30 seconds
    this.COOLDOWN_PERIOD_MS  = 15000;  // wait before allowing a probe: 15 seconds
  }

  /**
   * Record a failure. Prune timestamps older than the window, then trip the
   * circuit if the threshold is reached. Also handles the case where a probe
   * in HALF_OPEN state fails – in that case we re-open immediately.
   */
  registerFailure() {
    const now = Date.now();
    this.failureTimestamps.push(now);

    // Remove timestamps that have fallen outside the 30-second rolling window
    this.failureTimestamps = this.failureTimestamps.filter(
      (time) => now - time <= this.TIME_WINDOW_MS
    );

    if (this.state === 'CLOSED' && this.failureTimestamps.length >= this.FAILURE_THRESHOLD) {
      // Normal threshold exceeded → trip
      this.tripCircuit();
    } else if (this.state === 'HALF_OPEN') {
      // The probe request failed → service is still down, re-open immediately
      logger.warn('Circuit Breaker: probe request FAILED. Returning to OPEN state.');
      this.tripCircuit();
    }
  }

  /** Record a success. Clears failure history and closes the circuit. */
  registerSuccess() {
    this.failureTimestamps = [];
    if (this.state !== 'CLOSED') {
      logger.info('Circuit Breaker CLOSED. External service has recovered.');
      this.state = 'CLOSED';
      this.circuitOpenTime = null;
    }
  }

  /** Transition to OPEN state and record when it happened. */
  tripCircuit() {
    logger.warn(
      `Circuit Breaker OPEN. ${this.failureTimestamps.length} failures detected in the last 30 s. ` +
      `Blocking requests for ${this.COOLDOWN_PERIOD_MS / 1000} s.`
    );
    this.state = 'OPEN';
    this.circuitOpenTime = Date.now();
  }

  /**
   * Returns true if a new outbound request is allowed, false if it should be
   * fast-failed locally.
   *
   * CLOSED    → always true
   * OPEN      → false until cooldown elapses, then transitions to HALF_OPEN and
   *             returns true exactly once (for the probe).
   * HALF_OPEN → false for every subsequent request; only the probe (the call
   *             that triggered the OPEN→HALF_OPEN transition) goes through.
   */
  canRequest() {
    if (this.state === 'CLOSED') {
      return true;
    }

    if (this.state === 'OPEN') {
      const elapsed = Date.now() - this.circuitOpenTime;
      if (elapsed >= this.COOLDOWN_PERIOD_MS) {
        logger.info(
          `Circuit Breaker HALF_OPEN. Cooldown elapsed (${elapsed} ms). ` +
          'Sending one probe request to test external service...'
        );
        this.state = 'HALF_OPEN';
        return true; // allow the probe
      }
      // Still within cooldown – fast-fail
      return false;
    }

    if (this.state === 'HALF_OPEN') {
      // A probe is already in-flight. Block everything else until it resolves.
      return false;
    }

    return true;
  }
}

// Module-level singleton so state is shared across all requests in the process
const breaker = new CircuitBreaker();

/** Simple promise-based sleep */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * fetchWithRetry
 *
 * Wraps the native fetch() with:
 *   1. Circuit Breaker check – if the circuit is OPEN (or HALF_OPEN with a
 *      probe already in-flight), the call is rejected immediately.
 *   2. Exponential backoff retries – on failure, wait `delayMs` then double
 *      it for each subsequent attempt.
 *   3. Probe logic – when the circuit is HALF_OPEN, the single allowed probe
 *      request is sent with NO retries so we do not hammer a recovering
 *      service.
 *
 * @param {string} url        - Target URL
 * @param {object} options    - fetch() options (method, body, headers, etc.)
 * @param {number} retries    - How many retry attempts remain (default 3)
 * @param {number} delayMs    - Current backoff delay in milliseconds (default 500)
 * @returns {Promise<Response>} - Resolved fetch Response on success
 */
async function fetchWithRetry(url, options = {}, retries = 3, delayMs = 500) {
   // flag before canRequest() changes state

  // ── Circuit Breaker Gate ────────────────────────────────────────────────────
  if (!breaker.canRequest()) {
    throw new Error('CIRCUIT_OPEN: External service is currently unavailable. Please try again later.');
  }
  const isProbe = breaker.state === 'HALF_OPEN';

  // ── Attempt the request ─────────────────────────────────────────────────────
  try {
    const response = await fetch(url, options);

    // The mock API signals failure with HTTP 503
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        `HTTP ${response.status}: ${errorData.error || 'Service Unavailable'}`
      );
    }

    // ✓ Success path
    breaker.registerSuccess();
    return response;

  } catch (error) {
    // Don't retry fast-fail circuit errors – propagate immediately
    if (error.message.startsWith('CIRCUIT_OPEN')) {
      throw error;
    }

    // Register the failure (handles CLOSED→OPEN and HALF_OPEN→OPEN transitions)
    breaker.registerFailure();

    logger.warn(
      `[fetchWithRetry] Request to ${url} failed. ` +
      (isProbe
        ? 'Probe request failed. Circuit re-opened.'
        : `${retries} retrie(s) remaining. Next attempt in ${delayMs} ms.`) +
      ` Error: ${error.message}`
    );

    // Probe requests get NO retries – one test is enough
    if (isProbe) {
      throw new Error(`Probe failed. External service still unavailable. Last error: ${error.message}`);
    }

    if (retries > 0) {
      await wait(delayMs);
      return fetchWithRetry(url, options, retries - 1, delayMs * 2);
    }

    throw new Error(`Max retries exhausted. External service unavailable. Last error: ${error.message}`);
  }
}

module.exports = {
  fetchWithRetry,
  breaker,
};
