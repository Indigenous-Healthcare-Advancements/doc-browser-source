// room-relay-refresh.js: RELAY RENEWAL for a room seat (doc-ops reviews/2026-12-13-host-reach, finding 4).
//
// A seat whose direct link failed (or a seat at a room host, which is handed the relay from its first ticket) holds a
// relay set on its hand-off: ice_servers, with ice_expires_at. Each set lives at most 600 s. The seat links with it
// once; the relay keeps that allocation alive for a while past the set's expiry, but when the link has to be made
// again (a reconnect, or the main view's next try) a set that has run out names no relay, and a seat that needs one
// cannot link: the seat ended. This asks the lobby for a fresh set at that moment, so the hand-off holds one that
// lives, and the reconnect (mp-seat.js reconnectTry, mp-stream-seat.js connect) and the main view build their next
// connection with it.
//
// One call: POST /api/room/lease { action: "relay", lease_id } with X-Cabinet-Token: the hand-off's room_token, as the
// seat's heartbeat (seat-lease.js). The lobby runs its ticket step's TURN budget on it (doc-arcade lease route: at
// least 60 s between a lease's relay sets, at most 400 a lease, the member's relay seconds per hour and per day) and
// answers { ice_servers, turn_s, ice_expires_at } or { turn_refused }.
//
// Only a seat that HOLDS a relay set ever asks: a seat that linked directly and was never handed one is exactly as
// before (renew() answers false and sends nothing). A refusal other than "too_soon" (the budget, the lease's cap, its
// end, relays off) or a 4xx answer stops the asking for this page: the seat then goes the way it went before.
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later

import { LEASE_API } from './seat-lease.js';
import { serverNow } from './room-seat-handoff.js';

// A set with this long or less to live is renewed when the seat must link again (a connection being built now has to
// outlive its own gathering and checks, and the main view's next try comes up to 10 s later).
export const RELAY_LEAD_MS = 45000;
// The lobby's own gap is 60 s between a lease's relay sets: one second more, so a renewal is never refused too_soon by
// this page's clock.
export const RELAY_GAP_MS = 61000;
export const RELAY_CALL_MS = 8000;
// A renewal that got no set (no answer, a 5xx, a broken answer) is asked again soon, not after the 61 s gap: the
// lobby's gap counts only sets it issued, and a seat whose set has run out cannot link until it has a new one
// (Codex review 2026-12-16 host-seats, finding 2). The waits double from 2 s to at most 15 s.
export const RELAY_RETRY_MIN_MS = 2000;
export const RELAY_RETRY_MAX_MS = 15000;

/**
 * createRelayRefresh({ handoff, leaseId, fetchImpl, now, setTimer, clearTimer }): { renew(), due(), state() }.
 * handoff: the seat's hand-off (room-seat-handoff.js), whose ice_servers and ice_expires_at a renewal replaces.
 * leaseId(): the seat's lease now (a horse change moves it). renew(): a promise of true when a fresh set is on the
 * hand-off, false otherwise; it never rejects, and one call is in flight at most.
 */
export function createRelayRefresh({
  handoff,
  leaseId = () => (handoff ? handoff.lease_id : null),
  fetchImpl = globalThis.fetch ? globalThis.fetch.bind(globalThis) : null,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
} = {}) {
  const held = !!(handoff && typeof handoff.room_token === 'string' && Array.isArray(handoff.ice_servers) && handoff.ice_servers.length > 0);
  const st = { held, asks: 0, renewed: 0, stopped: null, lastWhy: null };
  let nextAt = 0;   // no ask before this: 61 s after an issued set or a too_soon, a short backoff after a failure
  let failWait = 0;
  let inflight = null;
  const failed = () => { failWait = failWait ? Math.min(RELAY_RETRY_MAX_MS, failWait * 2) : RELAY_RETRY_MIN_MS; nextAt = now() + failWait; };

  const leftMs = () => {
    const t = Date.parse(handoff && handoff.ice_expires_at);
    return Number.isFinite(t) ? t - serverNow(handoff, now()) : -1;
  };
  const due = () => st.held && st.stopped === null && typeof fetchImpl === 'function' && leftMs() <= RELAY_LEAD_MS;

  async function call(lid) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let t = null;
    const timeout = new Promise((res) => { t = setTimer(() => { try { if (ctl) ctl.abort(); } catch { /* gone */ } res({ network: true }); }, RELAY_CALL_MS); });
    const req = (async () => {
      let res;
      try {
        res = await fetchImpl(LEASE_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-cabinet-token': handoff.room_token },
          body: JSON.stringify({ action: 'relay', lease_id: lid }),
          cache: 'no-store', credentials: 'same-origin', ...(ctl ? { signal: ctl.signal } : {}),
        });
      } catch { return { network: true }; }
      let body = {};
      try { body = await res.json(); } catch { body = {}; }
      return { status: res.status, body: body && typeof body === 'object' && !Array.isArray(body) ? body : {} };
    })();
    try { return await Promise.race([req, timeout]); } finally { clearTimer(t); }
  }

  function renew() {
    if (!due()) return Promise.resolve(false);
    if (inflight) return inflight;
    if (nextAt && now() < nextAt) return Promise.resolve(false);
    const lid = leaseId();
    if (typeof lid !== 'string' || !lid) return Promise.resolve(false);
    const askedAt = now();
    st.asks++;
    inflight = call(lid).then((a) => {
      if (a.network) { st.lastWhy = 'network'; failed(); return false; }
      const b = a.body;
      if (a.status === 200 && Array.isArray(b.ice_servers) && b.ice_servers.length && typeof b.ice_expires_at === 'string' && Number.isFinite(Date.parse(b.ice_expires_at))) {
        handoff.ice_servers = b.ice_servers;
        handoff.ice_expires_at = b.ice_expires_at;
        st.renewed++;
        st.lastWhy = null;
        failWait = 0;
        nextAt = askedAt + RELAY_GAP_MS;
        return true;
      }
      if (a.status === 200 && typeof b.turn_refused === 'string') {
        st.lastWhy = b.turn_refused.slice(0, 40);
        if (b.turn_refused !== 'too_soon') st.stopped = st.lastWhy;
        else nextAt = askedAt + RELAY_GAP_MS;
        return false;
      }
      st.lastWhy = `http ${a.status}`;
      if (a.status >= 400 && a.status < 500) st.stopped = st.lastWhy;
      else failed();
      return false;
    }, () => { st.lastWhy = 'error'; failed(); return false; }).finally(() => { inflight = null; });
    return inflight;
  }

  return { renew, due, state: () => ({ ...st, leftMs: st.held ? leftMs() : null }) };
}
