// Earned-per-code — the bridge between paid (what I'm entitled to) and booked
// (what goes into the employer's system). See ARCHITECTURE.md §7 ("Hours
// 2.0"). The week's gap (paid − logged, mostly unlogged office time; can be
// negative) is attributed to codes in one of two modes:
//   { kind: "proportional" }           — spread by each code's logged share
//   { kind: "single", codeId }         — all of it on one chosen code
// Either way Σ earned = paid exactly (whole minutes) — or, with `unit` (the
// booking grain, 15m), every code is rounded to whole units with Σ earned =
// (paid + carry) rounded to the nearest unit. `carry` is what earlier weeks'
// rounding left over (see bank.js `carryBefore`), so over the weeks nothing
// is lost, and the leftover is one small number instead of a few minutes
// sitting on several codes' banks.
// `pinned` ({ codeId: minutes }) is gap already assigned per day — a day can
// send its own unlogged time to a chosen code (`WorkDay.gapCodeId`). That part
// goes straight to its code; only the rest of the gap follows the week's mode.
import { sumValues } from "./day.js";

// Splits integer `total` over `weights` (non-negative) with largest-remainder
// rounding, so the parts are integers summing exactly to `total` (which may
// be negative). Returns null if every weight is 0 and total isn't.
export function apportion(weights, total) {
  const keys = Object.keys(weights).filter((k) => weights[k] > 0);
  const wsum = keys.reduce((s, k) => s + weights[k], 0);
  if (wsum === 0) return total === 0 ? {} : null;
  const out = {};
  const fracs = [];
  let assigned = 0;
  for (const k of keys) {
    const exact = (total * weights[k]) / wsum;
    const fl = Math.floor(exact);
    out[k] = fl;
    assigned += fl;
    fracs.push([k, exact - fl]);
  }
  // Floor always undershoots, so the remainder is 0..keys.length-1.
  let rest = total - assigned;
  fracs.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; rest > 0; i++, rest--) out[fracs[i % fracs.length][0]] += 1;
  return out;
}

// Rounds every value of `map` to a multiple of `unit` with largest-remainder
// rounding, so the parts sum to (Σ map + carry) rounded to the nearest unit
// (half up). A carry just shifts how many codes round up; those closest to
// the next unit go first.
export function roundToUnit(map, unit, carry = 0) {
  if (!unit || unit === 1) return { ...map };
  const keys = Object.keys(map);
  if (keys.length === 0) return {};
  const out = {};
  const fracs = [];
  let assigned = 0;
  let total = 0;
  for (const k of keys) {
    const exact = map[k] / unit;
    const fl = Math.floor(exact);
    out[k] = fl;
    assigned += fl;
    total += map[k];
    fracs.push([k, exact - fl]);
  }
  let rest = Math.floor((total + carry) / unit + 0.5) - assigned;
  fracs.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; rest > 0; i++, rest--) out[fracs[i % fracs.length][0]] += 1;
  // Only below 0 if |carry| > unit / 2, which carryBefore never gives.
  for (let i = 0; rest < 0; i++, rest++) out[fracs[fracs.length - 1 - (i % fracs.length)][0]] -= 1;
  for (const k of keys) out[k] = out[k] * unit || 0; // `|| 0` avoids -0
  return out;
}

export function earnedByCode(logged, paid, gapMode, pinned = {}, { unit = 1, carry = 0 } = {}) {
  const res = earnedExact(logged, paid, gapMode, pinned);
  return res.earned ? { ...res, earned: roundToUnit(res.earned, unit, carry) } : res;
}

function earnedExact(logged, paid, gapMode, pinned) {
  const loggedTotal = sumValues(logged);
  const gap = paid - loggedTotal;
  const earned = { ...logged };
  for (const [k, v] of Object.entries(pinned)) if (v) earned[k] = (earned[k] || 0) + v;
  const rest = gap - sumValues(pinned);
  if (rest === 0) return { earned, gap };
  if (gapMode && gapMode.kind === "single") {
    if (!gapMode.codeId) return { error: "pick a code for the gap", gap };
    earned[gapMode.codeId] = (earned[gapMode.codeId] || 0) + rest;
    return { earned, gap };
  }
  const shares = apportion(logged, rest);
  if (!shares) return { error: "nothing logged to spread the gap over — put it on one code", gap };
  for (const [k, v] of Object.entries(shares)) earned[k] += v;
  return { earned, gap };
}
