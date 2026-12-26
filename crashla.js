"use strict";

function fail(msg, details) {
  const suffix = details === undefined ? "" : " " + JSON.stringify(details);
  throw new Error(msg + suffix);
}

function assert(cond, msg, details) {
  cond || fail(msg, details);
}

function byId(id) {
  const node = document.getElementById(id);
  assert(node !== null, "Missing required DOM node", {id});
  return node;
}

// --- Gamma distribution math ---

// Log-gamma via Lanczos approximation (g=7, n=9)
const LANCZOS_C = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
];
function lgamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  x -= 1;
  let a = LANCZOS_C[0];
  const t = x + 7.5; // g + 0.5
  for (let i = 1; i < 9; i++) a += LANCZOS_C[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

// Lower regularized incomplete gamma function P(a, x)
// Series expansion for x < a + 1, continued fraction otherwise. lga is
// lgamma(a): a caller evaluating one shape many times (a marginal CDF's
// prior nodes, gammaquant's Newton steps) passes the value it computed once;
// until 2026-10-31 every call recomputed it, ~830,000 lgamma calls a page
// build (2026-10-30 audit, ui-render-5). The default (one evaluation, an
// implicit branch) serves a one-off call.
function gammainc(a, x, lga = lgamma(a)) {
  if (x < 0) return 0;
  if (x === 0) return 0;
  // Iteration cap for both branches. Near x ~ a the series terms decay like
  // exp(-n^2 / 2a), so reaching 1e-14 needs ~sqrt(64a) terms (~360 at
  // a = 2000, the Waymo all-incident shape); a fixed cap of 200 used to
  // truncate silently for a >~ 1000 (5e-6 error at a = 2000, 5e-3 at 6000).
  // The cap scales with a and non-convergence fails loudly (anti-Postel).
  const nMax = Math.max(200, Math.ceil(8 * Math.sqrt(a)) + 50);
  if (x < a + 1) {
    // Series: P(a,x) = e^{-x} x^a sum_{n=0}^{inf} x^n / Gamma(a+n+1)
    let sum = 1 / a;
    let term = 1 / a;
    let converged = false;
    for (let n = 1; n <= nMax; n++) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-14) { converged = true; break; }
    }
    assert(converged, "gammainc: series did not converge", {a, x, nMax});
    return sum * Math.exp(-x + a * Math.log(x) - lga);
  }
  // Continued fraction for upper gamma Q(a,x) = 1 - P(a,x)
  // Using modified Lentz's method
  let f = x - a + 1;
  if (Math.abs(f) < 1e-30) f = 1e-30;
  let c = f;
  let d = 0;
  let converged = false;
  for (let n = 1; n <= nMax; n++) {
    const an = n * (a - n);
    const bn = x - a + 1 + 2 * n;
    d = bn + an * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = bn + an / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const delta = c * d;
    f *= delta;
    if (Math.abs(delta - 1) < 1e-14) { converged = true; break; }
  }
  assert(converged, "gammainc: continued fraction did not converge", {a, x, nMax});
  const q = Math.exp(-x + a * Math.log(x) - lga) / f;
  return 1 - q;
}

// The standard normal CDF, by the regularized incomplete gamma function:
// Φ(x) = (1 + sign(x) P(1/2, x²/2)) / 2. Below about x = -8, where Φ is under
// 1e-16, the subtraction leaves 0 (an absolute error under 1e-16).
const LGAMMA_HALF = lgamma(0.5);
function normalCdf(x) {
  return 0.5 + 0.5 * Math.sign(x) * gammainc(0.5, x * x / 2, LGAMMA_HALF);
}

// Gamma quantile: find x such that P(a, x*b) = p, where Gamma(a, b) has rate b
// Returns x (the quantile of Gamma(shape=a, rate=b))
// Normal quantile approximation (Abramowitz & Stegun 26.2.23)
function normalQuantApprox(p) {
  const t = p < 0.5 ? p : 1 - p;
  const s = Math.sqrt(-2 * Math.log(t));
  const zabs = s - (2.515517 + 0.802853*s + 0.010328*s*s) /
                     (1 + 1.432788*s + 0.189269*s*s + 0.001308*s*s*s);
  return p < 0.5 ? -zabs : zabs;
}

// Closed-form approximate quantile of Gamma(shape a, rate b) via the
// Wilson-Hilferty chi-squared approximation — no iteration, accurate to a few
// percent for a >~ 2 over the p range in play (several-fold off in the tails
// at a = 0.5, which the padded, widening bracket absorbs). Used for Newton starting points and
// (padded) search brackets; gammaquant refines it when exactness matters.
function approxGammaQuant(a, b, p) {
  const nu = 2 * a;
  const wh = 1 - 2/(9*nu) + normalQuantApprox(p) * Math.sqrt(2/(9*nu));
  return (nu / 2) * Math.max(wh * wh * wh, 0.001) / b;
}

function gammaquant(a, b, p) {
  assert(a > 0 && b > 0 && p > 0 && p < 1,
    "gammaquant: invalid params", {a, b, p});
  // Initial guess via Wilson-Hilferty approximation on chi-squared
  let x = approxGammaQuant(a, b, p);
  const lga = lgamma(a);
  // Newton's method to refine
  for (let i = 0; i < 50; i++) {
    const cdf = gammainc(a, x * b, lga);
    const err = cdf - p;
    if (Math.abs(err) < 1e-12) break;
    // PDF of Gamma(a, b): b^a x^{a-1} e^{-bx} / Gamma(a)
    const logpdf = a * Math.log(b) + (a-1) * Math.log(x) - b*x - lga;
    const pdf = Math.exp(logpdf);
    if (pdf < 1e-100) break; // avoid division by ~0
    const step = err / pdf;
    x = Math.max(x - step, x / 10); // don't go negative or overshoot
  }
  return x;
}

// --- Fault-fraction (Poisson-binomial) mixture machinery ---
// The at-fault metrics count each incident fractionally by faultfrac =
// P(an expert human driver would have avoided the collision). Treating the
// summed fractional mass as an EXACT Poisson count ignores that the true
// at-fault count K is itself uncertain: K ~ PoissonBinomial({p_i}). The rate
// posterior is therefore the mixture sum_K P(K|{p_i}) · Gamma(K + 1/2, VMT),
// which reduces exactly to the plain Jeffreys-Gamma posterior when every p_i
// is 0 or 1. (The fatality metric's 1/vehiclesInvolved fractions are
// deliberate DETERMINISTIC allocations — Koopman's fractional-death
// accounting, see the fatality comment below — not probabilities, so that
// metric stays on the single-component path.)
// The recurrence runs in place, from the top weight down, so each step reads
// the previous step's weights before overwriting them: the same products and
// sums as building each step's weights into a new array, as it did until
// 2026-10-31 (equal to the bit on 3,744 lists, every fault-fraction list the
// page builds among them), without an allocation per incident. The fault-flip
// search (shiftedFaultComponents) runs it over every incident of a window,
// 1,233 for Waymo's default window on 2026-11-02, about twenty times a search.
function poissonBinomialWeights(fracs) {
  const w = new Float64Array(fracs.length + 1);
  w[0] = 1;
  for (let len = 1; len <= fracs.length; len++) {
    const p = fracs[len - 1];
    assert(p > 0 && p <= 1, "poissonBinomialWeights: p outside (0, 1]", {p});
    const q = 1 - p;
    w[len] = w[len - 1] * p;
    for (let i = len - 1; i > 0; i--) w[i] = w[i - 1] * p + w[i] * q;
    w[0] = w[0] * q;
  }
  return w;
}

// Posterior mixture components [{a, w}] over the at-fault count K, trimmed to
// the K range carrying non-negligible probability. Trimming only the ENDS is
// safe: the Poisson-binomial pmf is log-concave, hence unimodal, so no
// above-floor weight can hide beyond a below-floor tail. Consecutive
// components differ by exactly 1 in shape — the density/CDF recurrences below
// rely on that. fracs = null (or empty) is the single-component path, used by
// every integer-count metric and by fatality's deterministic fractions.
const MIX_WEIGHT_FLOOR = 1e-12;
function mixtureComponents(k, fracs) {
  if (!fracs || fracs.length === 0) return [{a: k + 0.5, w: 1}];
  const sum = fracs.reduce((s, p) => s + p, 0);
  assert(Math.abs(sum - k) < 1e-6, "mixtureComponents: fracs don't sum to k", {k, sum});
  const w = poissonBinomialWeights(fracs);
  let first = 0;
  while (first < w.length - 1 && w[first] <= MIX_WEIGHT_FLOOR) first++;
  let last = w.length - 1;
  while (last > first && w[last] <= MIX_WEIGHT_FLOOR) last--;
  const comps = [];
  for (let K = first; K <= last; K++) comps.push({a: K + 0.5, w: w[K]});
  return comps;
}

// Marginal CDF of true MPI: P(MPI <= x) with the rate-posterior mixture
// integrated over the same two-piece log-normal VMT prior as the drawn bell
// (makeMarginalMpiDensity), on the same nodes (vmtPriorNodes). P(MPI <= x |
// K, v) = Q(a_K, v/x) (upper regularized gamma). Consecutive shapes use the
// recurrence Q(a+1, w) = Q(a, w) + w^a e^{-w} / Γ(a+1), so each prior node
// costs ONE gammainc plus cheap multiplies regardless of how many K
// components exist. Returns cdf(x); cdf.evalBoth(x) gives {cdf, dens} where
// dens is dF/d(ln x) (the marginal density w.r.t. log x), for Newton
// quantile-finding. The fault-flip search uses this same CDF (it forced a
// 13-node one until 2026-10-03). Accuracy: see vmtPriorNodes.
function makeMarginalMpiCdf(comps, vmtMin, vmtBest, vmtMax) {
  return marginalCdfOver(comps, vmtPriorNodes(vmtMin, vmtBest, vmtMax, comps[comps.length - 1].a));
}
// The marginal CDF's integral on given prior nodes {lnv, v, w}: the VMT
// prior's (makeMarginalMpiCdf), or VMT over the human MPI's for the summary
// cards' multipliers (ratioPriorNodes, multiplierInterval). Until 2026-11-17
// the body of makeMarginalMpiCdf.
function marginalCdfOver(comps, prior) {
  const a0 = comps[0].a;
  const lg0 = lgamma(a0);      // for the density recurrence base and gammainc
  const lg1 = lgamma(a0 + 1);  // for the CDF recurrence base
  // The recurrences need consecutive shapes (a, a+1, a+2, ...), which is what
  // mixtureComponents produces for every caller. Until 2026-10-31 the
  // flip-multiplier's mass-scaled mixtures spaced shapes by s instead, and a
  // generic per-component path (one gammainc per component and node) served
  // them; the shared shift that replaced the scaling keeps the shapes
  // consecutive (shiftedFaultComponents).
  assert(comps.every((c, j) => j === 0 || Math.abs(c.a - comps[j - 1].a - 1) < 1e-12),
    "makeMarginalMpiCdf: mixture shapes must be consecutive (a, a+1, a+2, ...)", {shapes: comps.map(c => c.a)});
  const evalBoth = x => {
    const lnx = Math.log(x);
    let cdf = 0, dens = 0;
    for (let i = 0; i < prior.v.length; i++) {
      const w = prior.v[i] / x;
      const lnw = prior.lnv[i] - lnx;
      let q = 1 - gammainc(a0, w, lg0);         // Q(a0, w)
      let t = Math.exp(a0 * lnw - w - lg1);     // w^a0 e^-w / Γ(a0+1)
      let d = Math.exp(a0 * lnw - w - lg0);     // gamma pdf · w = dQ/d(ln x)
      let cdfSum = comps[0].w * q;
      let densSum = comps[0].w * d;
      for (let j = 1; j < comps.length; j++) {
        q += t;                    // Q(a+1, w) = Q(a, w) + w^a e^-w / Γ(a+1)
        d *= w / comps[j - 1].a;   // pdf recurrence: ratio w / a
        t *= w / comps[j].a;       // term recurrence: ratio w / (a+1)
        cdfSum += comps[j].w * q;
        densSum += comps[j].w * d;
      }
      cdf += prior.w[i] * cdfSum;
      dens += prior.w[i] * densSum;
    }
    return {cdf, dens};
  };
  const cdf = x => evalBoth(x).cdf;
  cdf.evalBoth = evalBoth;
  return cdf;
}

// p-quantile of the marginal MPI posterior: safeguarded Newton on ln(x) with
// a hard bracket from the most extreme (component, prior-edge) conditional
// quantiles. Shares one CDF closure across quantile calls via makeMarginal-
// MpiQuant so the per-estimate node setup happens once.
function makeMarginalMpiQuant(comps, vmtMin, vmtBest, vmtMax) {
  const cdf = makeMarginalMpiCdf(comps, vmtMin, vmtBest, vmtMax);
  const {sigmaLo, sigmaHi} = splitPriorSigmas(vmtMin, vmtBest, vmtMax);
  return marginalQuantOver(comps, cdf, vmtBest * Math.exp(-VMT_MARGIN_SIGMAS * sigmaLo), vmtBest,
    vmtBest * Math.exp(VMT_MARGIN_SIGMAS * sigmaHi));
}
// The quantile solver on a built CDF (marginalCdfOver) whose prior nodes span
// vLo to vHi about a center vMid: the VMT prior's (makeMarginalMpiQuant) or
// VMT over the human MPI's (multiplierInterval). Until 2026-11-17 the body of
// makeMarginalMpiQuant, with vmtBest for vMid.
function marginalQuantOver(comps, cdf, vLo, vMid, vHi) {
  const aLo = comps[0].a, aHi = comps[comps.length - 1].a;
  const aMean = comps.reduce((s, c) => s + c.w * c.a, 0);
  return p => {
    assert(p > 0 && p < 1, "marginal quantile: p out of range", {p});
    // MPI quantile conditional on (a, v) is 1 / gammaquant(a, v, 1-p); the
    // mixture's quantile lies between the two extreme conditionals. Cheap
    // closed-form Wilson-Hilferty conditionals suffice here — padded 2x each
    // way (and widened further below if the pad ever falls short), since the
    // safeguarded Newton supplies the exactness. The conditional at the MEAN
    // shape and central VMT is the starting point (typically within a few
    // percent of the answer).
    let xLo = 1 / (approxGammaQuant(aHi, vLo, 1 - p) * 2);
    let xHi = 2 / approxGammaQuant(aLo, vHi, 1 - p);
    for (let g = 0; g < 8 && cdf(xLo) > p; g++) xLo /= 8;
    for (let g = 0; g < 8 && cdf(xHi) < p; g++) xHi *= 8;
    let x = Math.min(Math.max(1 / approxGammaQuant(aMean, vMid, 1 - p), xLo), xHi);
    for (let i = 0; i < 40; i++) {
      const {cdf: F, dens} = cdf.evalBoth(x);
      const err = F - p;
      // Displayed values are whole miles: 1e-8 of CI mass moves the quantile
      // by far less than a mile at every magnitude in play.
      if (Math.abs(err) < 1e-8) break;
      if (err > 0) xHi = Math.min(xHi, x); else xLo = Math.max(xLo, x);
      // Newton step on ln(x); fall back to log-bisection when the step
      // escapes the bracket or the density underflows.
      const step = dens > 1e-300 ? err / dens : NaN;
      const next = Number.isFinite(step) ? x * Math.exp(-step) : NaN;
      x = next > xLo && next < xHi ? next : Math.sqrt(xLo * xHi);
      if (xHi / xLo < 1 + 1e-9) break;
    }
    return x;
  };
}

// Mixture version of makeMarginalMpiDensity (below): the drawn bell for a
// fault metric is the weighted sum of the per-K marginal bells. Falls back to
// the single-component builder for integer-count metrics. Same nodes and
// recurrence trick as the CDF: consecutive shapes differ by 1, so each node
// costs one exp plus cheap multiplies. (Until 2026-11-21 the returned
// function carried .mean, the drawn curve's mean, for the distribution
// chart's marker tooltips: see renderDistributionChart.)
function makeMixtureMarginalMpiDensity(comps, vmtMin, vmtBest, vmtMax) {
  if (comps.length === 1) {
    return makeMarginalMpiDensity(comps[0].a, vmtMin, vmtBest, vmtMax);
  }
  const prior = vmtPriorNodes(vmtMin, vmtBest, vmtMax, comps[comps.length - 1].a);
  const a0 = comps[0].a;
  const lg0 = lgamma(a0);
  const logW = prior.w.map(w => Math.log(w)); // ln(prior weight), no alpha terms
  return x => {
    const lnx = Math.log(x);
    let sum = 0;
    for (let i = 0; i < prior.v.length; i++) {
      const r = prior.v[i] / x;    // v/x
      let d = Math.exp(logW[i] + a0 * (prior.lnv[i] - lnx) - r - lg0);
      let inner = comps[0].w * d;
      for (let j = 1; j < comps.length; j++) {
        d *= r / comps[j - 1].a;
        inner += comps[j].w * d;
      }
      sum += inner;
    }
    return sum;
  };
}

// Inverse-gamma density w.r.t. log(x): f(x)·x where f is the InvGamma PDF.
// If λ ~ Gamma(α, β) then MPI = 1/λ ~ InvGamma(α, β).
// log(f(x)·x) = α·ln(β) − lnΓ(α) − α·ln(x) − β/x
function invGammaLogDensity(x, alpha, beta) {
  return Math.exp(alpha * Math.log(beta) - lgamma(alpha) - alpha * Math.log(x) - beta / x);
}

// Log-normal density w.r.t. log(x): if ln(X) ~ N(μ, σ²) then this is
// the density on a log-scaled axis, i.e., the normal PDF in log-space.
function logNormalLogDensity(x, mu, sigma) {
  assert(sigma > 0, "logNormalLogDensity: sigma must be positive", {sigma});
  const z = (Math.log(x) - mu) / sigma;
  return Math.exp(-0.5 * z * z) / (sigma * Math.sqrt(2 * Math.PI));
}

// Marginal density of true MPI over the VMT band: integrates the inverse-gamma
// posterior InvGamma(alpha, VMT) against a two-piece log-normal prior on VMT
// (mode vmtBest, with [vmtMin, vmtMax] as its exact 95% interval; see
// splitPriorSigmas). The point-estimate curve
// (InvGamma at vmtBest alone) shows only Poisson/sampling uncertainty;
// marginalizing folds in exposure uncertainty too, so the drawn bell is the
// posterior over true MPI rather than one conditional on knowing VMT exactly.
// A log-UNIFORM prior's hard edges show through as a flat-topped "mesa" whenever
// the sampling bell is narrower than the band (e.g. data-rich Waymo), so the prior
// must be smooth. Returns a density w.r.t. log(x), matching invGammaLogDensity so
// the two compose on the same log axis.

// Two-piece ("split") log-normal prior on VMT: MODE at vmtBest, and each
// authored band endpoint sits at exactly ±1.96 of its own side's sigma, so
// the mass outside [vmtMin, vmtMax] is exactly 5% even for asymmetric bands
// (split sigmaLo:sigmaHi between the tails, not 2.5/2.5 — the price of an
// everywhere-continuous density with the mode at vmtBest). This is the same
// family as the forecast machinery's splitLogNormalSigmas (best-at-mode), per
// the S1 decision 2026-08-21; a single symmetric sigma left only ~92.45%
// between Tesla-July-style asymmetric endpoints. Degenerates to the symmetric
// log-normal (bit-exactly) when the band is log-symmetric.
function splitPriorSigmas(vmtMin, vmtBest, vmtMax) {
  const mu = Math.log(vmtBest);
  const sigmaLo = (mu - Math.log(vmtMin)) / 1.96;
  const sigmaHi = (Math.log(vmtMax) - mu) / 1.96;
  assert(sigmaLo >= 0 && sigmaHi >= 0, "splitPriorSigmas: band not ordered",
    {vmtMin, vmtBest, vmtMax});
  return {mu, sigmaLo, sigmaHi};
}

// Quadrature nodes for integrating over the two-piece VMT prior: every
// marginal MPI CDF and density on the page integrates on these.
// Simpson's rule in z = (ln VMT - mu) / sigma, on each half of the prior
// separately, out to VMT_MARGIN_SIGMAS of that half's own sigma, so the mode
// is a node of both halves. Until 2026-10-03 one grid spanned
// mu - 4·sigmaLo .. mu + 4·sigmaHi, so for any asymmetric band a panel
// straddled the mode, where the prior's second derivative jumps (from
// -1/sigmaLo² to -1/sigmaHi², relative to its height) and Simpson's rule loses
// its h^4 accuracy; together with the ±4σ cut that put displayed MPIs up to
// 7.7e-4 from the documented (untruncated) model (audit #88; the default
// Tesla card read 126,364 for a model value of 126,328). Each half's panel
// count is even and grows with two needs: a z-step of at most
// VMT_MARGIN_SIGMAS / VMT_PRIOR_MIN_PANELS for the Gaussian itself, and a
// step in ln(VMT) of at most VMT_PRIOR_LNV_STEP / sqrt(aMax), because the
// conditional CDF Q(a, v/x) turns over a width of ~1/sqrt(a) in ln v (a
// fixed 21 nodes once biased Waymo's all-incident CI mass to 0.952) and the
// drawn density's narrow sampling bell must not drift between nodes (61 fixed
// nodes put sub-pixel bumps in it). VMT_PRIOR_MAX_PANELS caps the cost.
// Weights carry the Simpson factor, the step and the prior's shape, and are
// normalized to sum to 1 (the stranded tail mass beyond VMT_MARGIN_SIGMAS is
// ~4e-8). Measured on 2026-10-03 against an independent integration of the
// untruncated model (Gauss-Legendre in scipy) over 150 window cards and all
// 1,050 per-month posteriors, the displayed 2.5/50/97.5% quantiles sit
// within 4e-5 relative (the worst are k = 0 on a data-through month's wide
// band; the median window card's error is 3.2e-6), against up to 7.7e-4
// before. That is finer than any tooltip's rounding (one decimal of K, M or
// B: at most four figures) but not the cards' whole miles: the default
// window's Tesla card reads 126,329 for the model's 126,328, 322 of the 450
// whole-mile card values still differ from the model's in their last
// digits, and 16 of 3,150 tooltip values round differently from the model's
// (211 before), each within 4e-5 of a rounding boundary. Re-measured on
// 2026-10-31 on NHTSA's Oct-15-2026 release (2026-10-30 audit, numbers-1;
// the same independent model): the displayed quantiles of all 1,170
// per-month posteriors sit within 4.5e-5 (22 above 4e-5: the worst 4.46e-5,
// Tesla's k = 0 Monthly-track posteriors of the data-through month 2026-09,
// then 4.26e-5, the no-monitor line's k = 0 posteriors of 2026-01, a full
// month whose authored band is lopsided, 531 / 547 / 1,110; the median
// 9.6e-7); the 80% fan edges, drawn but never printed, within 1.02e-4; and
// the default window's cards within 1.6e-5 (2026-07..2026-09's 2.3e-5).
// fault-mixture.qual holds six such estimates to 5e-5.
// A degenerate band (vmtMin = vmtBest = vmtMax) is one node of weight 1 at
// vmtBest exactly, so the marginal reduces bit-for-bit to the point posterior.
const VMT_MARGIN_SIGMAS = 5.5;     // each half of the prior out to this many of its sigmas
const VMT_PRIOR_MIN_PANELS = 20;   // per half: z-steps of at most 5.5 / 20
const VMT_PRIOR_MAX_PANELS = 160;  // per half
const VMT_PRIOR_LNV_STEP = 0.25;   // ln(VMT) steps of at most this / sqrt(aMax)
function vmtPriorNodes(vmtMin, vmtBest, vmtMax, aMax) {
  const {mu, sigmaLo, sigmaHi} = splitPriorSigmas(vmtMin, vmtBest, vmtMax);
  if (sigmaLo + sigmaHi === 0) return {lnv: [mu], v: [vmtBest], w: [1]};
  return simpsonHalvesNodes(mu, sigmaLo, sigmaHi, aMax, z => Math.exp(-0.5 * z * z));
}
// The node rule of vmtPriorNodes, for any density over ln v with a center and
// a sigma on each side: Simpson's rule in z on each half, out to
// VMT_MARGIN_SIGMAS of that half's sigma, the panel counts as described
// above. shape(z, sign, sigma) is the density at center + sign·sigma·z, up to
// a constant factor (the weights are normalized). Until 2026-11-17 this was
// vmtPriorNodes' own loop; ratioPriorNodes shares it since.
function simpsonHalvesNodes(center, sigmaLo, sigmaHi, aMax, shape) {
  const lnv = [], w = [];
  for (const [sigma, sign] of [[sigmaLo, -1], [sigmaHi, 1]]) {
    const wanted = Math.ceil(VMT_MARGIN_SIGMAS * sigma * Math.sqrt(aMax) / VMT_PRIOR_LNV_STEP);
    const panels = 2 * Math.ceil(Math.min(VMT_PRIOR_MAX_PANELS, Math.max(VMT_PRIOR_MIN_PANELS, wanted)) / 2);
    const dz = VMT_MARGIN_SIGMAS / panels;
    for (let j = 0; j <= panels; j++) {
      const z = j * dz;
      const simpson = j === 0 || j === panels ? 1 : j % 2 ? 4 : 2;
      lnv.push(center + sign * sigma * z);
      w.push(simpson * sigma * dz * shape(z, sign, sigma));
    }
  }
  // A half of zero width (vmtMin = vmtBest, or vmtBest = vmtMax) carries no
  // mass; its nodes are dropped rather than evaluated.
  const total = w.reduce((s, x) => s + x, 0);
  const keep = w.map(x => x > 0);
  return {
    lnv: lnv.filter((_, i) => keep[i]),
    v: lnv.filter((_, i) => keep[i]).map(u => Math.exp(u)),
    w: w.filter((_, i) => keep[i]).map(x => x / total),
  };
}

// Nodes for the summary cards' multipliers (multiplierInterval). A
// multiplier is R = (a line's MPI) / (the human MPI), the line's MPI being
// VMT / G with G the rate posterior's gamma (Q(a_K, v / x) = P(MPI <= x | K,
// VMT = v), as in makeMarginalMpiCdf), and the human MPI log-normal with the
// metric's Humans (AV cities) band as its 95% interval (mean muH and sigma s
// in ln, as the distribution chart draws the human curve), independent of
// the line. So R = W / G with W = VMT / human MPI, and R's CDF is the
// marginal MPI CDF's integral with W in place of VMT: these are nodes over ln
// W. ln VMT is the two-piece normal of splitPriorSigmas (mode mu, sigmas sLo
// and sHi), a mixture of two half-normals of masses pLo = sLo / (sLo + sHi)
// and pHi = 1 - pLo; a half-normal less an independent normal is a skew
// normal, so ln W's density at d, with u = mu - muH - d, rLo = hypot(sLo, s)
// and rHi = hypot(sHi, s), is
//   2 pLo / rLo φ(u / rLo) Φ(sLo u / (s rLo)) + 2 pHi / rHi φ(u / rHi) Φ(-sHi u / (s rHi))
// (φ and Φ the standard normal density and CDF). Its tails are normal ones
// of sigma rLo below mu - muH and rHi above, so the nodes are those of
// simpsonHalvesNodes about mu - muH with those sigmas, their spacing set to
// resolve the narrowest feature of the integrand: the gamma kernel's width in
// ln, 1/sqrt(aMax) (the VMT prior's rule), or the density's own shoulder near
// mu - muH, about s wide where the VMT band is lopsided (the Φ factors), so
// aMax is raised to 1 / s² where that is larger. (Without the second, a
// zero-incident line on a 0.8x-3x VMT band against the fatality band's s of
// 0.06 missed the reference by 5e-4 in ln R; with it, by 6e-5, the upper
// half at the VMT_PRIOR_MAX_PANELS cap; multiplier-interval.qual.) A VMT band of no width
// (sLo = sHi = 0) makes both terms the human normal, whatever pLo is: the one
// branch gives it 1/2. A human band of no width has no sigma: it stops here.
// The nodes carry vLo, vMid and vHi, W at the lowest node, the center and the
// highest node, for the quantile bracket (marginalQuantOver).
function ratioPriorNodes(vmtMin, vmtBest, vmtMax, human, aMax) {
  assert(human.lo > 0 && human.lo < human.hi, "ratioPriorNodes: the human band needs a width", {human});
  const {mu, sigmaLo: sLo, sigmaHi: sHi} = splitPriorSigmas(vmtMin, vmtBest, vmtMax);
  const muH = (Math.log(human.lo) + Math.log(human.hi)) / 2;
  const s = (Math.log(human.hi) - Math.log(human.lo)) / (2 * 1.96);
  const rLo = Math.hypot(sLo, s), rHi = Math.hypot(sHi, s), center = mu - muH;
  const pLo = sLo + sHi > 0 ? sLo / (sLo + sHi) : 0.5;
  const phi = t => Math.exp(-0.5 * t * t) / Math.sqrt(2 * Math.PI);
  const density = d => {
    const u = center - d;
    return 2 * pLo / rLo * phi(u / rLo) * normalCdf(sLo * u / (s * rLo))
      + 2 * (1 - pLo) / rHi * phi(u / rHi) * normalCdf(-sHi * u / (s * rHi));
  };
  return {
    ...simpsonHalvesNodes(center, rLo, rHi, Math.max(aMax, 1 / (s * s)), (z, sign, r) => density(center + sign * r * z)),
    vLo: Math.exp(center - VMT_MARGIN_SIGMAS * rLo), vMid: Math.exp(center), vHi: Math.exp(center + VMT_MARGIN_SIGMAS * rHi),
  };
}

// Build a density function for true MPI marginalized over the VMT band. All the
// alpha/band-dependent work (lgamma, node positions, two-piece prior weights) is
// hoisted here so the returned closure's per-x hot loop is just one exp per node —
// the distribution chart evaluates it a few hundred times per curve, live, on the
// slider drag. Each node's exponent stays combined in a single exp (the large
// alpha*u, lgamma, and alpha*ln(x) terms cancel) to avoid overflow at large
// alpha, in the same order as invGammaLogDensity, so a degenerate band's single
// node reproduces the point density bit-for-bit.
function makeMarginalMpiDensity(alpha, vmtMin, vmtBest, vmtMax) {
  const prior = vmtPriorNodes(vmtMin, vmtBest, vmtMax, alpha);
  const lg = lgamma(alpha);
  // ln(prior weight) + alpha·ln(v) − lgamma, per node
  const logW = prior.lnv.map((u, i) => Math.log(prior.w[i]) + alpha * u - lg);
  return x => {
    const alnx = alpha * Math.log(x);
    let sum = 0;
    for (let i = 0; i < prior.v.length; i++) sum += Math.exp(logW[i] - alnx - prior.v[i] / x);
    return sum;
  };
}
// Convenience point-evaluator (rebuilds the closure for one x); used by quals.
function marginalMpiLogDensity(x, alpha, vmtMin, vmtBest, vmtMax) {
  return makeMarginalMpiDensity(alpha, vmtMin, vmtBest, vmtMax)(x);
}

// Compute miles-per-incident estimate with credible interval.
// k = incident count, m = miles driven, massFrac = CI mass (e.g., 0.95)
function estimateMpi(k, m, massFrac) {
  const a = k + 0.5; // posterior shape (Jeffreys prior)
  const tail = (1 - massFrac) / 2;
  return {
    median: 1 / gammaquant(a, m, 0.5),
    lo:     1 / gammaquant(a, m, 1 - tail),
    hi:     1 / gammaquant(a, m, tail),
  };
}

// --- Data and UI ---

let incidents = [];
// A line's month enters the rates only when NHTSA's file is complete for it
// or its company's own dated list covers it (data/slurp.py month_sources;
// the human, 2026-11-20/21: "if we know when a helmer's crash reports end
// then we compute the exact VMT for the crashes. if not, we don't try to
// guess."). Every other line-month at or before NHTSA's data-through month is
// pending (a provisional name): its reports are still arriving. Its VMT row
// is no analysis row (vmtRows never holds it; ghostVmtRows does), and its
// in-scope incidents, with the crashes of a list-covered month that the list
// lacks, are the pending incidents: data/incidents.js's
// PENDING_INCIDENT_DATA, which the incident browser lists, marked
// (RECORD_MARKS), and nothing else reads. Until 2026-11-21 such a month
// counted at an estimated share of its miles.
let pendingIncidents = [];
let vmtRows = [];
// A ghost month is a month after NHTSA's data-through month for which
// data/vmt.csv holds rows: the month in progress, or a finished month no NHTSA
// release has reached. Its rows, and the pending line-months' rows
// (data/vmt.js's GHOST_VMT_CSV_TEXT, read by parseGhostVmtCsv), are only
// drawn, faded, on the VMT charts and the growth charts: no rate uses their
// miles (vmtRows never holds them).
let ghostVmtRows = [];
let faultData = {}; // reportId -> {faultfrac, reasoning}
let monthHelmerEnabled = {HumansAV: true, HumansUS: false, HumansRideshare: false, Tesla: true, TeslaNoMonitor: false, Waymo: true, Zoox: false};
// Collapsible page sections (each <section class="collapsible" id="sec-<id>">).
// Collapsed set is shareable via the URL so a link can foreground one section.
// In index.html's order (url-state.qual): "assumptions" (2026-11-20), the list
// of what the page's figures assume, sits between the summary cards and the
// sanity section.
const SECTION_IDS = ["controls", "vmt", "mpi", "dist", "browser", "markets", "summary", "assumptions", "sanity", "fleet"];
let sectionCollapsed = Object.fromEntries(SECTION_IDS.map(id => [id, false]));
// Unified metric definitions. Each entry fully specifies one MPI variant:
// key/blank (-> label), cardLabel (summary card), incField, countFn (plus
// fracsFn for the at-fault mixtures), fiveDay, the human benchmark bands, and
// whether it's enabled by default. (Line style is per helmer — HELMER_COLORS —
// not per metric.)
//
// To add a new MPI variant, just add one entry here and (if needed) add the
// corresponding incident field accumulation in monthSeriesData().
//
// Human reference MPI ranges from the Kusano et al. methodology
// (surface streets, passenger vehicles, Blincoe underreporting adjustment)
// and FARS/NHTSA. We show ranges because the exact apples-to-apples
// correction is uncertain. The true value should lie within [lo, hi].
//
// lo = most SGO-comparable (Blincoe-adjusted, surface streets, higher rate)
// hi = most conservative (police-reported or observed, lower rate)
//
// Sources:
//   Kusano et al. 7.1M-mi paper (arxiv 2312.12675, Table 3):
//     All crashes: Blincoe-adj 9.67 IPMM, police-reported 4.68 IPMM
//     Any-injury:  Blincoe-adj 2.80 IPMM, observed 1.92 IPMM (Table 3; the
//       paper's results table prints 1.91)
//   Waymo Safety Impact hub per-area human IPMM (thru Sep 2026, eleven
//   areas: the release of Dec 16, 2026 added Miami, Dallas, Houston, San
//   Antonio, Orlando and Nashville, none of which sets an edge; until
//   2026-12-17 thru Jun 2026 over five areas, from CSV3 v2 of Waymo's
//   Oct-2-2026 release notes; supersedes the Kusano et al. 56.7M paper
//   2026-08-22): Any-injury 2.17..7.01 -> blended 4.00 (observed, i.e.
//   without the hub's 32% Blincoe correction: 1.49..4.79 -> 2.73); Airbag
//   (any vehicle) 1.16..3.02 -> 1.77; SSI+ 0.124..0.412 -> 0.225. The CSV3
//   the hub links:
//   https://storage.googleapis.com/waymo-uploads/files/documents/safety/safety-impact-data/CSV3%20-%20Collision%20Counts%20and%20Comparison%20to%20Benchmarks%20202009-202609-2022benchmark.csv
//   CRSS 2024 microdata (NHTSA; weighted crashed in-transport vehicles, VMT
//   3,294,031M per 813791): Hospitalization+ (anyone transported for
//   treatment, or an A or K injury) 0.512 per M mi nationally; for urban
//   non-interstate passenger vehicles, Hospitalization+ involvements per
//   injury-crash involvement 0.543 and per airbag-crash involvement 0.657;
//   "Stopped in Roadway" pre-crash movement 14.6% of crashed in-transport
//   vehicles (urban non-interstate passenger vehicles), 12.9% (all vehicles,
//   all roads). human-benchmark-provenance.qual holds the recipe.
//   Blincoe et al. 2023 (813403): 31.9% of injury-crash vehicles and 59.7% of
//   PDO vehicles unreported (Table 2-9). Its footnote 1 says its crashes leave
//   parking lots out, but the 59.7% is the 2015 edition's (812013, pp.
//   140-142), worked out from a total of insurance claims, which pay for a
//   crash wherever it happens, and neither edition describes a step that takes
//   parking lots out; so a rate raised by it holds them (until 2026-12-24 this
//   comment took the footnote at its word). "Unreported" there is without a
//   police report: of the 12.8M such vehicles of 2010, 5.1M were in crashes
//   their drivers said they had told police of.
//   NHTSA's telephone survey of crashes from December 2008 to May 2010,
//   reported to police or not (M. Davis & Co. 2015, 812183): 17.6% of
//   damage-only crashes [15.1%, 20.1%] and 3.8% of crashes that hurt the
//   respondent as a driver or passenger [1.7%, 6.0%] (people hurt on foot were
//   not asked where) in a parking lot; among those reported to police, 12.0%
//   and 2.7% in a lot and 84.5% and 94.0% on a road (Tables 3.6.3a, b, d, e).
//   Property damage liability claims, one a collision, wherever it was: Swiss
//   Re's human benchmark for cars garaged where Waymo drives, 2.955 per M mi in
//   2024 (December 2026; Waymo's 45 claims in 220.709M mi are 93.10% below it,
//   Table 9; 3.235 over 2017-2024); nationally 2.50 per 100 insured car-years
//   in 2024 (Triple-I, from ISO) at 10,787 miles a car (FHWA, VM-1), 2.318.
//   FARS 2024: national 1.19 fatalities/100M VMT (2023: 1.26).
//   IIHS urban/rural: urban all-road deaths 1.17 (2022), 1.07 (2023), 1.01 (2024)
//   per 100M VMT; 2021 urban peak 1.20.
//
// Derived metrics use the subset-bounding approach: if metric B is a subset
// of metric A, then MPI-B >= MPI-A. The true value is bounded by neighbors.
//
// srcLinks: the URLs of the sources a band's numbers come from; each URL's
// one label is in BENCHMARK_SOURCES below.
//
// srcAiText: true marks a src that is AI text, so the derivations table
// renders it as AI text (.ai-text, green; the VMT sources table's legend:
// "green text = AI-generated"), and a card's [?] tooltip, plain text, opens
// it with AI_TEXT_PREFIX (2026-11-03); a src without it renders plain, as every
// srcNote does (both srcNotes are the human's translations; plain since
// 2026-11-03, open question 33). Ten carry it
// (quals/ai-derivation-text.qual.mjs): the nonstationary non-parking-lot and
// at-fault bands' of AV cities and the US average, which an agent wrote on
// 2026-12-24, when the human ranges took in crashes in parking lots; the
// Uber/Lyft fatality band's, which an agent rewrote on 2026-11-21 for that
// band's new counting basis (audit A12 of 2026-11-20); the four of decision 23(b) of the
// 2026-11-01 open questions (2026-11-02), namely the AV-cities fatality
// band's, which the human committed labelled "Claude:" (2026-08-31, in place
// of an agent's Latin of 2026-08-28; the label dropped from its text on
// 2026-11-03 at the human's word, its tooltip taking it from
// AI_TEXT_PREFIX), and the AV-cities injury, airbag and
// serious-injury+ bands' Waymo-hub derivations, an agent's English of
// 2026-08-22, since edited by agents in their figures and in "six cities" ->
// "five areas" (9c41e6d, 2026-09-04) and "five areas" -> "eleven areas"
// (2026-12-17); and the US-average fatality band's,
// which the human labelled "Claude:" on 2026-11-03 (and took the label off
// again in 80b73d9, the commit that gave it this flag). On 2026-11-03 the
// human reviewed each src that day's to-do pass marked as an agent's in
// whole or in part (open question 33), and a DONE comment above each of
// those gives its history, but for the US-average injury and fatality srcs,
// whose to-do comments the review removed (the fatality one in favour of
// the "Claude:" label). That pass missed one, the US-average all-incidents
// src (agent English with the human's caveat), which the human reviewed
// later that day without an edit: it renders plain, under a DONE comment
// like the others. Every other src is the human's.
//
// fiveDay: true marks metrics whose qualifying incidents are structurally on
// NHTSA's five-day reporting track — Third Amended SGO (Apr 24, 2025)
// Request No. 1.D requires a report within 5 days of notice for a crash
// involving a fatality, hospital transport, a vulnerable-road-user strike,
// an airbag deployment, or (ADS) a tow-away. Everything else rides the
// Monthly track (Request No. 2) and gets the incident-coverage thinning in a
// month a company's own dated list covers (a list can lack a crash its
// company files late in a Monthly report; slurp.py preprint_coverage), on
// top of the receipt-coverage scaling every metric gets there (the list's
// share of the month's miles; see monthSeriesData). Until 2026-11-21 NHTSA's
// partly reported data-through month, and the months inside a helmer's extra
// Monthly-report lag, counted too, thinned the same two ways by estimated
// shares; they are pending now and enter no metric (slurp.py
// month_sources). Only metrics
// whose counting predicate GUARANTEES a Request No. 1.D trigger get the flag
// (fatality, hospitalization, airbag, and since 2026-09-04 seriousInjury:
// every SSI+ severity the whitelist admits — "Serious", "Serious W/
// Hospitalization", "Fatality" — is hosp:true in SEVERITY_INFO, so SSI+ is a
// strict subset of the five-day hospitalization metric and must not get a
// smaller denominator than its superset; the dictionary's unseen "Serious
// Without Hospitalization" would crash the severity whitelist and reopen this).
//
// Note: the AV-cities (HumansAV) benchmarks are scoped to AV operating
// areas, which have higher crash rates than the nationwide average — more
// apples-to-apples than the raw national numbers. Scope varies by metric:
// the Kusano/hub-derived bands (all/injury/airbag/seriousInjury) are
// surface-street rates, the fatality band is all-urban-roads
// (freeway-inclusive, matching the AV side's all-roads scope), and the
// HumansUS bands are national all-road-type rates. The AV numerators and
// denominators include some freeway driving (Waymo's from late 2025, its
// freeway-coded crashes starting in Oct 2025, with freeway rides suspended
// May 21 to Jul 29, 2026; Tesla highway rides from Sep 2025) that the
// surface-street benchmarks exclude — a pro-AV residual for the
// crash-frequency metrics; per the 2026-06-26 investigation it is immaterial
// (on 2026-10-31, 10 of 2,220 incidents freeway-coded, all Waymo; one,
// 30270-13955, a hospital transport, so it counts in Hospitalization+; none
// an airbag, serious or fatal crash).
//
// One label per benchmark source, keyed by URL (audit #68, 2026-10-03). Every
// humanMPI srcLinks entry is a URL from this table, so a list that gathers
// several bands' sources (a human card's "Benchmarks:" line) names each
// source once. Until 2026-10-03 each srcLinks entry carried its own label, and
// the same URL appeared under two (e.g. arXiv 2312.12675 as "... 2024, Table 3"
// and "... 2024"); where it did, the table keeps the more specific one.
const BENCHMARK_SOURCES = {
  "https://arxiv.org/abs/2312.12675": "Kusano et al. 2024, Table 3",
  "https://arxiv.org/abs/2505.01515": "Kusano et al. 56.7M (arxiv 2505.01515)",
  "https://waymo.com/safety/impact/": "Waymo safety impact (339.1M mi)",
  "https://storage.googleapis.com/waymo-uploads/files/documents/safety/safety-impact-data/Waymo_Safety_Impact_Data_Hub_Release_Notes_20261216.pdf": "Waymo Data Hub release notes",
  "https://www.nhtsa.gov/sites/nhtsa.gov/files/2025-04/third-amended-SGO-2021-01_2025.pdf": "Third Amended SGO (2025)",
  "https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791": "NHTSA 2024 crash summary",
  "https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/": "NHTSA CRSS 2024",
  // The label was put to the human, after "NHTSA CRSS 2024", and approved
  // (2026-12-18, audit A4: "yes").
  "https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/FARS/2024/National/": "NHTSA FARS 2024",
  "https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013": "Blincoe et al. 2015 (underreporting)",
  "https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403": "Blincoe et al. 2023",
  "https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812506": "NHTSA critical reason (94%)",
  // The next four (2026-12-24, parking lots on the human side) carry an
  // agent's labels, names and years only.
  "https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812183": "NHTSA telephone survey (812 183)",
  "https://www.swissre.com/dam/jcr:4383f392-74c4-4aea-930e-2b452fb5ccfd/Waymo%20Driver_Brochure.pdf": "Swiss Re 2026",
  "https://www.iii.org/table-chart/private-passenger-auto-insurance-losses-2015-2024-1": "Triple-I 2024",
  "https://www.fhwa.dot.gov/policyinformation/statistics/2024/vm1.cfm": "FHWA VM-1 2024",
  // (at /topics/ until 2026-11-02, which now answers with a permanent
  // redirect here; 2026-10-30 audit, LNK-4)
  "https://www.iihs.org/research-areas/fatality-statistics/detail/urban-rural-comparison": "IIHS urban/rural comparison",
  "https://www.uber.com/us/en/about/reports/us-safety-report/": "Uber US Safety Report",
  "https://www.lyft.com/blog/posts/2024-safety-transparency-report": "Lyft Safety Transparency Report",
};
// Link lists join with a semicolon: "Kusano et al. 2024, Table 3" carries a
// comma, which made a comma-joined list read it as two entries.
const SOURCE_LIST_SEP = "; ";
function sourceLink(url) {
  const label = BENCHMARK_SOURCES[url];
  assert(label !== undefined, "benchmark source URL missing from BENCHMARK_SOURCES", {url});
  return `<a href="${escAttr(url)}">${escHtml(label)}</a>`;
}
// The note a fractional fatality count carries wherever it prints (the cards,
// the MPI and distribution charts' tooltips, the Sensitivity table), the
// fatality metric's countNote below (decision #1 of the 2026-10-04 audit,
// the human's "Add a note"): Waymo's card read "Fatality: 0.8 incidents"
// beside a severity table counting 2 fatal crashes, with nothing saying why.
const FRACTIONAL_DEATH_NOTE = `This count can be fractional because each fatal crash is counted as 1/(number of vehicles involved) for reasons articulated in an article by Kelsey Piper.`;
// The inputs of the Humans (Uber/Lyft) fatality band (the fatality metric's
// humanMPI below; quals/human-benchmark-provenance.qual.mjs holds each to
// its source).
// RIDESHARE_FATALITY_RATES: the two companies' own published rates, deaths
// per 100M miles on their platforms: Uber's for 2019-2020 (its US Safety
// Report), and Lyft's for 2021-2022, the mile-weighted average of its two
// yearly rates (its 2020-2022 report, p. 11: 36 deaths at 0.86 in 2021 and 50
// at 1.02 in 2022, so 86 deaths over 36/0.86 + 50/1.02 = 90.88 x 100M miles,
// 0.946; until 2026-10-03 the src said 0.94, the plain mean, audit #71).
// FARS_2024_FATAL_CRASHES: the vehicles in transport in the fatal crashes of
// 2024 nationally, and those crashes: 1.543 vehicles per fatal crash, the
// factor that puts those rates on the AV side's counting basis
// (rideshareFatalMpi). The vehicles are from FARS 2024's national file (the
// sum of VE_FORMS over its crash table, its vehicle table's row count; 57,537
// with parked and working vehicles); the crashes are that file's crash rows,
// which NHTSA 813791 prints (Table 2). Until 2026-12-18 both were cited to
// 813791, which does not hold the 56,011 (audit A4 of 2026-12-17).
const RIDESHARE_FATALITY_RATES = {uber: 0.62, lyft: (36 + 50) / (36 / 0.86 + 50 / 1.02)};
const FARS_2024_FATAL_CRASHES = {vehicles: 56011, crashes: 36297};
// x to n significant figures (a band edge computed from its inputs).
function sigFigs(x, n) {
  const p = 10 ** (Math.floor(Math.log10(x)) - (n - 1));
  return Math.round(x / p) * p;
}
// Miles per fatal crash on the AV side's counting basis, from a rideshare
// company's published deaths per 100M miles, to three significant figures.
// The published rate counts every death in a crash involving one of the
// platform's cars in full (Uber's 2021-2022 report, Appendix V: "Each rate is
// double counting the same fatality"), where the AV side counts each fatal
// crash once across its vehicles (1/vehiclesInvolved, the fatality metric
// below); so the miles per death are multiplied by the national number of
// vehicles per fatal crash. The companies publish no such mix of their own
// (the assumptions list's entry humans-rideshare-fatal-basis says what that
// leaves open).
function rideshareFatalMpi(deathsPer100M) {
  return sigFigs(1e8 / deathsPer100M * FARS_2024_FATAL_CRASHES.vehicles / FARS_2024_FATAL_CRASHES.crashes, 3);
}
const METRIC_DEFS = [
  { key: "all",
    blank: "any",
    cardLabel: "All incidents",
    incField: "incTotal",

    defaultEnabled: false, primary: true,
    countFn: rec => rec.incidents.total,
    // Both edges hold crashes in parking lots, as the AV count does (the
    // human, 2026-12-24: "could we estimate human parking lot crashes ...?").
    // The low edges had them all along (the unreported shares rest on
    // insurance claims and NHTSA's telephone survey, which take in a crash
    // anywhere; the sources above). The high edges, police-reported rates on
    // roads, did not, so they add the parking-lot crashes reported to
    // police, at the telephone survey's ratio of lots to roads among reported
    // crashes (12.0/84.5 = 0.142 for damage-only, 2.7/94.0 = 0.029 for injury
    // crashes): 4.68 -> 5.13 per M mi in AV cities (hi 214,000 until then) and
    // 3.33 -> 3.70 nationally (300,000). human-benchmark-provenance.qual
    // derives every edge of this metric, the two nonstationary ones and
    // at-fault.
    humanMPI: {
      HumansAV: {lo: 103000, hi: 195000,
        // Kusano Blincoe-adj (9.67 IPMM) to police-reported with parking lots
        // (2.76 x 1.142 + 1.92 x 1.029 = 5.13 IPMM)
        // DONE (open question 33): mixed authorship. The text before "caveat:" dates from 4af9946 (2026-02-26), its author not recorded; the caveat is your translation (d7c0e20). Renders plain. (2026-12-24: an agent made hi's 4.68 5.13 and added the Latin.)
        src: 'lo: 1M/9.67 Blincoe-adj IPMM; hi: 1M/5.13 police-reported IPMM; parking lots included in both; caveat: since June 16, 2025 (Third Amended SGO) minor crashes where another vehicle struck the AV (under $1,000 damage, no severity trigger) are exempt from AV reporting; this deflates AV all-incident counts vs any human benchmark; Waymo now calls this comparison impossible.',
        // Kusano's 9.67 is Blincoe et al. 2023-adjusted (its p. 5); the release
        // notes are the current (Dec 16, 2026) edition, the one the hub links,
        // which keeps the cited "impossible" passage (audit #42, #69).
        srcLinks: [
          'https://arxiv.org/abs/2312.12675',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812183',
          'https://www.nhtsa.gov/sites/nhtsa.gov/files/2025-04/third-amended-SGO-2021-01_2025.pdf',
          'https://storage.googleapis.com/waymo-uploads/files/documents/safety/safety-impact-data/Waymo_Safety_Impact_Data_Hub_Release_Notes_20261216.pdf',
        ]},
      // CRSS 2024 (813791): ~6.18M police-reported crashes/yr, ~1.77 vehicles
      // per crash, ~3,294B VMT -> ~3.3 crashed vehicles per M mi (unchanged
      // from the 2022/2023 inputs at this precision). Blincoe underreporting
      // (~60% of property-damage-only and 24% (Blincoe 2015, 812013) to 32%
      // (Blincoe 2023, 813403) of injury crashes unreported) roughly doubles
      // that -> ~7.3 per M mi (recomputed from CRSS2024CSV.zip on 2026-12-24:
      // 3.329 per M mi, 0.906 of it in injury crashes; 7.27 at 59.7% and the
      // middle 28%). hi adds the parking lots: 3.70 per M mi. Edges to two
      // significant figures.
      HumansUS: {lo: 140000, hi: 270000,
        // DONE (open question 33): mixed authorship, missed by the 2026-11-03 to-do pass. The text before "caveat:" is agent English (f4c89ef, 2026-06-11), its "~7.1" and "~3.3" made "~7" and "~3" in a3c39bb (2026-10-05), resolving the 2026-10-04 audit's to-do #41; the caveat is your translation (d7c0e20). Renders plain. (2026-12-24: an agent made hi's ~3 ~3.7 and added the Latin.)
        src: 'lo: ~7 IPMM Blincoe-adjusted crashed-vehicle rate; hi: ~3.7 IPMM police-reported (CRSS national, all road types); parking lots included in both; caveat: same as for humans in AV cities above',
        srcLinks: [
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812183',
          'https://www.nhtsa.gov/sites/nhtsa.gov/files/2025-04/third-amended-SGO-2021-01_2025.pdf',
          'https://storage.googleapis.com/waymo-uploads/files/documents/safety/safety-impact-data/Waymo_Safety_Impact_Data_Hub_Release_Notes_20261216.pdf',
        ]},
    },
  },
  { key: "nonstationary",
    blank: "nonstationary",
    cardLabel: "Nonstationary",
    incField: "incNonstationary",

    defaultEnabled: false, primary: false,
    countFn: rec => nonstationaryIncidentCount(rec.incidents.speeds),
    // The AV side drops every 0-mph incident (nonstationaryIncidentCount), so
    // the human band drops the crashed vehicles that were stationary at
    // impact: the all-crash band / (1 - the CRSS 2024 share of crashed
    // in-transport vehicles whose pre-crash movement was "Stopped in
    // Roadway", P_CRASH1 = 5) — 14.587% for urban non-interstate passenger
    // vehicles (AV cities; 14.79% if the 1.35% coded "Unknown" (P_CRASH1 = 99)
    // are left out of the base, 14.62% with "Disabled or Parked in Travel Lane"
    // added), 12.937% for all vehicles on all roads (US average). Both human
    // benchmarks count in-transport vehicles only (Kusano et al. 2024: those
    // "traveling (moving or stopped) in the roadway"), so parked vehicles were
    // never in them. Until 2026-10-03 the bands instead divided by 0.95-0.97
    // for a "hit-while-parked" share and kept the stopped vehicles the AV side
    // drops (106k-225k and 144k-316k; audit #2). P_CRASH1 is the movement
    // before the critical event, so a vehicle coded "Decelerating" (5% of
    // vehicles) or "Starting in Road" (0.9%) may also have been at 0 mph at
    // impact: the share is a floor, a pro-AV residual if anything. The same
    // share is taken for the crashes in parking lots the all-incidents band
    // holds, which CRSS does not cover. Edges to 3 significant figures;
    // human-benchmark-provenance.qual re-derives them (hi 251,000 and 345,000
    // until 2026-12-24, before the all-incidents hi took in parking lots).
    humanMPI: {
      HumansAV: {lo: 121000, hi: 228000,
        // All-crash range (AV cities)
        // divided by (1 - 14.6%), the CRSS 2024 share of crashed in-transport
        // vehicles that were stopped in the roadway at impact (pre-crash
        // movement "Stopped in Roadway"; urban non-interstate passenger
        // vehicles), matching the AV side's removal of its 0-mph incidents;
        // parked vehicles are not in the in-transport benchmark, so there is no
        // parked-vehicle step.
        src: "All-crash range (AV cities) divided by (1 - 14.6%), the CRSS 2024 share of crashed in-transport vehicles that were stopped in the roadway at impact, matching the AV side's removal of its 0mph incidents",
        srcLinks: [
          'https://arxiv.org/abs/2312.12675',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812183',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
        ]},
      HumansUS: {lo: 161000, hi: 310000,
        // US-average all-crash range
        // divided by (1 - 12.9%), the CRSS 2024 share of crashed in-transport
        // vehicles stopped in the roadway at impact (all vehicles, all roads).
        // DONE (open question 33): you adopted an agent's to-do recap word for word (b068a10), with no "Claude:" label. Renders plain.
        src: "US-average all-crash range divided by (1 - 12.9%), the CRSS 2024 share of crashed in-transport vehicles stopped in the roadway at impact (all vehicles, all roads).",
        srcLinks: [
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812183',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
        ]},
    },
  },
  { key: "roadwayNonstationary",
    blank: "nonstationary non-parking-lot",
    cardLabel: "Nonstationary non-parking-lot",
    incField: "incRoadwayNonstationary",

    defaultEnabled: false, primary: false,
    countFn: rec => roadwayNonstationaryIncidentCount(rec),
    // The AV side: a moving crash whose Roadway Type's class is "road" in
    // the reviewed table (ROADWAY_CLASS: "Parking Lot" and, since
    // 2026-11-21, "Parking Garage" are parking facilities, and "Unknown"
    // counts as a road, the cautious reading; monthSeriesData).
    // The human side: the nonstationary band with the crashes in parking lots
    // left out, as this metric leaves the AV's out. lo: the all-incidents
    // rate raised for unreported crashes, less the telephone survey's share in
    // parking lots (17.6% of its damage-only part, 3.8% of its injury part:
    // 9.67 -> 8.36 per M mi in AV cities, 7.27 -> 6.16 nationally), then the
    // nonstationary division by one minus the share stopped in the roadway.
    // hi: that division of the police-reported rate on roads, which never held
    // them (Kusano et al.'s AV-city benchmark is state police crash data
    // restricted to surface streets, California's leaving out private
    // property; CRSS samples trafficway crashes only). Until 2026-12-24 both
    // edges were the nonstationary band's, on the reading that both human
    // benchmarks leave parking lots out, which the low edge's do not (the
    // sources above); until 2026-10-03, those edges nudged up ~1.3% for a
    // "similar ratio".
    humanMPI: {
      HumansAV: {lo: 140000, hi: 251000,
        src: "lo: Nonstationary's lo with crashes in parking lots taken out (17.6% of damage-only crashes and 3.8% of crashes that hurt a driver or passenger, by NHTSA's telephone survey); hi: Nonstationary's hi before parking lots were added to it, since police data cover roads only",
        srcAiText: true,
        srcLinks: [
          'https://arxiv.org/abs/2312.12675',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812183',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
        ]},
      HumansUS: {lo: 190000, hi: 345000,
        src: "The same two steps as for humans in AV cities above, from the US-average Nonstationary range",
        srcAiText: true,
        srcLinks: [
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812183',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
        ]},
    },
  },
  { key: "atfault",
    blank: "at-fault",
    cardLabel: "At-fault",
    incField: "incAtFault",

    needsFault: true,
    defaultEnabled: true, primary: false,
    countFn: rec => rec.incidents.atFault,
    // Fractional faultfracs are PROBABILITIES, so the posterior mixes over the
    // Poisson-binomial of the true at-fault count (see mixtureComponents).
    fracsFn: rec => rec.incidents.atFaultFracs,
    // lo: every crash at the any-damage level the driver's fault, so the
    // all-incidents lo. (At that level, which is what the SGO captures, the
    // marginal contacts nobody reports are predominantly single-vehicle and
    // self-inflicted: curb strikes, fixed objects; so the at-fault share rises
    // toward 1. A judgment, the edge kindest to the AVs.)
    // hi: how often insurers paid, or set money aside, for damage a driver did
    // to other people's property, one claim a collision, wherever the crash
    // was, parking lots included. AV cities: Swiss Re's 2.955 per M mi for
    // accident year 2024 (Waymo's 45 claims in 220.709M mi are 93.10% below
    // it), the year nearest the AVs' miles; its whole period, 2017-2024, gives
    // 3.235 (309,000) and its lowest window, 2020-2024, 2.81 (356,000). US:
    // 2.50 paid claims per 100 insured car-years over the average light
    // vehicle's 10,787 miles, 2.318 per M mi. A minimum for how often people are at
    // fault: it misses crashes nobody claimed for and those that damaged only
    // the driver's own car (a payout for a driver not at fault is occasional,
    // Swiss Re says). Waymo's 45 claims leave out riders opening doors (0.426
    // per M mi with them), which the human rate cannot. Swiss Re did its study in a research partnership
    // with Waymo, which the src says. Until 2026-12-24 hi was the police-
    // reported all-crash hi over a 50% at-fault share (428,000 and 600,000),
    // which had drivers at fault less often than their insurers paid for.
    humanMPI: {
      HumansAV: {lo: 103000, hi: 338000,
        src: "lo: the all-incidents lo, as if every crash at any-damage severity were the driver's fault (a judgment); hi: 1M/2.955 IPMM, the property damage claims insurers paid or reserved for over crashes in 2024 by cars garaged in five of Waymo's metros, parking lots included. Read it as a minimum for how often people are at fault: it misses crashes nobody claimed for and those that damaged only the driver's own car. It is worked out from a study by Swiss Re, Waymo's research partner, which puts Waymo's 0.204 claims per million miles (riders opening doors left out) 93.1% below the human rate.",
        srcAiText: true,
        // Blincoe et al. 2023, the edition behind Kusano's 9.67 (until
        // 2026-10-03 this linked the 2015 edition; audit #42).
        srcLinks: [
          'https://arxiv.org/abs/2312.12675',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://www.swissre.com/dam/jcr:4383f392-74c4-4aea-930e-2b452fb5ccfd/Waymo%20Driver_Brochure.pdf',
        ]},
      HumansUS: {lo: 140000, hi: 431000,
        src: "lo: the US-average all-incidents lo, as if every crash at any-damage severity were the driver's fault (a judgment); hi: 1M/2.318 IPMM, from 2.50 paid property damage claims per 100 insured cars in 2024 (Triple-I, without Massachusetts, Michigan and New Jersey) and the 10,787 miles an average light vehicle drove that year (FHWA); a minimum for the same reasons as for humans in AV cities above",
        srcAiText: true,
        srcLinks: [
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://www.iii.org/table-chart/private-passenger-auto-insurance-losses-2015-2024-1',
          'https://www.fhwa.dot.gov/policyinformation/statistics/2024/vm1.cfm',
        ]},
    },
  },
  { key: "injury",
    blank: "injury-causing",
    cardLabel: "Injury",
    incField: "incInjury",

    defaultEnabled: false, primary: false,
    countFn: rec => rec.incidents.injury,
    // AV-cities band = the Waymo Safety Impact hub's per-city human benchmark
    // range (Phoenix 2.17 to SF 7.01 IPMM across eleven areas, thru Sep 2026;
    // supersedes Kusano 56.7M), blended central 4.00. Band edges = 1M /
    // per-city IPMM.
    humanMPI: {
      HumansAV: {lo: 143000, hi: 461000,
        src: 'Waymo Safety Impact hub (thru Sep 2026, eleven areas): human any-injury 2.17 (Phoenix) to 7.01 (SF) IPMM, blended 4.00 (supersedes the Kusano 56.7M paper values 2.09-8.02)',
        srcAiText: true,
        srcLinks: [
          'https://waymo.com/safety/impact/',
          'https://arxiv.org/abs/2505.01515',
        ]},
      // CRSS/813791 (2024): 1,676,700 injury crashes/yr * ~1.77 vehicles per
      // crash (1.83 for injury crashes) / 3,294B VMT -> ~0.90-0.93
      // injury-crashed vehicles per M mi police-reported (the band's 0.92 was
      // derived on the 2022 inputs 1.66M / ~3.2T VMT; within 3%, kept);
      // Blincoe (24-32% of injury crashes unreported) -> ~1.28 per M mi.
      HumansUS: {lo: 780000, hi: 1090000,
        src: 'lo: ~1.28 IPMM Blincoe-adjusted injury crashed-vehicle rate; hi: ~0.92 IPMM police-reported (CRSS national)',
        // Both Blincoe editions: 0.92/(1 - 0.28) = 1.28, 28% being the
        // midpoint of 2015's 24% and 2023's 32% (audit #42).
        srcLinks: [
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
        ]},
    },
  },
  { key: "atfaultInjury",
    blank: "at-fault injury-causing",
    cardLabel: "At-fault injury",
    incField: "incAtFaultInjury",

    needsFault: true,
    defaultEnabled: false, primary: false,
    countFn: rec => rec.incidents.atFaultInjury,
    fracsFn: rec => rec.incidents.atFaultInjuryFracs,
    // At-fault injury: intersection of at-fault and injury crashes.
    // Shares use the expert-avoidability standard to match the faultfrac
    // criterion (P(expert human avoids)), not legal allocation:
    // lo: injury lo (143k) / ~94% share (NHTSA critical reason: driver error
    //   in ~94% of crashes; taken as the LARGEST share an expert could avoid —
    //   an upper bound, which is what dividing the LOW edge by it needs) ≈ 152k
    //   NB: NHTSA's summary (Crash Stats DOT HS 812 506, Mar 2018, the reissue
    //   of 812115, Feb 2015; linked since 2026-11-02) itself disclaims that
    //   "critical reason" means crash cause or fault assignment; reading
    //   driver-error-as-critical-reason as an upper bound on expert
    //   avoidability is this repo's own assumption
    //   (ratified 2026-06-12, re-ratified 2026-08-21 as Codex M3).
    // hi: injury hi (461k) / 50% share ≈ 922k
    //   50% = legal-allocation floor (single-vehicle 100%, multi ~50%);
    //   expert-avoidability can't be lower. (Until 2026-12-24 at-fault's hi was
    //   the all-crash hi over the same 50%; it is a claims rate now. Its
    //   counterpart here, bodily injury claims in the same Swiss Re report, would
    //   put this edge at 817k: Waymo's 12 claims in 220.709M mi are 95.56%
    //   below the human rate of 2024, 1.225 per M mi. That is an average over five
    //   metros, though, and this edge the lowest single area's, so it does not
    //   apply here: AGENTS.md open question 49.)
    //   (Re-derived 2026-12-17 on the thru-Sep-2026 hub
    //   files, 2026-10-27 on the corrected hub files,
    //   2026-09-25 on the thru-Jun-2026 hub injury band, and 2026-07-24 when
    //   the injury band's
    //   repin to the Kusano 56.7M per-city range left this stale at the old
    //   blended anchors, 272k–1,050k.)
    humanMPI: {
      HumansAV: {lo: 152000, hi: 922000,
        // DONE (open question 33): agent English (eeb59c0, 2026-06-12; agents changed only its figures since) you never translated or edited; renders plain (the Latin-microcopy rule wanted Latin with a recap).
        src: 'lo: injury lo (143k) / ~94% expert-avoidability share (NHTSA critical reason); hi: injury hi (461k) / 50% legal-allocation floor',
        // DONE (open question 33): your translation (f75b903, 2026-08-31; on Nov 2 an agent changed "812115's" to "812 506's" under the link update you approved), yet it renders green: the table wraps every srcNote in .ai-text. Renders plain since 2026-11-03, when the table stopped wrapping srcNotes.
        srcNote: "94% = NHTSA 812 506's share of crashes critically attributed to the driver (neither cause nor fault, per NHTSA) which we use here as an upper bound on expert avoidability.",
        // The injury band's source and the 94%'s (audit #41: Kusano Table 3
        // and NHTSA 813791, linked until 2026-10-03, feed no number here).
        srcLinks: [
          'https://waymo.com/safety/impact/',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812506',
        ]},
      HumansUS: {lo: 830000, hi: 2180000,
        // DONE (open question 33): agent English (eeb59c0, 2026-06-12; agents changed only its figures since) you never translated or edited; renders plain (the Latin-microcopy rule wanted Latin with a recap).
        src: 'lo: US injury lo (780k) / ~94% expert-avoidability share (NHTSA critical reason); hi: US injury hi (1.09M) / 50% legal-allocation floor',
        // DONE (open question 33): your translation (f75b903, 2026-08-31), yet it renders green, as the note above. Renders plain since 2026-11-03, as the note above.
        srcNote: "[same as above for humans in AV cities]",
        // The US injury band's sources and the 94%'s (audit #41: the 94%'s
        // source was missing until 2026-10-03).
        srcLinks: [
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812506',
        ]},
    },
  },
  { key: "hospitalization",
    blank: "hospitalization",
    cardLabel: "Hospitalization+",
    incField: "incHospitalization",

    defaultEnabled: false, primary: false,
    fiveDay: true, // hospital transport = SGO Request No. 1.D.ii
    countFn: rec => rec.incidents.hospitalization,
    // SGO "W/ Hospitalization" = transported to hospital (incl ER visits for
    // minor injuries — most Waymo hosp are "Minor W/ Hosp"); with "Serious"
    // and "Fatality" (hosp: true in SEVERITY_INFO) this is Hospitalization+.
    // The human bands rest on CRSS's direct measurement of transport (audit
    // #1, 2026-10-03; until then both said no human hospital-transport rate
    // exists: AV cities was bracketed between airbag and SSI+, 617k-4.695M,
    // and US average log-interpolated, 1.8M-7.9M, both centers ~2x too safe).
    // CRSS 2024 person.csv HOSPITAL 1-6 = transported for treatment (EMS air,
    // law enforcement, EMS unknown mode, transported unknown source, EMS
    // ground, other; 0 = not transported; 8/9 not reported/unknown, counted
    // as not transported: imputing them at the known transport rate of their
    // injury severity would add ~3.5%). The human Hospitalization+ crash
    // = anyone transported, or an A or K injury (MAX_SEV 3-4), the analog of
    // the page's hosp severities. Weighted crashed in-transport vehicles,
    // VMT 3,294,031M (813791). human-benchmark-provenance.qual holds the
    // per-area inputs and re-derives every edge.
    humanMPI: {
      // AV cities: CRSS 2024 urban non-interstate passenger vehicles (BODY_TYP
      // 1-49): Hospitalization+ involvements / injury-crash involvements =
      // 0.54291, / airbag-crash involvements = 0.65732 (a ratio of rates, not
      // a share: only 37% of airbag-crash involvements had a transport).
      // Applied to the hub's per-area police-reported rates (the CSV3 of the
      // Dec-16-2026 release, thru Sep 2026, eleven areas, Dynamic): OBSERVED
      // any-injury (not the 32% Blincoe-corrected 2.17..7.01 the injury band
      // uses, since the CRSS ratio is police-reported on both sides) Phoenix
      // 1.486, SF Bay 4.788, LA 1.626, Austin 2.533, Atlanta 4.425, Miami
      // 2.912, Dallas 2.230, San Antonio 2.702, Nashville 4.029, Houston
      // 2.642, Orlando 1.926; any-vehicle airbag 1.444 / 2.121 / 1.156 / 2.776
      // / 3.016 / 2.159 / 2.427 / 2.866 / 3.002 / 2.524 / 1.328. Band = the
      // per-area extremes across both routes: lo 1M/(4.788 x 0.54291) =
      // 384.7k (SF Bay, injury route), hi 1M/(1.156 x 0.65732) = 1.316M (LA,
      // airbag route); the mileage-blended routes give 675k (injury) and
      // 858k (airbag), and the band's geometric center is 713k (thru Jun
      // 2026 over five areas: 401.7k, 1.377M (Phoenix, injury route), 714k,
      // 946k, 745k; Sep-24 files: 405.8k, 1.376M, 714k, 942k, 749k). On the
      // all-vehicle basis the ratios
      // are 0.552 / 0.702 (edges within 2%); restricted to posted limits <= 50
      // mph (a surface-street proxy that also drops the 15% with no limit
      // reported) they are 0.525 / 0.600 (injury-route edges +3.5%). The
      // hub's injury and airbag benchmarks carry no underreporting correction
      // here (the hub applies none to airbag), so unlike the US band this one
      // has no Blincoe edge.
      // HumansRideshare is computed from HumansAV by the loop below.
      HumansAV: {lo: 385000, hi: 1320000,
        // CRSS-measured ratio of
        // crash involvements with a hospital transport (or a serious or fatal
        // injury) to injury-crash involvements (0.543) and to airbag-crash
        // involvements (0.657) (CRSS 2024, urban non-interstate passenger
        // vehicles), applied to the Waymo hub's per-area police-reported
        // any-injury rates (observed, not underreporting-adjusted: 1.49 Phoenix
        // to 4.79 SF Bay Area IPMM) and airbag rates (1.16 LA to 3.02 Atlanta)
        // (the hub's CSV3 thru Sep 2026, eleven areas); the band spans the
        // per-area extremes of both routes, 1M/2.60 (SF Bay Area, injury route)
        // to 1M/0.760 (LA, airbag route); mileage-blended: 1M/1.48 (injury
        // route), 1M/1.17 (airbag route).
        src: "CRSS-measured ratio of crashes with hospital transport or serious/fatal injury to injury crashes and to airbag crashes applied to Waymo's published per-area police-reported any-injury rates, not underreporting-adjusted",
        // The release notes of the release whose CSV3 gives the edges (Dec 16,
        // 2026, data through September; until 2026-12-17 the Oct 2 edition,
        // whose p. 2 linked CSV3 v2 while the hub page's CSV3 link served v1):
        // linked since 2026-10-31 (2026-10-30 audit, LNK-2).
        srcLinks: [
          'https://waymo.com/safety/impact/',
          'https://storage.googleapis.com/waymo-uploads/files/documents/safety/safety-impact-data/Waymo_Safety_Impact_Data_Hub_Release_Notes_20261216.pdf',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
        ]},
      // US average: hi = the police-reported national Hospitalization+ rate,
      // 0.51169 per M mi (all in-transport vehicles, all roads) = 1.954M;
      // lo = that rate raised for the 31.9% of injury-crash vehicles not
      // reported to police (Blincoe et al. 2023, Table 2-9) = 1.331M. 31.9%
      // is an upper bound for transport crashes: unreported injury crashes
      // "tend to involve only minor or moderate injuries" (813403 p. 3), and
      // the unreported share falls with severity (MAIS1 33.9%, MAIS2 27.2%,
      // MAIS3 6.3%, MAIS4+ 0). Transport alone (no A/K) gives 0.504 per M mi
      // (1.98M). Edges to 4 significant figures (at 3, fmtMiles would show
      // 1,950,000 as "1.9M").
      HumansUS: {lo: 1331000, hi: 1954000,
        // hi is the CRSS 2024
        // national rate of crashed in-transport vehicles in police-reported
        // crashes with a hospital transport or a serious or fatal injury, 0.512
        // per M mi (all vehicles, all roads; VMT from NHTSA 813791); lo is that
        // rate raised for the 31.9% of injury-crash vehicles not reported to
        // police (Blincoe et al. 2023, Table 2-9), an upper bound for transport
        // crashes since unreported injury crashes are mostly minor or moderate.
        src: "hi is the CRSS 2024 national rate of crashed in-transport vehicles in police-reported crashes with hospital transport or serious/fatal injury; lo is that rate raised for the 31.9% of injury-crash vehicles not reported to police (Blincoe et al 2023, Table 2-9) which is an upper bound for transport crashes since unreported injury crashes are mostly minor or moderate",
        srcLinks: [
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
        ]},
    },
  },
  { key: "airbag",
    blank: "airbag-deploying",
    cardLabel: "Airbag deployment",
    incField: "incAirbag",

    defaultEnabled: false, primary: false,
    fiveDay: true, // airbag deployment = SGO Request No. 1.D.iv
    countFn: rec => rec.incidents.airbag,
    // Airbag deployment in any vehicle. AV-cities band = the Waymo Safety
    // Impact hub's per-area human benchmark (1.16 LA to 3.02 Atlanta IPMM
    // across eleven areas, thru Sep 2026; supersedes Kusano 56.7M; airbags are
    // mechanically triggered and rarely underreported, so no Blincoe
    // adjustment), blended 1.77: the CSV3 of the Dec-16-2026 release (thru Jun
    // 2026 over five areas, CSV3 v2 of the Oct-2-2026 release notes, 1.23 /
    // 2.77, blended 1.61; the Sep-24 file, before Waymo fixed CSV4's
    // duplicated Atlanta cells, had 1.27 / 2.83, blended 1.62). Re-pinned
    // 2026-10-27 after a check of state crash coding, with no discount for
    // either state: Texas reports code each occupant's own airbag with an
    // explicit "Not Deployed" code, and by crash type Travis's airbag-to-
    // injury ratio is 0.90-1.06x Maricopa's, which leaves room for a few
    // percent of Texas-specific excess at most (Travis is no edge of the
    // band anyway); for Atlanta, the high edge, Georgia's police reports do
    // not over-record airbag deployment relative to other states in FARS
    // 2022's fatal crashes, and nothing public supports a discount, though
    // the extract Waymo used cannot be audited.
    humanMPI: {
      // HumansUS airbag and SSI+ are estimated by log-interpolation between
      // the national injury and fatality anchors (positioned by the AV-cities
      // severity ladder) with a wide band. Re-derived 2026-12-17 on the
      // thru-Sep-2026 hub ladder (2026-10-27 on the corrected thru-Jun one,
      // 2026-09-25 on the Sep-24 one, and 2026-09-04, when the 06-18 values
      // used the pre-repin anchors and sat 13-23% low): t =
      // ln(c_metric/c_injury) / ln(c_fatality/c_injury) on AV-cities
      // geometric centers (injury 257k, airbag 534k, SSI+ 4.43M, fatality
      // 93.4M) -> t = 0.12 / 0.48, mapped onto the national injury..fatality
      // centers (922k..87.4M) -> airbag 1.62M, SSI+ 8.31M; each band keeps its
      // prior log-width (2.9x / 4.75x) around that center, edges to 2
      // significant figures (airbag 920k-2.7M -> 950k-2.8M; SSI+ 4.0M-19M ->
      // 3.8M-18M; on 2026-10-27 airbag 900k-2.6M -> 920k-2.7M, SSI+ unchanged).
      // human-benchmark-provenance.qual re-derives the centers. (Hospitalization+
      // was the third such band until 2026-10-03; it is now CRSS-measured.)
      // CRSS 2024 measures both directly too (police-reported, all vehicles,
      // all roads): airbag 0.740 per M mi (1.35M MPI), A+K 0.086 (11.6M), each
      // inside its band. The src says so since 2026-10-31; until then it read
      // "No national airbag-deployment per-mile rate" and "No clean national
      // SSI+ (KABCO A+K) per-mile rate" (2026-10-30 audit, copy-1 and LNK-1).
      // The bands stay the interpolations; re-deriving them from the CRSS
      // rates would be a method change, the human's call.
      // HumansRideshare is computed from HumansAV by the loop below.
      HumansAV: {lo: 331000, hi: 862000,
        src: 'Waymo Safety Impact hub (thru Sep 2026, eleven areas): human any-vehicle airbag 1.16 (LA) to 3.02 (Atlanta) IPMM, blended 1.77 (supersedes the Kusano 56.7M paper values 1.42-2.31; Austin, Tesla\'s main market, sits at 2.78)',
        srcAiText: true,
        srcLinks: [
          'https://waymo.com/safety/impact/',
          'https://arxiv.org/abs/2505.01515',
        ]},
      HumansUS: {lo: 950000, hi: 2800000,
        // DONE (open question 33): mixed authorship. Through "inside this band" it is your translation (a5fa708, 2026-11-02); from "log-interpolated" on it is agent English (51dc8a9, 2026-06-18). Renders plain.
        src: 'CRSS 2024 directly measures this rate (police-reported, all vehicles, all roads): 0.740 vehicles in airbag-deployment crashes per million miles (1.35M MPI) which lies inside this band; log-interpolated between the national injury and fatality anchors by AV-cities severity position, widened for the urban→national severity-mix shift',
        // The interpolation's inputs (audit 2026-10-04 #34): the AV-cities
        // centres (the hub's injury and this band's, IIHS's fatality), the
        // national injury centre (CRSS 2024, both Blincoe editions) and the
        // national fatality centre (FARS 2024, NHTSA 813791).
        srcLinks: [
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://waymo.com/safety/impact/',
          'https://www.iihs.org/research-areas/fatality-statistics/detail/urban-rural-comparison',
        ]},
    },
  },
  { key: "seriousInjury",
    blank: "serious-injury-causing",
    cardLabel: "Serious injury+",
    incField: "incSeriousInjury",

    defaultEnabled: false, primary: false,
    fiveDay: true, // SSI+ ⊂ hospitalization (every ssi severity is hosp:true) = SGO Request No. 1.D.ii
    countFn: rec => rec.incidents.seriousInjury,
    // SSI+ (KABCO A+K): "Serious" + "Fatality" (suspected serious injury or
    // worse). AV-cities band = the hub's per-area human SSI+ range (SF 0.412
    // to Phoenix 0.124 IPMM across eleven areas, thru Sep 2026), blended 0.225.
    humanMPI: {
      // HumansUS is estimated by log-interpolation between the national injury
      // and fatality anchors (see the airbag entry for the derivation).
      // HumansRideshare is computed from HumansAV by the loop below.
      HumansAV: {lo: 2430000, hi: 8060000,
        src: 'Waymo Safety Impact hub (thru Sep 2026, eleven areas): human SSI+ 0.124 (Phoenix) to 0.412 (SF) IPMM, blended 0.225 (supersedes the Kusano 56.7M paper values 0.12-0.46)',
        srcAiText: true,
        srcLinks: [
          'https://waymo.com/safety/impact/',
          'https://arxiv.org/abs/2505.01515',
        ]},
      HumansUS: {lo: 3800000, hi: 18000000,
        // DONE (open question 33): mixed authorship. Through "inside this band" it is your translation (a5fa708, 2026-11-02); from "log-interpolated" on it is agent English (51dc8a9, 2026-06-18). Renders plain.
        src: 'CRSS 2024 directly measures this rate (police-reported, all vehicles, all roads): 0.086 vehicles in crashes with a suspected serious or fatal injury (KABCO A+K) per million miles (11.6M MPI), which lies inside this band; log-interpolated between the national injury and fatality anchors by AV-cities severity position, widened for the urban\u2192national severity-mix shift',
        // The interpolation's inputs (audit 2026-10-04 #34): the AV-cities
        // centres (the hub's injury and this band's, IIHS's fatality), the
        // national injury centre (CRSS 2024, both Blincoe editions) and the
        // national fatality centre (FARS 2024, NHTSA 813791).
        srcLinks: [
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403',
          'https://waymo.com/safety/impact/',
          'https://www.iihs.org/research-areas/fatality-statistics/detail/urban-rural-comparison',
        ]},
    },
  },
  { key: "fatality",
    blank: "fatal",
    cardLabel: "Fatality",
    incField: "incFatality",

    defaultEnabled: false, primary: false,
    fiveDay: true, // fatality = SGO Request No. 1.D.i
    countFn: rec => rec.incidents.fatality,
    // countNote: what the count's fractions mean, wherever the count prints
    // (countNoteLine, countHtml); the one metric whose count is fractional
    // by definition rather than by fault judgment.
    countNote: FRACTIONAL_DEATH_NOTE,
    // FLEET basis matching the fractional-death AV count above (Koopman/
    // Piper): the 1/N-per-fatal-crash sum equals fatal crashes fleet-wide and
    // proxies deaths (deaths ≈ 1.08x fatal crashes nationally). HumansAV uses
    // the IIHS ALL-urban-roads (freeway-inclusive — matching the AV side's
    // all-roads scope) deaths rate: IIHS 2022-2024 1.17/1.07/1.01 per 100M
    // VMT, banded 0.95-1.20 (re-vintaged 2026-08-28 from the 2012-era
    // 0.77-1.15 sensitivity band); HumansUS spans the
    // deaths..fatal-crashes numerators (FARS 2024).
    humanMPI: {
      HumansAV: {lo: 83000000, hi: 105000000,
        src: "IIHS urban all-road fatality rate, 2022–2024: 1.17 / 1.07 / 1.01 deaths per 100M VMT; band 0.95–1.20 (the 2021 urban peak 1.20 as the high-rate edge, 0.95 as a continued-improvement floor below the 2024 value)",
        srcAiText: true,
        srcLinks: [
          'https://www.iihs.org/research-areas/fatality-statistics/detail/urban-rural-comparison',
        ]},
      HumansUS: {lo: 84000000, hi: 91000000,
        // Re-derived 2026-08-24 on the numerators consistent with the AV
        // side's fractional-death count (audit fix; was 59M/91M from the
        // 2026-08-22 FARS rework): the AV adds 1/vehiclesInvolved per fatal
        // crash, so its fleet-universe sum equals FATAL CRASHES, proxying
        // DEATHS under deaths≈fatal-crashes. FARS 2024: 39,254 deaths and
        // 36,297 fatal crashes over 3,294B VMT -> 1.19 deaths/100M (84M
        // miles/death, lo) and 1.10 fatal crashes/100M (91M, hi). The old lo
        // (1.70/100M per crashed VEHICLE -> 59M) counted each involvement
        // whole — the very convention the AV side's 1/N division rejects —
        // so it was dropped as numerator-inconsistent (it was also the
        // AV-favorable edge).
        src: "FARS 2024 national: 1.19 deaths per 100M VMT (39,254 deaths) to 1.10 fatal crashes per 100M VMT (36,297 crashes) — numerators matching the AV side's fractional-death count.",
        srcAiText: true,
        srcLinks: [
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
        ]},
      // The one rideshare-specific per-mile rate that is published (the
      // safety reports otherwise cover only fatalities and assaults):
      // RIDESHARE_FATALITY_RATES, above. Since 2026-11-21 the band is those
      // rates on the AV side's counting basis (rideshareFatalMpi: each
      // divided by FARS 2024's 1.543 vehicles per fatal crash): lo from
      // Lyft's 0.946, 1e8/0.946 x 1.543 = 163M, hi from Uber's 0.62,
      // 1e8/0.62 x 1.543 = 249M. Until then it took the rates as published,
      // 106M-161M miles per death, each death counted in full for the
      // platform's car while the AV side divided each fatal crash among its
      // vehicles (audit A12 of 2026-11-20; the human chose the adjustment
      // over a source note or dropping the band, 2026-11-21).
      HumansRideshare: {lo: rideshareFatalMpi(RIDESHARE_FATALITY_RATES.lyft), hi: rideshareFatalMpi(RIDESHARE_FATALITY_RATES.uber),
        // DONE (open question 33): agent English (9f40442, 2026-06-16), rewritten by an agent in 9c41e6d (2026-09-04), its 0.94 made 0.95 by an agent on 2026-10-03; you never translated or edited it. Renders plain (rule 7 wanted Latin with a recap).
        // 2026-11-21 (audit A12): rewritten by an agent for the band's new counting basis; renders as AI text now (srcAiText).
        src: 'Uber and Lyft US Safety Reports: 0.62 (Uber, 2019-2020) to 0.95 (Lyft, the 2021-2022 mile-weighted average of its 0.86 and 1.02 yearly rates) fatalities per 100M VMT. Those rates charge every death in a crash that involved a platform car to the platform in full, where the AV side splits each fatal crash among the vehicles in it, so the band divides them by 1.54, the national number of vehicles per fatal crash (FARS 2024: 56,011 vehicles in 36,297 fatal crashes).',
        srcAiText: true,
        srcLinks: [
          'https://www.uber.com/us/en/about/reports/us-safety-report/',
          'https://www.lyft.com/blog/posts/2024-safety-transparency-report',
          'https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791',
          'https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/FARS/2024/National/',
        ]},
    },
  },
];

// Every metric's user-facing label is "Miles per ___ incident", with m.blank
// filling the slot; that same slot text is the metric dropdown's option label.
for (const m of METRIC_DEFS) m.label = `Miles per ${m.blank} incident`;

// Humans (Uber/Lyft): a rideshare driver is NOT the generic AV-cities human
// driver. On fatalities — the one published rideshare per-mile rate
// (RIDESHARE_FATALITY_RATES, above) — they run ~1.4x safer by geometric
// center: as published, 105.7M to 161.3M miles per death, center 130.6M,
// against the AV-cities band's 93.4M after the 2026-08-28 IIHS re-vintage,
// and entirely above that band, because they're sober, working, rated, and
// in inspected vehicles. (The fatality band itself has stood on the AV
// side's counting basis since 2026-11-21, those rates over 1.543 vehicles
// per fatal crash: 163M to 249M, center 201M, about 2.2x the AV-cities
// band's, which counts deaths.) No rideshare rate exists for non-fatal
// crashes, so for the general crash metrics we lean the AV-cities band safer
// with a wide range: as bad as ~1.2x worse (heavy low-speed urban exposure and
// in-app distraction can raise minor-crash frequency) up to ~1.5x safer (the
// driver self-selection seen in the fatality data, whose published rates
// span up to ~1.9x the urban band's low edge; 1.5x is the 2026-06-16 judgment
// for NON-fatal crashes, where impairment matters less). Every non-fatality metric
// now carries a HumansUS band (sourced or estimated), so this loop covers the
// severity-tail metrics too; the self-selection advantage is, if anything,
// larger for severe crashes, where impairment dominates the human baseline.
const RIDESHARE_WORST = 1.2; // band floor: up to 1.2x MORE crashes than AV cities
const RIDESHARE_BEST = 1.5;  // band ceiling: up to 1.5x FEWER
for (const m of METRIC_DEFS) {
  const h = m.humanMPI;
  if (h && h.HumansAV && h.HumansUS && !h.HumansRideshare) {
    h.HumansRideshare = {
      lo: sigFigs(h.HumansAV.lo / RIDESHARE_WORST, 2),
      hi: sigFigs(h.HumansAV.hi * RIDESHARE_BEST, 2),
      // derived from the AV-cities band, not independently sourced; the flag
      // makes these modeled-proxy bands render dashed (see derivedBandDash),
      // unlike the sourced fatality band above.
      derived: true,
      // Papers these rows link cite some safety numbers (arXiv 2312.12675:
      // Flannagan et al. 2023, 64.9 crashes per M mi, SF, any contact; Chen &
      // Shladover 2024, 15.5 injury crashes per M mi; arXiv 2505.01515: 36.2
      // and 50.5). Each is less safe than the matching derived band's
      // least-safe edge (all incidents: 86K MPI); the 1.2x/1.5x lean stays
      // as settled.
      // DONE (open question 33): agent English of 2026-06-16 that you edited: "Computed from" is your wording (2026-08-19), and you cut a clause in a3c39bb (2026-10-05). Renders plain, on nine rows.
      src: 'Computed from the AV-cities human rate (~1.2× worse to ~1.5× safer): sober/professional drivers vs heavy urban exposure & in-app distraction',
      srcLinks: h.HumansAV.srcLinks,
    };
  }
}
// Anti-Postel: every band cites at least one source, and every source it
// cites has its one label (sourceLink also asserts at render time; this
// catches a mistyped URL at load). srcAiText is absent or true: a false or a
// string would read as a flag and mean nothing. srcNote is absent or a
// non-empty string: an empty one, a null or a number would render as a stray
// space or value after the links.
for (const m of METRIC_DEFS) {
  for (const [cohort, h] of Object.entries(m.humanMPI || {})) {
    assert(Array.isArray(h.srcLinks) && h.srcLinks.length > 0, "human benchmark band without srcLinks",
      {metric: m.key, cohort});
    assert(h.srcAiText === undefined || h.srcAiText === true, "srcAiText must be absent or true",
      {metric: m.key, cohort, srcAiText: h.srcAiText});
    assert(h.srcNote === undefined || (typeof h.srcNote === "string" && h.srcNote !== ""),
      "srcNote must be absent or a non-empty string", {metric: m.key, cohort, srcNote: h.srcNote});
    for (const url of h.srcLinks) {
      assert(BENCHMARK_SOURCES[url] !== undefined, "srcLinks URL missing from BENCHMARK_SOURCES",
        {metric: m.key, cohort, url});
    }
  }
}

// Derived accessors — consumed by rendering code throughout
const METRIC_KEYS = METRIC_DEFS.map(m => m.key);
const METRIC_BY_KEY = Object.fromEntries(
  METRIC_DEFS.map(m => [m.key, m]));
// Of the human cars in the crashes each metric's Humans (AV cities) range
// counts, the share in which only that car's own people were hurt, at the
// range's low and high edges. Had such a car been empty, its crash would have
// hurt nobody and would not count. A robotaxi is often empty, so under the
// multiples of the metrics that count people hurt the cards print what each
// would be if human cars were empty as often (bandIfEmpty; since 2026-12-25,
// AGENTS.md open question 51). 0 where a crash counts whoever it hurt. From
// CRSS 2024 by class of crash (almost never with someone on foot, on a bike or
// on a motorcycle in it, nearly always with one vehicle and nobody else, 35%
// to 41% of the rest), weighted by the crashes of the area whose rate sets the
// edge (the San Francisco Bay Area's hold more people on foot and on bikes than
// Phoenix's), and for deaths from FARS 2024:
// human-benchmark-provenance.qual.mjs holds the inputs and re-derives each.
const INSIDE_ONLY = {
  all: {lo: 0, hi: 0},
  nonstationary: {lo: 0, hi: 0},
  roadwayNonstationary: {lo: 0, hi: 0},
  atfault: {lo: 0, hi: 0},
  injury: {lo: 0.29, hi: 0.35},
  atfaultInjury: {lo: 0.30, hi: 0.39},
  hospitalization: {lo: 0.29, hi: 0.38},
  airbag: {lo: 0, hi: 0},
  seriousInjury: {lo: 0.24, hi: 0.34},
  fatality: {lo: 0.41, hi: 0.45},
};
assert(JSON.stringify(Object.keys(INSIDE_ONLY)) === JSON.stringify(METRIC_KEYS),
  "INSIDE_ONLY must hold every metric, in METRIC_DEFS order", {inside: Object.keys(INSIDE_ONLY), metrics: METRIC_KEYS});
const STRESS_VERDICT_META = {
  safer: {label: "robustly safer", className: "safer"},
  worse: {label: "robustly worse", className: "worse"},
  ambiguous: {label: "ambiguous", className: "ambiguous"},
};
const PRIOR_ONLY_TIP = "Zero incidents of this type observed in the window so this verdict is based on priors, i.e., be skeptical! This mirrors the chart's hollow dot convention for k=0.";
// The prior-only marking of an estimate resting on zero incidents (k = 0):
// the class "prior-only" (faded, italic) and PRIOR_ONLY_TIP, whose target is a
// Tab stop named by what it shows (`shown`) and the tip (htmlTipAttrs). The
// stress badges and the summary cards' multipliers share it; until 2026-10-03
// only the badges had it, so Tesla's k = 0 fatality multiplier was a solid red
// "0.1x" beside a faded "ambiguous" badge (audit #16).
function priorOnlyMarks(k, shown) {
  return k === 0
    ? {cls: " prior-only", attrs: htmlTipAttrs(`${shown} ${PRIOR_ONLY_TIP}`, PRIOR_ONLY_TIP)}
    : {cls: "", attrs: ""};
}
// Verdict badge; k = 0 gets the prior-only marking.
function stressBadge(meta, k) {
  const marks = priorOnlyMarks(k, meta.label);
  return `<span class="stress-badge ${meta.className}${marks.cls}"${marks.attrs}>${meta.label}</span>`;
}
let selectedMetricKey = METRIC_DEFS.find(m => m.defaultEnabled).key;
let vmtCumulative = false; // per-helmer VMT charts: false = monthly, true = cumulative
let selectedGrowthMetric = "fleet"; // growth extrapolator metric: fleet | miles | rides
const DEFAULT_START_MONTH = "2025-06"; // default slider start (NHTSA analysis window)
let monthRangeStart = -1; // -1 = use DEFAULT_START_MONTH
let monthRangeEnd = Infinity;
let fullMonthSeries = null;
let activeSeries = null;

function metricLineStyle(helmer) {
  return `stroke:${HELMER_COLORS[helmer]};stroke-width:2`;
}

// Modeled-proxy bands (humanMPI entries with derived: true — today the
// HumansRideshare nonfatal bands, generated from HumansAV rather than
// measured) draw dashed, reusing the k=0 prior-only dash idiom, so they
// don't read as sourced data. Sourced bands and ADS curves get no dash.
function derivedBandDash(metric, helmer) {
  const h = metric.humanMPI && metric.humanMPI[helmer];
  return h && h.derived === true ? ";stroke-dasharray:6 4" : "";
}

function metricMarkerColor(helmer) {
  return HELMER_COLORS[helmer];
}


function metricErrStyle(helmer) {
  return `stroke:${HELMER_COLORS[helmer]}`;
}
const CI_MASS_DEFAULT_PCT = 95;
const CI_FAN_LEVELS = [0.50, 0.80, 0.95]; // nested CI bands from tight to wide
const ADS_HELMERS = ["Tesla", "Waymo", "Zoox"];
// Human benchmark cohorts: HumansAV = drivers on surface streets in AV
// operating cities (Kusano et al. + Waymo safety hub); HumansUS = the
// nationwide average (CRSS/FARS, all road types). Same "driver", two
// reference populations.
// HumansRideshare = a rider's typical alternative to an AV (human-driven
// Uber/Lyft). Same urban surface streets as the AVs; see the humanMPI proxy
// derivation below the metric defs.
const HUMAN_HELMERS = ["HumansAV", "HumansUS", "HumansRideshare"];
// The ADS lines the page plots: each company (ADS_HELMERS, the reporting
// entities an incident belongs to) and, beside Tesla, Tesla's driving with no
// safety monitor in the vehicle (2026-10-23): the in-scope Tesla reports on
// Tesla's own no-monitor list (slurp.py TESLA_NO_MONITOR_REPORTS), and since
// 2026-11-20 those newer than the list whose narratives name no monitor
// (slurp.py TESLA_NO_MONITOR_ADDITIONS, until a list holds them), over Tesla's
// own no-monitor miles (data/vmt.csv "teslanomonitor" rows). An incident's
// `series` names every line it counts toward.
const ADS_SERIES = ["Tesla", "TeslaNoMonitor", "Waymo", "Zoox"];
const ALL_HELMERS = [...HUMAN_HELMERS, ...ADS_SERIES];
const HELMER_LABELS = {
  HumansAV: "Humans (AV cities)",
  HumansUS: "Humans (US average)",
  HumansRideshare: "Humans (Uber/Lyft)",
  Tesla: "Tesla",
  TeslaNoMonitor: "Tesla (no safety monitor)",
  Waymo: "Waymo",
  Zoox: "Zoox",
};
function helmerLabel(helmer) {
  const label = HELMER_LABELS[helmer];
  assert(label !== undefined, "Unknown helmer", {helmer});
  return label;
}
const HELMER_COLORS = {
  HumansAV: "#c9a800",
  // The human cohorts step down in lightness (gold, orange, dark olive), the
  // one dimension every colour-vision deficiency keeps. HumansUS was #8a7400
  // until 2026-10-03, which a deuteranope sees as the same olive as Tesla
  // (CIEDE2000 2.9); #4b3b00 stays >= 12 from every series under normal
  // vision, deuteranopia, protanopia and tritanopia (helmer-colors-cvd.qual).
  HumansUS: "#4b3b00",
  HumansRideshare: "#cc7a00",
  Tesla: "#d13b2d",
  // Tesla's no-monitor line: a dark raspberry in Tesla's red family, >= 15.9
  // CIEDE2000 from every other series under normal vision and the three
  // deficiencies, 10:1 on the page (helmer-colors-cvd.qual).
  TeslaNoMonitor: "#7a1050",
  Waymo: "#2060c0",
  Zoox: "#2a8f57",
};

const MONTH_TOKENS = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

// Count incidents per helmer from loaded data
function countByHelmer(rows = incidents) {
  const counts = {};
  for (const inc of rows) {
    counts[inc.helmer] = (counts[inc.helmer] || 0) + 1;
  }
  return counts;
}

function incidentsInVmtWindow(rows = incidents) {
  assert(vmtRows.length > 0, "incident browser requires vmtRows");
  const monthSet = new Set(vmtRows.map(row => row.month));
  for (const inc of rows) {
    assert(monthSet.has(monthKeyFromIncidentLabel(inc.date)),
      "incident date outside VMT window",
      {reportId: inc.reportId, helmer: inc.helmer, date: inc.date});
  }
  return rows;
}

function activeIncidents() {
  const all = incidentsInVmtWindow();
  const months = new Set(activeSeries.months);
  return all.filter(inc => months.has(monthKeyFromIncidentLabel(inc.date)));
}

function activeVmt() {
  const months = new Set(activeSeries.months);
  return vmtRows.filter(r => months.has(r.month));
}

function scaleLinear(v, d0, d1, r0, r1) {
  const span = (d1 - d0) || 1;
  return r0 + (v - d0) * (r1 - r0) / span;
}

// The x of month i among a chart's n month columns: centred between left and
// right, a pitch apart that spans the two when there are at least two. A
// one-month window's lone column sits at the middle; until 2026-10-04 the
// zero span put it at the left inset, ~90% of the plot empty to its right
// (audit #70).
function monthColumnX(n, left, right) {
  const pitch = (right - left) / Math.max(1, n - 1);
  const first = (left + right - pitch * (n - 1)) / 2;
  return i => first + pitch * i;
}

// The locale of every number the page prints: its English copy and its "."
// decimals (toFixed) are en-US, so the grouping must be too. A locale-less
// toLocaleString() follows the browser: in a de-DE browser "1.164 incidents"
// (1,164) sat beside "93.2 incidents", and "37.125x" (37,125x) beside "11x",
// until 2026-10-03 (audit #37).
const NUMBER_LOCALE = "en-US";

function fmtMiles(n) {
  assert(Number.isFinite(n) && n >= 0, "fmtMiles: invalid input", {n});
  const suffixes = ["", "K", "M", "B", "T"];
  let tier = 0;
  let val = n;
  // 999.95 is where toFixed(1) would roll over to "1000.0"; bump tier instead
  while (val >= 999.95 && tier < suffixes.length - 1) {
    val /= 1000;
    tier++;
  }
  // A whole number of its unit drops the ".0" ("200K", "1M": tick labels and
  // authored band edges read "200.0K", "1.0M", "103.0K" until 2026-10-03;
  // audit #58). A value that only rounds to one keeps it, as a digit of
  // precision: 1,954,000 is "2.0M", not "2M".
  const digits = Number.isInteger(val) ? 0 : 1;
  return tier === 0 ? Math.round(n).toLocaleString(NUMBER_LOCALE) : val.toFixed(digits) + suffixes[tier];
}

// A count's share of its total, as a whole percent. A nonzero share that
// rounds to 0 reads "<1%", so a percent never contradicts its count (the
// Severity breakdown printed Waymo's 2 fatalities in 1,164 as "2 (0%)" until
// 2026-10-03; audit #58).
function fmtShare(count, total) {
  assert(Number.isFinite(count) && count >= 0 && total > 0 && count <= total, "fmtShare: invalid input", {count, total});
  const pct = Math.round(100 * count / total);
  return count > 0 && pct === 0 ? "<1%" : `${pct}%`;
}

function csvUnquote(field) {
  const quoted = field.startsWith("\"") && field.endsWith("\"");
  return quoted ? field.slice(1, -1).replace(/""/g, "\"") : field;
}

// A rationale's link to a section of data/README.md, "[<text>](data/#<anchor>)"
// (since 2026-11-05; the human's choice of links over prose pointers,
// 2026-11-04): GitHub Pages renders data/README.md at data/ on the site, each
// heading with an id, and the VMT sources table shows the link as an a
// element to it (rationaleHtml). Its text holds a character other than a
// blank and no square bracket. Its anchor is lowercase letters, digits and
// hyphens, the form of every id data/README.md's headings have today; an id
// GitHub Pages gives can also hold an underscore (from a heading's word such
// as vmt_min, or its code span) or a letter outside a-z (an accented word),
// and a link to such a heading stops the page here (vmt-rationale-text.qual
// checks each anchor against data/README.md's headings, and that the page
// reads it). Since 2026-11-17 a link's target may also be a web page,
// "[<text>](https://<address>)", its address holding no blank, parenthesis,
// square or angle bracket, or quote (the human's "yes to linkifying the
// robotaxitracker thing": Robotaxi Tracker asks for a clickable link beside
// its visible address, so those links' text is the address); until then a
// link to anything but a section stopped the page.
const RATIONALE_LINK = /\[(?=[^\[\]]*[^\[\]\s])([^\[\]]+)\]\((data\/#[a-z0-9-]+|https:\/\/[^\s()\[\]<>"']+)\)/g;

// A VMT row's rationale, its CSV field unquoted, read where parseVmtCsv and
// parseGhostVmtCsv read the rows, so a link of the wrong form stops the page
// (with the error banner) and names the row's line: with each of its links
// (RATIONALE_LINK) read as a blank, no "](" may remain (each must open a
// link's target) and no target "data/#" (a link left open, or the target
// with its text or brackets lost, before or right after a link) but one
// inside a longer path or address, after a word character, ".", "/", ":" or
// "-" (so prose can give the site's address,
// "teslapologetics.dreev.es/data/#ghost-months"). Square brackets outside the
// links are prose: a band's "[2,075,000, 3,289,000]", a half-open interval's
// "(0, 1]". A link that lost all of "](data/#<anchor>)" reads as such prose,
// its "[" kept, and so does a text in square brackets followed by the site's
// address.
function vmtRationale(field, lineNo) {
  const rationale = csvUnquote(field);
  checkRationaleLinks(rationale, {lineNo});
  return rationale;
}
// The two checks above, of any text drawn with rationaleHtml: a VMT row's
// rationale (vmtRationale, details {lineNo}) and, since 2026-11-20, an entry
// of the assumptions list (renderAssumptions, details {assumption}). Until
// then they were vmtRationale's own lines, unchanged here.
function checkRationaleLinks(rationale, details) {
  const rest = rationale.replace(RATIONALE_LINK, " ");
  assert(!rest.includes("]("),
    "a rationale's \"](\" must open the target of a link, [<text>](data/#<anchor>) or [<text>](https://<address>), its text holding a character other than a blank and no square bracket, its anchor lowercase letters, digits and hyphens, its address without a blank, parenthesis, square or angle bracket, or quote",
    {...details, rationale});
  assert(!/(?:^|[^\w.\/:-])data\/#/.test(rest),
    "a rationale's link is left open: outside its links [<text>](data/#<anchor>), no target data/# may stand but inside a longer path or address",
    {...details, rationale});
}

// A rationale as the VMT sources table shows it: its text escaped (escHtml),
// each link an a element to its section of data/README.md on the site or to
// its web page, its href the only attribute, as the sanity section's other
// links have only theirs (sourceLink). The links are replaced in the escaped
// text, which escaping leaves links: the entities it writes hold no bracket
// or parenthesis, an anchor holds no character it changes, and of the
// characters a web address may hold it changes only "&", to "&amp;", which
// is how an href writes one (an address holds no "<", ">" or quote).
function rationaleHtml(rationale) {
  return escHtml(rationale).replace(RATIONALE_LINK, "<a href=\"$2\">$1</a>");
}

function parseVmtCsv(text) {
  const lines = text.split(/\r?\n/).map(line => line.trimEnd());
  assert(lines.length > 1, "VMT sheet CSV must include header and rows");
  assert(lines[0] === "helmer,month,vmt,helmer_cumulative_vmt,kyoom_min,kyoom_max,vmt_min,vmt_max,coverage,coverage_min,coverage_max,incident_coverage,incident_coverage_min,incident_coverage_max,incidents_through,rationale",
    "VMT sheet CSV header mismatch", {header: lines[0]});
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === "") continue;
    const N = "\\d+(?:\\.\\d+)?"; // number pattern
    const re = new RegExp(
      `^([^,]+),(\\d{4}-\\d{2}),(${N}),(${N}),(${N}),(${N}),(${N}),(${N}),(${N}),(${N}),(${N}),(${N}),(${N}),(${N}),(\\d{4}-\\d{2}-\\d{2}),(.*)$`
    );
    const hit = re.exec(line);
    assert(hit !== null, "Malformed VMT sheet CSV row", {lineNo: i + 1, line});
    const miles = vmtRowMiles(hit, i + 1);
    // Receipt coverage: the share of the month's miles whose crashes the
    // row's source holds. 1, three times over, on a complete row, a month
    // NHTSA's file holds whole. On a list row, a month a company's own dated
    // list of its crash reports covers (slurp.py month_sources,
    // preprint_coverage; since 2026-11-18), the list's miles through its
    // date over the row's miles, best, low and high alike. Scales the raw
    // VMT that five-day-track metrics (m.fiveDay) use. The row's
    // incidents_through column, parsed as `through`, is the date its
    // incidents run through: NHTSA's receipt cutoff, or that list's date.
    // (Until 2026-11-21 NHTSA's data-through month had a row here too, its
    // triple an estimate of the share of its five-day-track incidents the
    // release held; that month is pending now, its row in the second
    // segment, parseGhostVmtCsv.)
    const coverage    = Number(hit[9]);
    const coverageMin = Number(hit[10]);
    const coverageMax = Number(hit[11]);
    // Incident reporting completeness (Poisson thinning factor): 1 on a
    // complete row; on a list row, the share of the month's Monthly-track
    // crashes the list is taken to hold: the company's on-time share of
    // Monthly reports, its Wilson 95% lower bound, and 1 (slurp.py
    // preprint_coverage). Multiplied into
    // effective VMT on top of receipt coverage so the Gamma posterior
    // reflects the thinned observation — for Monthly-track metrics only;
    // five-day-track metrics skip it. (Until 2026-11-21 it was also an
    // estimate for NHTSA's data-through month and a helmer's Monthly-lag
    // months, which are pending now.)
    const incCov     = Number(hit[12]); // best estimate
    const incCovMin  = Number(hit[13]); // most pessimistic (smallest p)
    const incCovMax  = Number(hit[14]); // most optimistic (largest p)
    assert(coverage > 0 && coverage <= 1, "coverage must be in (0, 1]",
      {lineNo: i + 1, coverage});
    assert(coverageMin > 0 && coverageMin <= coverage && coverage <= coverageMax && coverageMax <= 1,
      "expected 0 < coverage_min <= coverage <= coverage_max <= 1",
      {lineNo: i + 1, coverageMin, coverage, coverageMax});
    assert(incCov > 0 && incCov <= 1, "incident_coverage must be in (0, 1]",
      {lineNo: i + 1, incCov});
    assert(incCovMin > 0 && incCovMin <= incCov,
      "incident_coverage_min must be in (0, incident_coverage]",
      {lineNo: i + 1, incCovMin, incCov});
    assert(incCovMax >= incCov && incCovMax <= 1,
      "incident_coverage_max must be in [incident_coverage, 1]",
      {lineNo: i + 1, incCovMax, incCov});
    rows.push({
      ...miles,
      coverage,
      coverageMin,
      coverageMax,
      incCov,
      incCovMin,
      incCovMax,
      through: hit[15],
      rationale: vmtRationale(hit[16], i + 1),
    });
  }
  assert(rows.length > 0, "VMT sheet CSV has no data rows");
  return rows;
}

// A VMT row's helmer, month and miles columns (vmt through vmt_max: regex
// groups 1-8 of <hit>), which data/vmt.js's analysis rows (parseVmtCsv) and
// ghost-month rows (parseGhostVmtCsv) share.
function vmtRowMiles(hit, lineNo) {
  const helmerRaw = hit[1].trim();
  const helmer = ADS_SERIES.find(c => c.toLowerCase() === helmerRaw.toLowerCase());
  assert(helmer !== undefined, "VMT sheet CSV has unknown helmer", {helmerRaw});
  const vmtBest = Number(hit[3]);
  const vmtCume = Number(hit[4]);
  const kyoomMin = Number(hit[5]); // min of cumulative VMT (the kyoom band)
  const kyoomMax = Number(hit[6]); // max of cumulative VMT
  const vmtMin = Number(hit[7]);
  const vmtMax = Number(hit[8]);
  assert(Number.isFinite(vmtBest) && vmtBest >= 0, "vmt must be non-negative number",
    {lineNo, vmtBest});
  assert(Number.isFinite(vmtCume) && vmtCume >= 0,
    "helmer_cumulative_vmt must be non-negative number", {lineNo, vmtCume});
  assert(Number.isFinite(kyoomMin) && kyoomMin >= 0, "kyoom_min must be non-negative number",
    {lineNo, kyoomMin});
  assert(Number.isFinite(kyoomMax) && kyoomMax >= 0, "kyoom_max must be non-negative number",
    {lineNo, kyoomMax});
  assert(kyoomMin <= vmtCume && vmtCume <= kyoomMax,
    "expected kyoom_min <= helmer_cumulative_vmt <= kyoom_max",
    {lineNo, kyoomMin, vmtCume, kyoomMax});
  assert(Number.isFinite(vmtMin) && vmtMin >= 0, "vmt_min must be non-negative number",
    {lineNo, vmtMin});
  assert(Number.isFinite(vmtMax) && vmtMax >= 0, "vmt_max must be non-negative number",
    {lineNo, vmtMax});
  assert(vmtMin <= vmtBest && vmtBest <= vmtMax,
    "expected vmt_min <= vmt <= vmt_max", {lineNo, vmtMin, vmtBest, vmtMax});
  return {helmer, month: hit[2], kyoomMin, kyoomMax, vmtMin, vmtBest, vmtMax, vmtCume};
}

// The rows no rate uses (GHOST_VMT_CSV_TEXT): data/vmt.csv's rows as they
// stand, miles columns only, of the ghost months (after NHTSA's data-through
// month) and of the pending line-months (at or before it: reports still
// arriving, no dated list covering the month). Each carries the note its
// marks end with wherever it is drawn (`note`): the one place the two kinds
// are told apart, by the month.
function parseGhostVmtCsv(text) {
  const lines = text.split(/\r?\n/).map(line => line.trimEnd());
  assert(lines[0] === "helmer,month,vmt,helmer_cumulative_vmt,kyoom_min,kyoom_max,vmt_min,vmt_max,rationale",
    "ghost VMT CSV header mismatch", {header: lines[0]});
  const N = "\\d+(?:\\.\\d+)?"; // number pattern
  const re = new RegExp(`^([^,]+),(\\d{4}-\\d{2}),(${N}),(${N}),(${N}),(${N}),(${N}),(${N}),(.*)$`);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === "") continue;
    const hit = re.exec(line);
    assert(hit !== null, "Malformed ghost VMT CSV row", {lineNo: i + 1, line});
    const miles = vmtRowMiles(hit, i + 1);
    rows.push({...miles, note: miles.month <= NHTSA_DATA_THROUGH_DATE.slice(0, 7) ? VMT_PENDING_NOTE : VMT_GHOST_NOTE,
      rationale: vmtRationale(hit[9], i + 1)});
  }
  return rows;
}

// The month after an ISO month.
function monthAfter(month) {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
  return `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, "0")}`;
}

// A VMT row whose month NHTSA's file completes: every coverage value 1, its
// incidents through NHTSA's receipt cutoff. The other analysis rows are list
// rows: a company's own dated list covers the month (slurp.py month_sources).
function isCompleteRow(row) {
  return [row.coverage, row.coverageMin, row.coverageMax, row.incCov, row.incCovMin, row.incCovMax].every(v => v === 1);
}

// What slurp.py guarantees of vmtRows and ghostVmtRows (month_sources,
// build_vmt_csv, ghost_vmt_csv), which the charts and the window's VMT band
// rely on (until 2026-11-21: at least one ghost month, every one after the
// newest month of vmtRows, and each with a row for every line):
//  - an analysis row is complete (its incidents through NHTSA's receipt
//    cutoff) or a list row, whose incidents run through a date in its own
//    month, the list's; the list rows share one month (one list), and a
//    line's list row is its newest analysis row, so a window holds at most
//    one partially received month per line, its last;
//  - no analysis row is after NHTSA's data-through month, and each line has
//    some;
//  - each line's rows of the second segment (its pending months, then its
//    ghost months) follow its newest analysis month, month by month, through
//    the newest ghost month, which is after the data-through month and the
//    same for every line.
function checkGhostVmtRows() {
  const dataThrough = NHTSA_DATA_THROUGH_DATE.slice(0, 7);
  for (const row of vmtRows) {
    assert(isCompleteRow(row) ? row.through === NHTSA_DATA_THROUGH_DATE : row.through.slice(0, 7) === row.month,
      "an analysis row must be complete, its incidents through NHTSA's receipt cutoff, or a list row, its incidents through a date in its own month",
      {helmer: row.helmer, month: row.month, through: row.through, NHTSA_DATA_THROUGH_DATE});
  }
  const listMonths = [...new Set(vmtRows.filter(row => !isCompleteRow(row)).map(row => row.month))];
  assert(listMonths.length <= 1, "the list rows must share one month", {listMonths});
  const newestGhost = ghostVmtRows.map(row => row.month).sort().pop();
  assert(newestGhost > dataThrough, "the second segment must reach a month after NHTSA's data-through month", {dataThrough, newestGhost});
  for (const line of ADS_SERIES) {
    const analysis = vmtRows.filter(row => row.helmer === line).sort((a, b) => (a.month < b.month ? -1 : 1));
    const ghost = ghostVmtRows.filter(row => row.helmer === line).map(row => row.month).sort();
    assert(analysis.length > 0 && analysis[analysis.length - 1].month <= dataThrough,
      "a line must have analysis rows, none after NHTSA's data-through month", {line, dataThrough});
    assert(analysis.slice(0, -1).every(isCompleteRow), "a line's list row must be its newest analysis row", {line});
    const months = [analysis[analysis.length - 1].month, ...ghost];
    assert(months.every((month, i) => i === 0 || month === monthAfter(months[i - 1])) && months[months.length - 1] === newestGhost,
      "a line's pending and ghost months must follow its newest analysis month, month by month, through the newest ghost month",
      {line, months, newestGhost});
  }
}

// What slurp.py guarantees of the pending incidents (record_counted): each
// is of a month at or before NHTSA's data-through month, and on every line it
// names its month is a pending one (a row of the second segment) or a
// list-covered one (the list lacks the crash), never one NHTSA's file
// completes.
function checkPendingIncidents() {
  for (const inc of pendingIncidents) {
    const month = monthKeyFromIncidentLabel(inc.date);
    const rows = inc.series.map(line => [...vmtRows, ...ghostVmtRows].find(row => row.helmer === line && row.month === month));
    assert(month <= NHTSA_DATA_THROUGH_DATE.slice(0, 7) && rows.every(row => row !== undefined && !(vmtRows.includes(row) && isCompleteRow(row))),
      "a pending incident must be of a pending or a list-covered month of every line it names",
      {reportId: inc.reportId, month, series: inc.series});
  }
}


function monthKeyFromIncidentLabel(label) {
  const hit = /^([A-Z]{3})-(\d{4})$/.exec(label);
  assert(hit !== null, "Invalid incident month label", {label});
  const month = MONTH_TOKENS[hit[1]];
  assert(month !== undefined, "Unknown incident month token", {label});
  return `${hit[2]}-${String(month).padStart(2, "0")}`;
}

function speedBinForIncident(speed) {
  if (speed === null) return "unknown";
  if (speed === 0) return "0";
  if (speed <= 10) return "1-10";
  if (speed <= 30) return "11-30";
  return "31+";
}

function emptySpeedBins() {
  return {"31+": 0, "11-30": 0, "1-10": 0, unknown: 0, "0": 0};
}

// Severity classification for the SGO "Highest Injury Severity Alleged" field
// — the SINGLE SOURCE OF TRUTH. Every severity string in INCIDENT_DATA must
// have a row here (asserted per-incident at load); the per-metric sets below
// are DERIVED from these flags, so a value can never be silently dropped from
// one classification while counted in another. That silent-drop bug hid 58
// injury crashes — bare "Minor" (the older NHTSA encoding) and "Serious" —
// from the injury and serious-injury metrics until it was caught 2026-06.
//   rank:   ordinal severity for sorting (higher = more severe)
//   injury: any reported injury (KABCO B+); bare "Minor"/"Moderate" are the
//           older NHTSA encoding, the "W/ Hospitalization" variants the newer
//   hosp:   occupant transported to a hospital (the SGO "W/ Hospitalization"
//           flag; "Serious"/"Fatality" imply transport)
//   ssi:    suspected serious injury or worse (KABCO A+K) = "Serious"/"Fatality"
//   fatal:  a fatality
const SEVERITY_INFO = {
  "No Injuries Reported":                 {rank: 0},
  "No Injured Reported":                  {rank: 0},
  "Property Damage. No Injured Reported": {rank: 0},
  // unk: injuriness unreported — rank 0 for sorting, but NOT property-damage-
  // only; severity-bucketing displays must count it separately.
  "Unknown":                              {rank: 0, unk: true},
  "Minor":                                {rank: 1, injury: true},
  "Minor W/O Hospitalization":            {rank: 1, injury: true},
  "Minor W/ Hospitalization":             {rank: 2, injury: true, hosp: true},
  "Moderate":                             {rank: 3, injury: true},
  "Moderate W/O Hospitalization":         {rank: 3, injury: true},
  "Moderate W/ Hospitalization":          {rank: 4, injury: true, hosp: true},
  "Serious":                              {rank: 5, injury: true, hosp: true, ssi: true},
  // First seen in NHTSA's Aug-2026 data (Waymo 30270-15547). The SGO data
  // dictionary (2026-08-17, field 73) defines it as "serious injuries that
  // required hospitalization or emergency treatment" — the same KABCO A meaning
  // as bare "Serious" (which already implies transport), so identical flags and
  // rank. NB the dictionary also defines a "Serious Without Hospitalization"
  // sibling, unseen so far; if it arrives it is ssi but NOT hosp, which breaks
  // the ssi ⊆ hosp nesting the quals assume — a human decision, not a row.
  "Serious W/ Hospitalization":           {rank: 5, injury: true, hosp: true, ssi: true},
  "Fatality":                             {rank: 6, injury: true, hosp: true, ssi: true, fatal: true},
};
const severitiesWhere = flag =>
  new Set(Object.keys(SEVERITY_INFO).filter(s => SEVERITY_INFO[s][flag]));
// Derived per-metric sets (DRY — never hand-edit; change SEVERITY_INFO instead).
const INJURY_SEVERITIES = severitiesWhere("injury");
const HOSPITALIZATION_SEVERITIES = severitiesWhere("hosp");
const SERIOUS_INJURY_SEVERITIES = severitiesWhere("ssi");  // SSI+ = KABCO A+K
const UNKNOWN_SEVERITIES = severitiesWhere("unk");
const SEVERITY_RANK =
  Object.fromEntries(Object.entries(SEVERITY_INFO).map(([s, i]) => [s, i.rank]));

// A linear axis's ticks from min: the multiples of a 1-2-5 step (a rung of
// LOG_LADDER times a power of ten) up to the first one at or above max, so
// the labels are round and the axis tops out at a labelled value; callers
// scale the axis to the last tick. The step is the rung nearest, in log
// terms, to (max - min) / count: below the geometric mean of two
// neighbouring rungs (sqrt 2, sqrt 10, sqrt 50) the lower one, as d3's tick
// increment chooses. Until 2026-10-04 the ticks sat at count-ths of max,
// unround and mixed (Tesla's cumulative VMT read 0 / 946.5K / 1.9M / 2.8M /
// 3.8M; audit #71). A range with no width (a chart with no data, whose max
// stays at its floor) has one tick, the floor: a placeholder 0..1 scale
// rounded to "0, 0, 1, 1, 1" on empty charts until 2026-10-03 (audit #51).
function linearTicks(min, max, count) {
  assert(Number.isFinite(min) && max >= min && count >= 1, "linearTicks: invalid range", {min, max, count});
  if (max === min) return [min];
  const rough = (max - min) / count;
  const decade = Math.pow(10, Math.floor(Math.log10(rough)));
  const mantissa = rough / decade;
  const rung = mantissa < Math.SQRT2 ? 1 : mantissa < Math.sqrt(10) ? 2 : mantissa < Math.sqrt(50) ? 5 : 10;
  const step = rung * decade;
  // (The 1e-9 absorbs float error, so a max on a rung tops out there.)
  return Array.from({length: Math.ceil((max - min) / step - 1e-9) + 1}, (_, i) => min + i * step);
}

// Fault values sit on a 0.05 grid (data/faultfrac.csv: 0, 0.05, ..., 1), so
// a sum of them is a whole number of twentieths. Summed as doubles it drifts
// off the grid: Waymo's default-window at-fault mass came to
// 93.24999999999997 and printed 93.2, while 8.55 printed 8.6, until
// 2026-10-03 (audit #56). So fault mass is summed in twentieths, and a value
// off the grid is an error, not a rounding.
const FAULT_GRID = 20;
function faultSum(fracs) {
  return fracs.reduce((sum, f) => {
    const twentieths = Math.round(f * FAULT_GRID);
    assert(Math.abs(f * FAULT_GRID - twentieths) < 1e-9, "fault fraction off the 0.05 grid", {f});
    return sum + twentieths;
  }, 0) / FAULT_GRID;
}

function nonstationaryIncidentCount(speeds) {
  return speeds["unknown"] + speeds["1-10"] + speeds["11-30"] + speeds["31+"];
}

function roadwayNonstationaryIncidentCount(rec) {
  return rec.incidents.roadwayNonstationary;
}

// A count to one decimal, grouped whether whole or fractional ("1,164",
// "93.3", "1,234.5"); a whole count prints no decimals. Until 2026-10-03 the
// fractional branch was toFixed(1), ungrouped, so a fault mass of 1,234.5
// would have read "1234.5" beside "1,234" (audit #54's one format).
function fmtCount(n) {
  assert(Number.isFinite(n) && n >= 0, "fmtCount: invalid input", {n});
  return (Math.round(n * 10) / 10).toLocaleString(NUMBER_LOCALE, {maximumFractionDigits: 1});
}

// Pluralize a count: splur(1, "incident") -> "1 incident"; splur(2) -> "2 incidents".
// The plural agrees with the DISPLAYED count: 0.96 shows as "1", so "1 incident".
function splur(n, singular, plural = singular + "s") {
  const shown = fmtCount(n);
  return `${shown} ${shown === "1" ? singular : plural}`;
}

function monthHelmerToggleId(helmer) {
  return "month-helmer-toggle-" + helmer.toLowerCase();
}

function includedHelmers() {
  return ALL_HELMERS.filter(helmer => monthHelmerEnabled[helmer]);
}

function selectedMonthMetric() {
  const metric = METRIC_BY_KEY[selectedMetricKey];
  assert(metric !== undefined, "Missing selected metric", {selectedMetricKey});
  return metric;
}

function seriesMonthBounds(series) {
  assert(series.months.length > 0, "Missing series months");
  return {
    start: series.months[0],
    end: series.months[series.months.length - 1],
  };
}

function fmtWhole(n) {
  assert(Number.isFinite(n), "fmtWhole: invalid input", {n});
  return Math.round(n).toLocaleString(NUMBER_LOCALE);
}

// A VMT chart dot's tooltip: the month, its miles and their range (the
// month's authored band; the kyoom band in the cumulative view), and the
// incidents on the same basis as the miles (that month's, or all of them
// through it). The range is also its error-bar ends', so an end hidden under
// its dot (Tesla's 2025 bands are a fraction of a unit tall) loses nothing
// (audit #28); until 2026-10-03 the cumulative view paired all-time miles
// with the month's count alone (audit #59).
function vmtDotTooltip(month, miles, lo, hi, incidents) {
  return `${vmtRangeTip(month, miles, lo, hi)}\n${splur(incidents, "incident")}`;
}
// A ghost month's dot tooltip, and a pending month's: its miles and range as
// above, and where the incident count would be a note on what the month is
// (the row's `note`, parseGhostVmtCsv): for a ghost month, that NHTSA has
// published nothing for it; for a pending line-month (2026-11-21), whose
// reports NHTSA is still receiving, the note below, since the ghost note's
// "No NHTSA data for this month yet" is not true of it.
const VMT_GHOST_NOTE = "No NHTSA data for this month yet; and if the month isn't over we're extrapolating/projecting the full month";
// Say that NHTSA's reports for this month are still arriving,
// so no crash figure on this page uses the month yet (its miles show here,
// faded, and its crashes are listed in the incident browser, uncounted).
const VMT_PENDING_NOTE = "Crash stats don't use this month's crashes until NHTSA reporting for it is complete";
function vmtGhostTooltip(month, miles, lo, hi, note) {
  return `${vmtRangeTip(month, miles, lo, hi)}\n${note}`;
}
function vmtRangeTip(month, miles, lo, hi) {
  return `${month}\n${fmtWhole(miles)} miles\nRange: ${fmtWhole(lo)} – ${fmtWhole(hi)}`;
}
// An error-bar end's tooltip: the month, the end's miles, and which end it is
// (until 2026-10-03 the two ends read alike; audit #59).
// The two labels: the low end and the high end of the
// month's VMT range (of the cumulative range, in the cumulative view).
const VMT_RANGE_EDGE = {lo: "Low end", hi: "High end"};
function vmtEndTooltip(month, miles, edge) {
  return `${month}\n${fmtWhole(miles)} miles\n${edge}`;
}
// The line under a partially received month's incident count: a list row's
// (a month a company's own dated list covers through its date; until
// 2026-11-21 also NHTSA's data-through month and a helmer's Monthly-lag
// months, which are pending now and have no count), which holds only the
// crashes through the row's date: coverage x incCov of the month's eventual
// incidents, coverage x incCovMin at worst (data/vmt.js). The VMT chart's
// miles are the full month's,
// so August's 10 Waymo incidents beside 20.8M miles read as a tenth of the
// usual crash rate until 2026-10-03 (audit #60). The MPI chart's dots carry
// it too, for the metric shown (receivedShare): until 2026-11-02 they gave the
// incident coverage alone, incCov (~60% for 2026-09, whose release held ~8%
// of the month's incidents), and nothing on the five-day track, whose
// receipt coverage was ~14% (decision 23(a) of the 2026-11-01 open
// questions).
// Note must say that the count above holds only
// the reports NHTSA had received by the cutoff date shown, about X% of the
// month's eventual incidents (worst case about Y%), so it is far below the
// month's full count.
// The date is the row's own (data/vmt.js incidents_through): on a row whose
// coverage comes from a company's own list of its crash reports (slurp.py
// preprint_coverage), the only partially received rows since 2026-11-21, the
// date that list runs through. Until 2026-11-18 it was NHTSA's cutoff on
// every row.
function vmtPartialNote(through, share, worst) {
  return `Count above only includes incidents received by ${through}: ~${Math.round(share * 100)}% of the month's eventual incidents (worst case ~${Math.round(worst * 100)}%)`;
}
// The share of a month's eventual incidents that the row's source holds,
// best and worst, as the effective miles scale it (monthSeriesData): on the
// five-day track the receipt coverage, coverage and coverageMin; on the
// Monthly track the receipt coverage times the incident coverage, coverage x
// incCov and coverage x incCovMin (data/vmt.js). Both are 1 on every complete
// row.
function receivedShare(row, fiveDay) {
  return fiveDay ? {best: row.coverage, worst: row.coverageMin}
    : {best: row.coverage * row.incCov, worst: row.coverage * row.incCovMin};
}
// That note as the last line of an analysis month's dot tooltip, for a count
// on the five-day track or on the Monthly track (fiveDay): a list row's count
// is partial on both (every factor is 1 on a complete row). The VMT charts'
// count is all incidents, a Monthly-track count.
function partialCountLine(row, fiveDay) {
  const share = receivedShare(row, fiveDay);
  return share.worst < 0.999 ? `\n${vmtPartialNote(row.through, share.best, share.worst)}` : "";
}

function helmerMonthRows(series, helmer) {
  return series.points.map(point => point.helmers[helmer]);
}

// The VMT band of a window's exposure: one helper for every window the page
// shows, a single month included, so a month's chart posterior and a
// one-month window's card are one posterior (until 2026-10-03 the chart took
// the authored month band alone, and six months showed two posteriors; audit
// #15). Summing each month's 95% edges treats the monthly errors as
// perfectly correlated, which overstates the window's spread wherever the
// master pins the CUMULATIVE more tightly than the months (Waymo's hub
// anchors, Tesla's deck chart). The window total is
// cume(end) - cume(start-1), whose band is
// [kyoom_min(end) - kyoom_max(before), kyoom_max(end) - kyoom_min(before)]
// (before = the helmer's last master row before the window, or zero miles
// if its series begins inside the window). That difference and the summed
// month bands both bound the total, so the band is their intersection,
// taken over the fully received months (where every metric's triple equals
// the authored month band); a partially received month's own thinned band
// is then added, since its kyoom row is full-month: a list row, the month a
// company's own dated list covers through its date (the list's share of the
// month's miles, plus the Monthly-track factor for non-five-day metrics),
// which is its line's newest analysis month (checkGhostVmtRows), so a window
// holds at most one, its last. (Until 2026-11-21 NHTSA's data-through month
// and a helmer's Monthly-lag months counted too, at estimated shares, so a
// window could end in several partially received months; such months are
// pending now, with no row here.) The kyoom
// difference bounds a CONTIGUOUS span only, so it applies when the fully
// received rows cover every master month in their span (always, today; a
// needsFault gap would fall back to the plain sum). Until 2026-09-04 the
// plain sum was used: Waymo's default window ran 0.76x-1.28x of best where
// its anchors imply ~0.93x-1.12x (window-band.qual pins the recompute).
//
// The pre-series offset (2026-11-02, open question 20(c)): every lifetime
// statement includes the miles a line drove before its series starts
// (Waymo's before July 2021, range 150,000-260,000, data/waymo_vmt.py;
// Zoox's before May 2024, 30,127-59,987, data/README.md, Zoox anchors;
// Tesla's lines start with their service). From a line's first fully knotted
// month on (from), every cumulative band in data/vmt.csv is a lifetime band less
// that offset's range, so the two bands a window differences both carry it,
// though the offset is one number and cancels in the window's miles: the
// difference adds the range back once. Until then the range widened every
// window starting after a knot at both ends (Waymo's default window by
// 110,000 miles, its 2022 by ±110,000 on 524,000). Before the first knot
// nothing is added back: the series start is exactly zero, every lower edge
// there is swept from it, and the knot narrows back only some upper edges
// (Waymo's October-November 2021, Zoox's August-October 2025), so a window
// starting in the last few months before the knot (Waymo's
// September-December 2021, Zoox's September-November 2025) keeps an outer
// bound, up to the range wider at each edge than its band on the lifetime
// basis (Waymo's December 2021-December 2022: 432,783-700,152, against
// 542,783-590,962). Zoox's range, 29,859.3, is floored so the band stays an
// outer bound. window-band.qual derives both constants from their sources and
// the master.
const PRE_SERIES_OFFSET = {
  Tesla: {from: "", range: 0},
  TeslaNoMonitor: {from: "", range: 0},
  Waymo: {from: "2021-12", range: 110000},
  Zoox: {from: "2025-11", range: 29859},
};
// PRE_SERIES_OFFSET checked against the master at load (init runs it right
// after checkGhostVmtRows; since 2026-11-03, anti-robustness): one entry for each line
// the master holds; each entry an object (checked since 2026-11-04; until then
// a null one threw a TypeError naming no line), its range a finite number of
// miles, 0 or more,
// and its month "" with a range of 0 and a YYYY-MM month string with a range
// above 0 (the range filter below would skip a NaN or negative range
// silently; the regex converts its argument to a string, so until 2026-11-04
// an array or String object holding a month passed it); and
// each line with a range starting it at its first fully knotted month, the
// month after the last one whose cumulative band is not strictly inside the
// running sums of the monthly bands from the series' zero
// (quals/window-band.qual.mjs derives it the same way). windowVmtBand adds the
// range back from that month on, right only while both edges of every
// cumulative band from it on came through a knot. A line with no range
// (Tesla's) adds nothing back, so its month is not checked against the knots.
function checkPreSeriesOffsets() {
  const entries = Object.keys(PRE_SERIES_OFFSET).sort();
  const lines = [...new Set(vmtRows.map(r => r.helmer))].sort();
  assert(JSON.stringify(entries) === JSON.stringify(lines),
    "PRE_SERIES_OFFSET must have one entry for each line with VMT rows", {entries, lines});
  // String() names a value JSON cannot write (NaN, Infinity, a missing one);
  // typeof, the type String() hides (a string of digits for a range, an array
  // holding a month for a month).
  for (const [helmer, entry] of Object.entries(PRE_SERIES_OFFSET)) {
    assert(entry !== null && typeof entry === "object",
      "a PRE_SERIES_OFFSET entry must be an object with a range and a month", {helmer, entry: String(entry)});
    const {from, range} = entry;
    assert(Number.isFinite(range) && range >= 0,
      "a PRE_SERIES_OFFSET range must be a finite number of miles, 0 or more",
      {helmer, range: String(range), type: typeof range});
    assert(range === 0 ? from === "" : typeof from === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(from),
      "a PRE_SERIES_OFFSET month must be \"\" with a range of 0 and a YYYY-MM month with a range above 0",
      {helmer, range, from: String(from), type: typeof from});
  }
  for (const [helmer, offset] of Object.entries(PRE_SERIES_OFFSET).filter(entry => entry[1].range > 0)) {
    const master = vmtRows.filter(r => r.helmer === helmer).sort((a, b) => (a.month < b.month ? -1 : 1));
    let lo = 0, hi = 0;
    const inside = master.map(r => { lo += r.vmtMin; hi += r.vmtMax; return r.kyoomMin > lo && r.kyoomMax < hi; });
    const knotted = master.slice(inside.lastIndexOf(false) + 1);
    assert(knotted.length > 0, "a line with a pre-series offset range has no fully knotted month", {helmer});
    assert(knotted[0].month === offset.from,
      "a line's PRE_SERIES_OFFSET month must be its first fully knotted month",
      {helmer, expected: knotted[0].month, found: offset.from});
  }
}
function windowVmtBand(helmer, metricRows, minOf, bestOf, maxOf) {
  // Fully received, for this metric: its triple is the authored month band
  // (no receipt or Monthly-track factor below 1 applies to it), which is what
  // the full-month kyoom difference bounds. Testing the triple rather than
  // the receipt coverage alone keeps a month thinned by the Monthly-track
  // factor only (a list row whose list runs through its month's last day;
  // until 2026-11-21 a lagged month) out of the kyoom intersection.
  const isFull = r => minOf(r) === r.vmtMonthMin && maxOf(r) === r.vmtMonthMax;
  const full = metricRows.filter(isFull);
  const partial = metricRows.filter(r => !isFull(r));
  // A partially received month is a list row, its line's newest analysis
  // month: at most one, after every fully received one. (From 2026-10-04 to
  // 2026-11-21 several were allowed, the data-through month and a helmer's
  // Monthly-lag months before it; until then, as now, at most one.)
  assert(partial.length <= 1 && partial.every(p => full.every(f => f.month < p.month)),
    "a window holds at most one partially received month, after every fully received one",
    {helmer, partial: partial.map(r => r.month), full: full.map(r => r.month)});
  let min = full.reduce((sum, r) => sum + minOf(r), 0);
  const best = metricRows.reduce((sum, r) => sum + bestOf(r), 0);
  let max = full.reduce((sum, r) => sum + maxOf(r), 0);
  const master = vmtRows.filter(r => r.helmer === helmer).sort((a, b) => (a.month < b.month ? -1 : 1));
  const first = full[0], last = full[full.length - 1];
  const span = full.length === 0 ? 0
    : master.filter(r => r.month >= first.month && r.month <= last.month).length;
  if (span > 0 && span === full.length) {
    const earlier = master.filter(r => r.month < first.month);
    // The series start: exactly zero miles, none of the offset.
    const before = earlier.length === 0 ? {month: "", kyoomMin: 0, kyoomMax: 0} : earlier[earlier.length - 1];
    const offset = PRE_SERIES_OFFSET[helmer];
    assert(offset !== undefined, "no pre-series offset for a line with VMT rows", {helmer});
    const shared = before.month >= offset.from ? offset.range : 0;
    min = Math.max(min, last.kyoomMin - before.kyoomMax + shared);
    max = Math.min(max, last.kyoomMax - before.kyoomMin - shared);
  }
  for (const r of partial) { min += minOf(r); max += maxOf(r); }
  assert(min <= best && best <= max, "window VMT band does not bracket its best",
    {helmer, min, best, max});
  return {min, best, max};
}

function monthlySummaryRows(series) {
  return ALL_HELMERS.map(helmer => {
    const rows = series.points
      .filter(p => p.helmers[helmer] !== null)
      .map(p => p.helmers[helmer]);
    const {min: vmtMin, best: vmtBest, max: vmtMax} =
      windowVmtBand(helmer, rows, row => row.vmtMin, row => row.vmtBest, row => row.vmtMax);
    // Raw window total — the authored monthly estimates with neither the
    // receipt-coverage nor the Monthly-track thinning — for the summary cards'
    // Effective-VMT tooltip (the five-day denominator is listed separately).
    const vmtRawBest = rows.reduce((sum, row) => sum + row.vmtMonthBest, 0);
    const metricRowsByKey = Object.fromEntries(
      METRIC_DEFS.map(m => [m.key, rows.filter(row => row.mpiByMetric[m.key] !== null)]));
    // Each metric's window count. Fault mass (the metrics with fracsFn) is the
    // exact grid sum of the window's fault fractions (faultSum; a float sum of
    // the months' masses drifts off the grid, audit #56), and the fractions
    // also feed its Poisson-binomial mixture; every other count is a plain
    // sum (whole incidents, and fatality's 1/vehicles fractions).
    const windowCounts = Object.fromEntries(METRIC_DEFS.map(m => {
      const metricRows = metricRowsByKey[m.key];
      if (!m.fracsFn) return [m.key, {k: metricRows.reduce((sum, row) => sum + m.countFn(row), 0), fracs: null}];
      const fracs = metricRows.flatMap(row => m.fracsFn(row));
      return [m.key, {k: faultSum(fracs), fracs}];
    }));
    // Auto-generate inc fields from METRIC_DEFS
    const incFields = Object.fromEntries(
      METRIC_DEFS.map(m => [m.incField, windowCounts[m.key].k]));

    // Pre-compute MPI estimates for each metric (consumed by cards + distribution).
    // vmtBest > 0: Bayesian Gamma posterior from observed incidents + VMT.
    // vmtBest === 0: log-normal from literature CI (humanMPI on METRIC_DEFS).
    const mpiEstimates = Object.fromEntries(METRIC_DEFS.map(m => {
      const metricRows = metricRowsByKey[m.key];
      // Five-day-track metrics (m.fiveDay, see METRIC_DEFS) sum the raw
      // receipt-coverage-scaled VMT; Monthly-track metrics keep the incCov-thinned
      // sums — mirroring the per-month selection in mpiByMetric.
      const {min: metricVmtMin, best: metricVmtBest, max: metricVmtMax} = windowVmtBand(helmer, metricRows,
        row => m.fiveDay === true ? row.vmtRawMin : row.vmtMin,
        row => m.fiveDay === true ? row.vmtRawBest : row.vmtBest,
        row => m.fiveDay === true ? row.vmtRawMax : row.vmtMax);
      if (metricVmtBest > 0) {
        const {k, fracs} = windowCounts[m.key];
        const est = estimateMpiWindow(k, fracs, metricVmtMin, metricVmtBest, metricVmtMax);
        return [m.key, {
          ...est,
          // Bell marginalizes over the VMT band (see marginalMpiLogDensity) so it
          // shows exposure uncertainty too, not just Poisson uncertainty at vmtBest —
          // and, for the at-fault metrics, over the Poisson-binomial fault count.
          // For data-rich helmers the marginal is much wider than the sampling bell,
          // so the plot extent must bracket it: combine the extreme mixture
          // components' sampling tails with the VMT band extremes (vmtMin = low-MPI
          // edge, vmtMax = high-MPI edge) so the full widened bell draws without
          // clipping.
          densityFn: makeMixtureMarginalMpiDensity(est.comps, metricVmtMin, metricVmtBest, metricVmtMax),
          xMin: 1 / gammaquant(est.comps[est.comps.length - 1].a, metricVmtMin, 0.999),
          xMax: 1 / gammaquant(est.comps[0].a, metricVmtMax, 0.001),
          // Posterior median: finite even at k=0 and inside the bell's mass, unlike the
          // MLE (est.median = vmtBest/k, which is ∞ at k=0 and far out in the tail for
          // small k). The distribution chart marks this so the dot sits on the bell —
          // it is the marginal posterior's own median, consistent with the CI.
          postMedian: est.quant(0.5),
        }];
      }
      if (vmtBest > 0) return [m.key, null];
      const h = m.humanMPI && m.humanMPI[helmer];
      if (!h) return [m.key, null];
      const geo = Math.sqrt(h.lo * h.hi);
      const mu = (Math.log(h.lo) + Math.log(h.hi)) / 2;
      const sigma = (Math.log(h.hi) - Math.log(h.lo)) / (2 * 1.96);
      return [m.key, {
        median: geo, lo: h.lo, hi: h.hi, k: null,
        postMedian: geo, // log-normal median (= geo); the curve's peak
        densityFn: x => logNormalLogDensity(x, mu, sigma),
        xMin: Math.exp(mu - 3.09 * sigma),
        xMax: Math.exp(mu + 3.09 * sigma),
      }];
    }));
    // The window's crashes with somebody aboard and with nobody, and the 95%
    // interval of the share with nobody, taken as the share of the line's
    // miles with nobody aboard (bandIfEmpty). The two agree where both are
    // known: 44.6% of the California miles Waymo filed for June 2025 to
    // September 2026 had no rider, and 43.4% of its crash reports there.
    const [aboard, empty] = ["aboard", "empty"].map(k => rows.reduce((sum, row) => sum + row.incidents[k], 0));
    return {
      helmer,
      vmtMin, vmtBest, vmtMax, vmtRawBest,
      ...incFields,
      aboard, empty, emptyShare: wilson95(empty, aboard + empty),
      mpiEstimates,
    };
  });
}

// A window's summary rows (monthlySummaryRows), computed once per month
// series and shared by every view that reads them: the summary cards, the
// distribution chart, the VMT-uncertainty table and the stress table. Until
// 2026-10-05 each computed its own, six times per slider step (audit #23). A
// series is not changed after monthSeriesData or sliceSeries builds it, and
// monthlySummaryRows reads nothing else but vmtRows, which init sets once;
// the assert catches rows kept past a change of vmtRows.
const SUMMARY_ROWS = new WeakMap();
function windowSummaryRows(series) {
  if (!SUMMARY_ROWS.has(series)) SUMMARY_ROWS.set(series, {rows: monthlySummaryRows(series), vmtRows});
  const kept = SUMMARY_ROWS.get(series);
  assert(kept.vmtRows === vmtRows, "window summary rows kept past a change of vmtRows");
  return kept.rows;
}

function estimateMpiWindow(k, fracs, vmtMin, vmtBest, vmtMax, massFrac = CI_MASS_DEFAULT_PCT / 100) {
  const comps = mixtureComponents(k, fracs);
  const quant = makeMarginalMpiQuant(comps, vmtMin, vmtBest, vmtMax);
  const tail = (1 - massFrac) / 2;
  return {
    // fracs: the at-fault metrics' nonzero fault fractions (null for every
    // other metric), which the fault-flip search shifts (shiftedFaultComponents)
    k, fracs, comps, quant, vmtMin, vmtBest, vmtMax,
    median: vmtBest / k, // MLE point estimate (∞ at k=0); shown only in the distribution marker tooltip, never as the point estimate (that is postMedian)
    // Exact tail-mass quantiles of the marginal posterior (the drawn bell), so
    // "95% CI" means exactly 95% — under the two-piece VMT prior that puts
    // exactly 95% of prior mass between the authored band endpoints (S1
    // resolved 2026-08-21; see splitPriorSigmas). (Until 2026-08-21 these
    // were the conservative double-extreme envelope — coverage 97.9-99.4%.)
    lo: quant(tail),
    hi: quant(1 - tail),
  };
}

// A summary card's multiplier against a human band, with its 95% interval:
// the median and the 2.5% and 97.5% quantiles (CI_MASS_DEFAULT_PCT) of R =
// (the line's MPI) / (the human MPI), from an estimate (estimateMpiWindow's:
// its mixture components and VMT band) and the band {lo, hi}, read as a
// log-normal's 95% interval, independent of the line (ratioPriorNodes). Until
// 2026-11-17 a card's multiplier was the line's median MPI over the band's
// geometric middle, with no interval (Waymo's injuries: 6.00x, where R's
// median is 6.01x and its 95% interval 3.16x to 11.5x).
function multiplierInterval(est, human) {
  const prior = ratioPriorNodes(est.vmtMin, est.vmtBest, est.vmtMax, human, est.comps[est.comps.length - 1].a);
  const quant = marginalQuantOver(est.comps, marginalCdfOver(est.comps, prior), prior.vLo, prior.vMid, prior.vHi);
  const tail = (1 - CI_MASS_DEFAULT_PCT / 100) / 2;
  return {median: quant(0.5), lo: quant(tail), hi: quant(1 - tail)};
}

// The 95% interval of a share seen k times in n (Wilson's): the shares p for
// which k lies within 1.96 standard errors of n p. With nothing seen (n = 0)
// that is every share, 0 to 1 (Math.max only keeps 0 / 0 out: k (n - k) is 0
// there).
function wilson95(k, n) {
  const z = 1.96, mid = k + z * z / 2, half = z * Math.sqrt(k * (n - k) / Math.max(n, 1) + z * z / 4);
  return {lo: (mid - half) / (n + z * z), hi: (mid + half) / (n + z * z)};
}

// A metric's Humans (AV cities) range if human cars were empty on `share`
// {lo, hi} of their miles, crashing as often as they do: each edge's rate
// less the crashes that hurt only the car's own people (INSIDE_ONLY) on those
// miles. The low edge takes the share's low end and the high edge its high
// end, so the range carries the share's 95% interval. It feeds the estimate
// under the cards' multiples and the sensitivity table's marks; the human
// ranges and the multiples themselves stay as they are, since fewer people
// hurt is a gain whatever its cause (six reviewers of moving the ranges for
// it did not agree, and each signed off, with conditions, on stating its size
// instead: AGENTS.md, ledger 2026-12-24 (later 6) and 2026-12-25).
function bandIfEmpty(metricKey, share) {
  const human = METRIC_BY_KEY[metricKey].humanMPI.HumansAV, inside = INSIDE_ONLY[metricKey];
  return {lo: human.lo / (1 - share.lo * inside.lo), hi: human.hi / (1 - share.hi * inside.hi)};
}

// The stress verdict of an AV CI [lo, hi] against a human band: robustly
// safer when the whole AV/human ratio range is above 1, robustly worse when
// it is below 1. One rule for the stress table and the fault-flip search
// (until 2026-11-17 also the cards' stress line).
function stressVerdictKey(lo, hi, human) {
  return lo / human.hi > 1 ? "safer" : hi / human.lo < 1 ? "worse" : "ambiguous";
}

// Verdicts in the order more at-fault mass moves them (MPI only falls as the
// mass grows), for the flip-direction check in faultFlipMultiplier.
const STRESS_VERDICT_ORDER = ["safer", "ambiguous", "worse"];

// How close, in ln(MPI), a band edge may sit to the displayed CI edge for
// the flip search's own s = 1 verdict to differ from the displayed one as
// numerics rather than as a genuine inconsistency. Both come from the same
// CDF; the displayed edges are its quantiles, solved to |F - p| < 1e-8. On
// 2026-10-03 every one of 7,760 displayed CI edges (all metrics; single
// months, 3-month windows, every window ending at the latest month) sat
// within 7.7e-7 of its exact quantile, so 1e-4 leaves 100x.
const FLIP_CDF_TOLERANCE = 1e-4;

// The at-fault mixture with every incident's fault probability moved toward
// 1 by one shared fraction t in [0, 1], p -> p + (1 - p)t (decision #3 of the
// 2026-10-04 audit, the human's "shared shift toward 1"), over the
// nIncidents incidents of the metric the fault fractions are taken over (All
// incidents for at-fault, Injury for at-fault injury): est.fracs holds the
// nonzero fractions, the rest of the incidents are at 0. Its mass is
// k + (nIncidents - k)t, s times the judged mass for s = 1 + (nIncidents/k -
// 1)t. At t = 0 the fractions are est's own (a fraction at 0 is dropped, as
// mixtureComponents takes only nonzero ones), so the components are the
// displayed estimate's exactly; at t = 1 every fraction is exactly 1 (p +
// (1 - p) rounds to 1 for every p in [0, 1]), the one component the universe
// metric's estimate has, a = nIncidents + 1/2. Shifting keeps the shapes
// consecutive, so the marginal CDF keeps its one-gammainc-a-node recurrence.
function shiftedFaultComponents(est, nIncidents, t) {
  const zeros = nIncidents - est.fracs.length;
  assert(Number.isInteger(zeros) && zeros >= 0 && t >= 0 && t <= 1,
    "shiftedFaultComponents: needs the universe metric's incident count and a shift in [0, 1]",
    {nIncidents, judged: est.fracs.length, t});
  const shifted = [...est.fracs, ...new Array(zeros).fill(0)].map(p => p + (1 - p) * t).filter(p => p > 0);
  return mixtureComponents(est.k + (nIncidents - est.k) * t, shifted);
}

// Faultfrac sensitivity: the faultfracs are Claude's judgments from
// company-written narratives, so ask how undercounted the true at-fault mass
// would have to be to change the stress verdict. Returns the verdict the
// search starts from (base, the displayed one), the smallest multiplier
// s > 1 on the judged mass at which the verdict (vs the AV-cities band)
// changes, to the precision the table prints it (narrowToPrinted: a value
// that prints as the flip point does and flips), and the verdict it changes
// to; null when k = 0 (s, a multiple of the judged mass, has no value at
// zero mass); mult Infinity when no s <= 10^4 flips it.
// The mass s times the judged one is the shared shift's
// (shiftedFaultComponents), t = (s - 1) / (sMax - 1), over the metric
// universe's incident count nIncidents (incTotal for at-fault). Fault
// fractions are probabilities, so the true at-fault mass can never exceed
// it: the search stops at s = sMax = nIncidents / k, every incident at fault
// (t = 1), where the posterior is the universe metric's, and reports
// Infinity beyond that. Without the cap (until 2026-09-04) Tesla showed
// "5.85x -> robustly worse", which needed 39 at-fault incidents out of 24.
// Until 2026-10-31 the search scaled the mass inside each Poisson-binomial
// component (a_K = K·s + 1/2) with the weights fixed, so the K = 0 component
// kept its weight at every s: Zoox's P(K = 0) = 0.0976 held its CDF at the
// band floor under 0.975 even at the cap, and its multiplier read ∞ in the
// default window beside an All-incidents verdict of robustly worse.
function faultFlipMultiplier(est, human, nIncidents) {
  if (est.k === 0) return null;
  assert(Number.isFinite(nIncidents) && nIncidents >= est.k,
    "faultFlipMultiplier: incident count must bound the judged at-fault mass",
    {nIncidents, k: est.k});
  const sMax = nIncidents / est.k;
  const tail = (1 - CI_MASS_DEFAULT_PCT / 100) / 2;
  // The verdict at shift t needs only two CDF evaluations, no quantile
  // search: lo > human.hi <=> F(human.hi) < tail, and hi < human.lo <=>
  // F(human.lo) > 1 - tail. The CDF is the displayed CI's own kind (every
  // component, the adaptive node count), so the search measures what the CI
  // shows. Until 2026-10-03 it ran a lighter CDF (components under 1e-4
  // dropped, 13 prior nodes) whose CI edges sat up to 0.7% from the
  // displayed ones, and asserted its s = 1 verdict equal to the displayed
  // one: a CI edge inside that gap threw, blanking the sanity section and the
  // incident browser for the window.
  const verdictAtShift = t => {
    const cdf = makeMarginalMpiCdf(shiftedFaultComponents(est, nIncidents, t), est.vmtMin, est.vmtBest, est.vmtMax);
    return cdf(human.hi) < tail ? "safer"
      : cdf(human.lo) > 1 - tail ? "worse" : "ambiguous";
  };
  // Called only with 1 < s <= sMax (the loop below, and the narrowing after
  // it), which the loop reaches only when sMax > 1.
  const verdictAt = s => verdictAtShift((s - 1) / (sMax - 1));
  // The search starts from the displayed verdict, read off the displayed CI.
  const base = stressVerdictKey(est.lo, est.hi, human);
  // Its own verdict at s = 1 (t = 0) may differ only where a band edge sits
  // within the quantile solver's precision of the CI edge between the two
  // verdicts (safer|worse borders no single edge); anywhere else the CI does
  // not belong to this estimate.
  const atOne = verdictAtShift(0);
  const edgeGap = {
    "ambiguous|safer": Math.abs(Math.log(est.lo / human.hi)),
    "ambiguous|worse": Math.abs(Math.log(est.hi / human.lo)),
  }[[base, atOne].sort().join("|")] ?? Infinity;
  assert(atOne === base || edgeGap < FLIP_CDF_TOLERANCE,
    "faultFlipMultiplier: CDF verdict at s = 1 disagrees with the displayed CI's away from any band edge",
    {base, atOne, edgeGap, lo: est.lo, hi: est.hi, human});
  let lo = 1;
  let hi = null;
  // Steps of 10^(1/20) up to the cap; with every incident already fully at
  // fault (sMax = 1) there is no step to take, and no flip.
  for (let e = 1; lo < sMax && e <= 80; e++) {
    const s = Math.min(Math.pow(10, e / 20), sMax);
    if (verdictAt(s) !== base) { hi = s; break; }
    lo = s;
  }
  if (hi === null) return {base, mult: Infinity, flipped: null};
  const mult = narrowToPrinted(lo, hi, s => verdictAt(s) !== base);
  const flipped = verdictAt(mult);
  assert(STRESS_VERDICT_ORDER.indexOf(flipped) > STRESS_VERDICT_ORDER.indexOf(base),
    "faultFlipMultiplier: more at-fault mass flipped the verdict away from worse",
    {base, flipped, mult});
  return {base, mult, flipped};
}

// The bisection of the fault-flip search: a bracket [lo, hi] with no flip at
// lo and a flip at hi (flips(s): whether multiplier s flips the verdict),
// narrowed until every value in it prints alike (fmtRatio). fmtRatio rounds
// monotonically, so then the flip point, which lies in the bracket, prints as
// hi does, and narrowing further cannot change what the table prints. Until
// 2026-10-05 the search halved the bracket 40 times, past twelve significant
// figures, each halving a full marginal CDF: 61 ms of the sanity section's
// ~80 ms per slider step (audit #23). The stop follows fmtRatio, so a change
// of its precision carries over. A bracket whose ends still print apart once
// it is narrower than 1e-12 in ln holds a flip point on a print boundary
// (1.005 between "1.00" and "1.01"), which no narrowing separates; hi, which
// flips, then prints as the flip point does (as the distribution chart's peak
// search stops).
function narrowToPrinted(lo, hi, flips) {
  for (let step = 0; fmtRatio(lo) !== fmtRatio(hi) && Math.log(hi / lo) > 1e-12; step++) {
    assert(step < 200, "fault-flip search: the bracket did not narrow", {lo, hi});
    const mid = Math.sqrt(lo * hi);
    if (flips(mid)) hi = mid; else lo = mid;
  }
  return hi;
}

// The one format of an AV-vs-human multiplier or ratio (the summary cards'
// multipliers and their All-incidents line, the stress tables' ratio ranges,
// the fault-flip multipliers): exactly three significant figures, grouped
// en-US style (0.997 -> "0.997", 10.7 -> "10.7", 37,125.4 -> "37,100";
// decision #2 of the 2026-10-04 audit, 2026-10-31). ratioShown is the value
// printed (9.996 rounds to 10, which prints "10.0"), and a multiplier's
// safer/worse colour is read off it; the formatter prints that rounded value,
// so the two cannot part on a tie (the double nearest 9.995 lies just under
// it: toPrecision rounds it to 9.99, Intl.NumberFormat to "10.0", in
// Chromium, Firefox and WebKit alike). Until 2026-10-31 this printed two
// significant figures below 10 and a whole number from 10, so every edge in
// [0.995, 1.05) read "1.0x", "robustly safer" at 1.029 and "ambiguous" at
// 0.998 alike; until 2026-10-03 the cards printed toFixed(1) below 10
// ("0.0x" for Tesla's 0.026 fatality multiplier, "10.0x" for 9.96, and a
// 0.996 as "1.0x" in the worse red) and this function three tiers ("0.00x",
// "10.0x" .. "99.9x"; audit #55). The significant-figure formatter never
// writes an exponent (1e-7 prints "0.000000100").
const RATIO_SIG_FIGS = 3;
const RATIO_AT_SIG_FIGS = new Intl.NumberFormat(NUMBER_LOCALE,
  {minimumSignificantDigits: RATIO_SIG_FIGS, maximumSignificantDigits: RATIO_SIG_FIGS});
function ratioShown(n) {
  assert(Number.isFinite(n) && n > 0, "ratioShown: invalid input", {n});
  return Number(n.toPrecision(RATIO_SIG_FIGS));
}
function fmtRatio(n) {
  return RATIO_AT_SIG_FIGS.format(ratioShown(n));
}

function helmerHumanStress(row, metricKey) {
  const metric = METRIC_BY_KEY[metricKey];
  // Stress comparisons use the AV-cities cohort — humans in the same cities
  // the robotaxis operate in, so closer to apples-to-apples than a national
  // baseline. NOT fully exposure-matched, though: the band spans the per-city
  // extremes rather than weighting any one AV's city mix (Zoox's Las Vegas
  // isn't among the hub's eleven benchmark areas), and the severity benchmarks
  // are surface-street rates while AV miles now include some freeway driving
  // (immaterial today — see the METRIC_DEFS scope note).
  const human = metric && metric.humanMPI && metric.humanMPI.HumansAV;
  assert(metric !== undefined && human !== undefined, "Missing stress metric inputs", {metricKey});
  const av = row.mpiEstimates[metricKey];
  assert(av != null, "Missing AV stress estimate", {helmer: row.helmer, metricKey});
  const ratioLo = av.lo / human.hi;
  const ratioHi = av.hi / human.lo;
  const verdictKey = stressVerdictKey(av.lo, av.hi, human);
  return {
    metric,
    human,
    av,
    ratioLo,
    ratioHi,
    verdictKey,
    // The verdict if human cars were empty as often as the line's: where it
    // differs, the stress table marks the verdict (ifEmptyMark).
    ifEmptyKey: stressVerdictKey(av.lo, av.hi, bandIfEmpty(metricKey, row.emptyShare)),
    ...STRESS_VERDICT_META[verdictKey],
  };
}

// The month series every view indexes: each month with a VMT row, in order.
// The date slider holds indices into it; d= in the URL names its months.
function vmtMonthList() {
  return [...new Set(vmtRows.map(row => row.month))].sort();
}

// A line-month's incident tallies before any incident is counted, which is
// also a month with none and a human entry's (one literal since 2026-12-25;
// three copies of it until then).
function noIncidents() {
  return {total: 0, faultKnown: 0, speeds: emptySpeedBins(), roadwayNonstationary: 0, atFault: 0,
          atFaultFracs: [], atFaultInjury: 0, atFaultInjuryFracs: [],
          injury: 0, hospitalization: 0, airbag: 0,
          seriousInjury: 0, fatality: 0, aboard: 0, empty: 0};
}

function monthSeriesData() {
  assert(vmtRows.length > 0, "month series requires vmtRows");
  const months = vmtMonthList();
  const monthSet = new Set(months);
  const vmtByKey = {};
  for (const row of vmtRows) {
    const key = row.helmer + "|" + row.month;
    assert(vmtByKey[key] === undefined, "Duplicate VMT row for helmer-month", {key});
    vmtByKey[key] = row;
  }

  const incidentsByKey = {};
  for (const inc of incidents) {
    assert(ADS_HELMERS.includes(inc.helmer), "inline incident data has unknown ADS helmer", {helmer: inc.helmer});
    const month = monthKeyFromIncidentLabel(inc.date);
    assert(monthSet.has(month), "incident date outside VMT window",
      {reportId: inc.reportId, helmer: inc.helmer, date: inc.date, month});
    for (const series of inc.series) {
      const key = series + "|" + month;
      let rec = incidentsByKey[key];
      if (rec === undefined) {
        rec = noIncidents();
        incidentsByKey[key] = rec;
      }
      rec.total += 1;
      const bin = speedBinForIncident(inc.speed);
      rec.speeds[bin] += 1;
      // A moving crash is on a roadway when its Roadway Type's class is
      // "road" in the reviewed table (ROADWAY_CLASS, data/incidents.js,
      // written from data/slurp.py's): a parking facility's is "parking".
      // Until 2026-11-21 the test was the literal "Parking Lot", which let
      // NHTSA's new "Parking Garage" count as a road (audit A11 of
      // 2026-11-20). A type the table lacks stops here, as at load
      // (checkIncidentRecord).
      assert(ROADWAY_CLASS[inc.road] === "road" || ROADWAY_CLASS[inc.road] === "parking",
        "incident road type has no class in ROADWAY_CLASS", {reportId: inc.reportId, road: inc.road});
      rec.roadwayNonstationary += Number(
        bin !== "0" && ROADWAY_CLASS[inc.road] === "road",
      );
      let atFaultFrac = null;
      if (inc.fault !== null) {
        assert(typeof inc.fault === "object",
          "incident fault must be null or object", {reportId: inc.reportId});
        atFaultFrac = Number(inc.fault.faultfrac);
        assert(Number.isFinite(atFaultFrac) && atFaultFrac >= 0 && atFaultFrac <= 1,
          "monthly at-fault fraction out of range", {reportId: inc.reportId, atFaultFrac});
      }
      rec.faultKnown += Number(atFaultFrac !== null);
      // Keep the individual nonzero fractions: the at-fault posteriors mix over
      // the Poisson-binomial of the true count (mixtureComponents), and the
      // month's fault mass is their exact sum on the 0.05 grid (faultSum, after
      // this loop).
      if (atFaultFrac) {
        rec.atFaultFracs.push(atFaultFrac);
        if (INJURY_SEVERITIES.has(inc.severity)) rec.atFaultInjuryFracs.push(atFaultFrac);
      }
      rec.injury += Number(INJURY_SEVERITIES.has(inc.severity));
      rec.hospitalization += Number(HOSPITALIZATION_SEVERITIES.has(inc.severity));
      rec.airbag += Number(inc.airbagAny === true);
      rec.seriousInjury += Number(SERIOUS_INJURY_SEVERITIES.has(inc.severity));
      // Fractional-death attribution (Koopman's method, endorsed by Piper): a
      // fatal crash counts as 1/(vehicles involved) on the AV's account. Summed
      // over every vehicle on the road this counts each fatal CRASH exactly once
      // (SGO severity flags at-least-one-death, not a death count), so the
      // consistent human FLEET comparators are fatal crashes / total VMT and,
      // under deaths≈fatal-crashes, deaths / total VMT — the two numerators the
      // fatality humanMPI band below spans. Most fatal crashes are
      // multi-vehicle, so counting each fatal-crash involvement as a whole death
      // would overstate the AV against those fleet rates; the fraction makes
      // them comparable (a 2-vehicle fatal crash = 0.5, a 3-vehicle = 0.33). See
      // theargumentmag.com/p/we-absolutely-do-know-that-waymos.
      rec.fatality += Number(inc.severity === "Fatality") / inc.vehiclesInvolved;
      // Whether anybody was in the robotaxi, where its report says: the share
      // of a window's crashes with nobody stands for the share of its miles
      // with nobody (emptyShare, monthlySummaryRows).
      rec.aboard += Number(somebodyAboard(inc));
      rec.empty += Number(nobodyAboard(inc));
    }
  }
  for (const rec of Object.values(incidentsByKey)) {
    rec.atFault = faultSum(rec.atFaultFracs);
    rec.atFaultInjury = faultSum(rec.atFaultInjuryFracs);
  }

  // Shared human entries: same reference in every month (literature-based
  // MPI), one per benchmark cohort (see HUMAN_HELMERS).
  const humanEntryFor = cohort => ({
    month: null, coverage: 1, coverageMin: 1,
    incCov: 1, incCovMin: 1, // literature-based: nothing is still being reported
    vmtMin: 0, vmtBest: 0, vmtMax: 0,
    vmtRawMin: 0, vmtRawBest: 0, vmtRawMax: 0,
    vmtMonthMin: 0, vmtMonthBest: 0, vmtMonthMax: 0,
    vmtCume: 0, rationale: null,
    incidents: noIncidents(),
    mpiByMetric: Object.fromEntries(
      METRIC_DEFS.filter(m => m.humanMPI && m.humanMPI[cohort]).map(m => {
        const h = m.humanMPI[cohort];
        const geo = Math.sqrt(h.lo * h.hi);
        return [m.key, {
          mpiBest: geo, mpiMedian: geo,
          incidentCount: null,
          bands: CI_FAN_LEVELS.map(() => ({lo: h.lo, hi: h.hi})),
        }];
      })),
  });
  const humanEntries = Object.fromEntries(
    HUMAN_HELMERS.map(hh => [hh, humanEntryFor(hh)]));

  assert(months.length > 0, "No months to render");
  // One month's posterior (median and fan bands), solved once per distinct
  // input: within a month, metrics with the same mixture and band share it
  // (k = 0 on every five-day metric, all = nonstationary when no crash was
  // stationary), which is half of the 1,050 per-month posteriors (2026-10-03).
  // Each costs seven quantile solves, and the quadrature behind them doubled
  // its nodes that day (vmtPriorNodes), which this offsets.
  const posteriors = new Map();
  const monthPosterior = (comps, vMin, vBest, vMax) => {
    const key = JSON.stringify([comps, vMin, vBest, vMax]);
    if (!posteriors.has(key)) {
      const quant = makeMarginalMpiQuant(comps, vMin, vBest, vMax);
      posteriors.set(key, {
        median: quant(0.5),
        bands: CI_FAN_LEVELS.map(level => {
          const t = (1 - level) / 2;
          return {lo: quant(t), hi: quant(1 - t)};
        }),
      });
    }
    return posteriors.get(key);
  };
  const points = [];
  // Each helmer's incidents through the month, all-time like vmtCume: the
  // count the VMT chart pairs with cumulative miles.
  const incidentsToDate = Object.fromEntries(ADS_SERIES.map(helmer => [helmer, 0]));
  for (const month of months) {
    const helmers = {...humanEntries};
    for (const helmer of ADS_SERIES) {
      const key = helmer + "|" + month;
      const vmt = vmtByKey[key];
      if (vmt === undefined) {
        // Anti-Postel: no VMT this month is fine ONLY if the helmer also had no
        // incidents. An incident with no denominator (e.g. an SGO incident in a
        // month before the helmer's VMT series begins) must fail loudly, not vanish
        // — that silent drop is exactly the Zoox-pre-2025-06 bug.
        assert(incidentsByKey[key] === undefined,
          "orphan incident(s): in-scope incident with no VMT denominator — add a VMT row for this helmer/month",
          {helmer, month, incidentTotal: incidentsByKey[key] && incidentsByKey[key].total});
        helmers[helmer] = null;
        continue;
      }
      assert(vmt.vmtMin > 0, "vmt_min must be positive", {helmer, month, vmtMin: vmt.vmtMin});
      assert(vmt.vmtBest > 0, "vmt must be positive", {helmer, month, vmtBest: vmt.vmtBest});
      assert(vmt.vmtMax > 0, "vmt_max must be positive", {helmer, month, vmtMax: vmt.vmtMax});
      const inc = incidentsByKey[key] || noIncidents();
      incidentsToDate[helmer] += inc.total;
      // Receipt coverage (vmt.coverage triple): the share of this month's
      // miles whose crashes the row's source holds. 1 on a complete row
      // (NHTSA's file holds the month whole); on a list row, the list's
      // miles through its date over the row's miles, best, low and high
      // alike (checkGhostVmtRows asserts at load that a row is one or the
      // other; until 2026-11-21 NHTSA's data-through month carried an
      // estimated triple here, and this loop asserted that no other month
      // did).
      // Incident coverage: on a list row, the share of the month's
      // Monthly-track crashes the list is taken to hold, f: the company's
      // on-time share of Monthly reports, down to that share's 95% lower
      // bound (a list can lack a crash its company files late) and up to 1
      // (the list may be complete); 1 on a complete row.
      // Scaling VMT by the coverage fraction f gives the posterior
      // Gamma(k+0.5, VMT*f). Since f
      // is itself uncertain, incCovMin (smallest f) widens the effective-VMT
      // band's low edge and incCovMax (= 1.0) its high edge. The low edge
      // pairs vmt_min with the receipt best and incCovMin, the high edge
      // vmt_max with the receipt hi and incCovMax (a list row's receipt
      // triple has no width, so the pairing is moot there). The
      // marginal posterior treats [vmtMin, vmtMax] as the VMT prior's 95%
      // interval, so ignorance about the fraction flows into the displayed
      // CI through the prior (not through worst-case endpoint pairing, as
      // before 2026-08-21). Five-day-track metrics (m.fiveDay, see
      // METRIC_DEFS) use the raw triple in mpiByMetric below: receipt-scaled
      // (lo/best/hi), but not thinned by the Monthly-track factor.
      const entry = {
        month,
        coverage: vmt.coverage, // receipt coverage best (< 1 only on a list row)
        coverageMin: vmt.coverageMin, // and its low edge (receivedShare)
        through: vmt.through, // the date the row's incidents run through (vmtPartialNote)
        // Effective VMT: used for MPI computation (Poisson rate estimation)
        vmtMin: vmt.vmtMin * vmt.coverage * vmt.incCovMin,
        vmtBest: vmt.vmtBest * vmt.coverage * vmt.incCov,
        vmtMax: vmt.vmtMax * vmt.coverageMax * vmt.incCovMax,
        // Monthly-track incident coverage (1 except on a list row) -- the MPI
        // chart's incomplete-reporting fade reads these
        incCov: vmt.incCov,
        incCovMin: vmt.incCovMin,
        // Raw VMT: receipt-coverage-scaled, no Monthly-track thinning — the
        // five-day-track metrics' denominator
        vmtRawMin: vmt.vmtMin * vmt.coverageMin,
        vmtRawBest: vmt.vmtBest * vmt.coverage,
        vmtRawMax: vmt.vmtMax * vmt.coverageMax,
        // Full-month VMT: the fleet trend charts, so a partially received
        // month doesn't draw a false cliff
        vmtMonthMin: vmt.vmtMin,
        vmtMonthBest: vmt.vmtBest,
        vmtMonthMax: vmt.vmtMax,
        vmtCume: vmt.vmtCume,
        kyoomMin: vmt.kyoomMin, // cumulative VMT band (the kyoom band)
        kyoomMax: vmt.kyoomMax,
        rationale: vmt.rationale,
        incidents: inc,
        incidentsCume: incidentsToDate[helmer],
      };
      // Pre-compute MPI estimates for each metric (consumed by MPI chart)
      entry.mpiByMetric = Object.fromEntries(METRIC_DEFS.map(m => {
        if (m.needsFault === true && entry.incidents.faultKnown !== entry.incidents.total) {
          return [m.key, null];
        }
        // Five-day-track metrics use the receipt-coverage-scaled raw VMT;
        // Monthly-track metrics keep the incCov-thinned triple. One branch,
        // selected by metric data. The month's band is the one-month window's
        // (windowVmtBand), so this posterior is that window's card.
        const {min: vMin, best: vBest, max: vMax} = windowVmtBand(helmer, [entry],
          r => m.fiveDay === true ? r.vmtRawMin : r.vmtMin,
          r => m.fiveDay === true ? r.vmtRawBest : r.vmtBest,
          r => m.fiveDay === true ? r.vmtRawMax : r.vmtMax);
        const k = m.countFn(entry);
        const comps = mixtureComponents(k, m.fracsFn ? m.fracsFn(entry) : null);
        // Point estimate = posterior median (finite even at k=0). mpiBest = MLE
        // (miles/incidents, ∞ at k=0) is kept only for the subset-chain invariant.
        // The bands and median are exact quantiles of the month's marginal
        // posterior (Jeffreys-Gamma mixed over the Poisson-binomial fault count
        // and the VMT prior), well-defined at k=0.
        const post = monthPosterior(comps, vMin, vBest, vMax);
        return [m.key, {
          mpiBest: vBest / k,
          mpiMedian: post.median,
          incidentCount: k,
          vmtMin: vMin, vmtBest: vBest, vmtMax: vMax, // the VMT band behind this posterior
          bands: post.bands.map(b => ({...b})),
        }];
      }));
      helmers[helmer] = entry;
    }
    points.push({month, helmers});
  }
  return {months, points};
}

function sliceSeries(series, startIdx, endIdx) {
  const months = series.months.slice(startIdx, endIdx + 1);
  const points = series.points.slice(startIdx, endIdx + 1).map(point => {
    const helmers = {};
    for (const helmer of ALL_HELMERS) {
      const orig = point.helmers[helmer];
      if (orig === null) { helmers[helmer] = null; continue; }
      helmers[helmer] = {...orig, incidents: {...orig.incidents, speeds: {...orig.incidents.speeds}},
        mpiByMetric: {...orig.mpiByMetric}};
    }
    return {month: point.month, helmers};
  });
  // vmtCume and the kyoom band stay all-time (not reset to the window start):
  // "cumulative VMT" means total miles, and the authored cumulative anchors
  // (e.g. Tesla Q1) are all-time, so the cumulative view shows them faithfully.
  return {months, points};
}

// Left margin of a chart whose y axis carries tick labels beside its rotated
// title: the title's band, the widest label, and the gap to the axis line. A
// literal margin fits the label column only by coincidence (the 2026-09-07
// face change widened "136.9K" into the title). Labels are digits in tabular
// figures (style.css .month-svg), so a per-glyph bound stands in for
// measuring text the browser has not laid out yet (tickLabelWidth).
const Y_TITLE_BAND = 24; // the title's baseline is x=18; its descenders reach ~21
const TICK_GLYPH = 8;
const TICK_GAP = 8;
// A tick label's width bound, in chart units: TICK_GLYPH per character, plus
// half a glyph per unit letter (K, M, B, T), which is wider than a digit. At
// 13px a tabular digit is ~7.8 units, "." ~3.6, K ~9.9, M ~12.1. Until
// 2026-10-03 every K/M label carried a "." that paid for its letter; whole
// values now drop their ".0" ("159M", audit #58), whose 35.6 units the plain
// glyph count put at 32, and their y labels reached into the title.
function tickLabelWidth(label) {
  return TICK_GLYPH * (label.length + 0.5 * label.replace(/[^KMBT]/g, "").length);
}
function axisLeftMargin(tickLabels) {
  assert(tickLabels.length > 0, "axisLeftMargin: no tick labels", {tickLabels});
  return Y_TITLE_BAND + Math.max(...tickLabels.map(tickLabelWidth)) + TICK_GAP;
}

// The 1-2-5 gridlines of a log x axis, and the labels that fit beneath them.
// The lines never collide; their labels do, since the 2026-09-07 face change
// widened "1,000,000" from 46 units to 64. So a label goes on every
// labelStep-th rung of the ladder, counting from the decades -- the stride
// idiom drawSingleMonthAxes uses for month labels, sized by the per-glyph
// bound axisLeftMargin uses for the label column. labelStep is the fewest
// rungs that span the widest label plus its gap, rounded up to whole decades
// because only a stride of one rung or of whole decades puts every label on
// the same mantissa: a stride of two rungs would read 200, 1,000, 5,000,
// 20,000, dropping the decade anchor from every other decade.
const LOG_LADDER = [1, 2, 5]; // one decade of gridlines; a "rung" is one of these
// The 1-2-5 rungs in [xMin, xMax]. n counts rungs from 10^0 upward, so
// n % LOG_LADDER.length === 0 is a decade and a stride anchored on it keeps
// every decade labelled.
function logLadderRungs(xMin, xMax) {
  assert(0 < xMin && xMin < xMax, "logLadderRungs: degenerate x range", {xMin, xMax});
  const rungs = [];
  for (let e = Math.floor(Math.log10(xMin)); e <= Math.ceil(Math.log10(xMax)); e++) {
    for (const [j, m] of LOG_LADDER.entries()) {
      const v = m * Math.pow(10, e);
      if (v >= xMin && v <= xMax) rungs.push({v, n: LOG_LADDER.length * e + j});
    }
  }
  return rungs;
}
// The first and last rung of the coarsest ladder with two rungs in
// [xMin, xMax]: values of one significant digit (1-9 per decade), then two,
// and so on. When the 1-2-5 ladder leaves an axis fewer than two labels, the
// axis labels these instead: a frame can hold one 1-2-5 rung or none
// (84M-91M, Humans (US average) alone on fatality, holds none), and such
// axes had no readable scale (audit #27: 92 of 770 chart states had fewer
// than two labels, 21 none).
function logTickExtremes(xMin, xMax) {
  for (let digits = 1; digits <= 15; digits++) {
    const step = x => Math.pow(10, Math.floor(Math.log10(x)) - digits + 1);
    const first = Math.ceil(xMin / step(xMin)) * step(xMin);
    const last = Math.floor(xMax / step(xMax)) * step(xMax);
    if (first < last) return [first, last];
  }
  return fail("logTickExtremes: frame narrower than 15 significant digits", {xMin, xMax});
}
function drawLogXTicks(xMin, xMax, mapX, fmt, yTop, yBase, yText) {
  const rungs = logLadderRungs(xMin, xMax);
  // 1->2 and 5->10 are the ladder's tightest rungs and mapX is linear in log x,
  // so one probe gives the pitch however many rungs there are.
  const pitch = mapX(2 * xMin) - mapX(xMin);
  assert(pitch > 0, "drawLogXTicks: mapX must grow with x", {pitch});
  const widest = rungs.reduce((w, r) => Math.max(w, tickLabelWidth(fmt(r.v))), 0) + TICK_GAP;
  const needed = Math.ceil(widest / pitch);
  const labelStep = needed <= 1 ? 1 : LOG_LADDER.length * Math.ceil(needed / LOG_LADDER.length);
  const strided = rungs.filter(r => r.n % labelStep === 0).map(r => r.v);
  // Fewer than two labels give no scale: label the frame's outermost rungs of
  // a finer ladder instead (each with its own gridline).
  const labelled = new Set(strided.length >= 2 ? strided : logTickExtremes(xMin, xMax));
  const lines = [...new Set([...rungs.map(r => r.v), ...labelled])].sort((a, b) => a - b);
  return lines.map(v => `
    <line x1="${mapX(v).toFixed(2)}" y1="${yTop}" x2="${mapX(v).toFixed(2)}" y2="${yBase}"
      class="month-grid"></line>
    ${labelled.has(v) ? `<text class="month-tick" x="${mapX(v).toFixed(2)}" y="${yText}" text-anchor="middle">${fmt(v)}</text>` : ""}
  `).join("");
}

// Right margin of a chart with a log x axis: the least that keeps every
// label the axis could draw (every rung, and logTickExtremes), centred on
// its rung, TICK_GAP inside the SVG's right edge -- the clearance labels keep
// from each other, which also covers faces wider than the glyph model
// (Firefox at phone size draws "200.0M" 61 units wide, 6.4 past the model on
// each side). A literal 16 fitted the distribution chart's "200.0M" only when
// no rung fell within half a label of the frame's edge; 104 of 770 states
// clipped one (audit #50). A rung at fraction g of the frame sits at
// mLeft + g (svgW - mLeft - mRight), so a label needing room h right of its
// rung fits iff mRight >= (h - (svgW - mLeft)(1 - g)) / g. The floor, 16, is
// the margin every chart had; most states keep it.
const AXIS_MIN_RIGHT = 16;
function axisRightMargin(xMin, xMax, fmt, mLeft, svgW) {
  const span = Math.log(xMax / xMin), room = svgW - mLeft;
  const candidates = [...logLadderRungs(xMin, xMax).map(r => r.v), ...logTickExtremes(xMin, xMax)];
  return Math.max(AXIS_MIN_RIGHT, ...candidates.map(v => {
    const g = Math.log(v / xMin) / span;
    const h = tickLabelWidth(fmt(v)) / 2 + TICK_GAP;
    return Math.ceil((h - room * (1 - g)) / g);
  }));
}

function drawSingleMonthAxes(
  months, svgH, mLeft, mTop, pW, pH, mapX, yTicks, mapY, yFmt, yLabel,
) {
  const axisY = mTop + pH;
  // Label stride from the same per-glyph model as the log axes: a "YYYY-MM"
  // label is 7 glyphs wide and neighbours keep TICK_GAP clear. (A 1/2/3
  // ladder capped the stride at 3, so windows of 37+ months overlapped;
  // 2026-09-26.) A one-month series has pitch 0, so the stride is Infinity
  // and only the always-drawn last label appears. The stride counts back
  // from the last month, so every gap is one stride; counted from the first
  // month (until 2026-10-04), the labels within a stride of the last were
  // dropped and the final gap ran up to twice the others (a phone's VMT
  // charts read 2025-06, 2025-11, 2026-08; audit #37).
  const pitch = (mapX(months.length - 1) - mapX(0)) / Math.max(1, months.length - 1);
  const labelStep = Math.max(1, Math.ceil((TICK_GLYPH * 7 + TICK_GAP) / pitch));
  // Ticks, axes and the axis title are hidden from assistive technology: the
  // chart's own name says what it shows, and its marks carry the values.
  return `<g aria-hidden="true">
    ${months.map((month, i) => `
      ${(months.length - 1 - i) % labelStep === 0 ? `<text class="month-tick" x="${mapX(i)}" y="${svgH - 16}" text-anchor="middle">${month}</text>` : ""}
    `).join("")}
    ${yTicks.map(y => `
      <text class="month-tick" x="${mLeft - TICK_GAP}" y="${mapY(y) + 4}" text-anchor="end">${yFmt(y)}</text>
    `).join("")}
    <line class="month-axis" x1="${mLeft}" y1="${mTop}" x2="${mLeft}" y2="${axisY}"></line>
    <line class="month-axis" x1="${mLeft}" y1="${axisY}" x2="${mLeft + pW}" y2="${axisY}"></line>
    <text class="month-label" x="18" y="${mTop + pH / 2}" transform="rotate(-90 18 ${mTop + pH / 2})" text-anchor="middle">${yLabel}</text>
  </g>`;
}

// Legend chips for the selected helmers. Helmers in <emptyHelmers> have no data
// in the current window; per the Anti-Magic Principle they stay visible but
// grayed out rather than being dropped from the legend.
function helmerChipLegend(helmers, emptyHelmers = new Set()) {
  return `
    <div class="month-legend">
      ${helmers.map(helmer => `
      <span class="month-legend-item${emptyHelmers.has(helmer) ? " month-legend-item-empty" : ""}">
        <span class="month-chip" style="background:${HELMER_COLORS[helmer]}"></span>${helmerLabel(helmer)}
      </span>`).join("")}
    </div>`;
}

// Chart width, in viewBox units: as many units as the charts' column has CSS
// pixels, up to CHART_MAX_W, so a chart unit is about a CSS pixel at every
// width and the charts' text and marks keep their declared sizes on a phone.
// Every chart laid out a 900-unit viewBox until 2026-10-03, and a phone drew
// it at 0.41-0.42 of that, putting 14-unit ticks at 5.7-5.9 CSS px and
// 12-unit axis titles at 4.9-5.0 (audit #28). Every layout length (margins,
// label strides, hit radii) is in these units, so a narrow viewBox only
// draws fewer labels. Init measures the column and re-measures on resize
// (outside the module the quals load, which keeps CHART_MAX_W).
const CHART_MAX_W = 900;
// The narrowest viewBox every chart lays out in: a narrower column draws the
// charts this wide, scaled down to fit. (A sweep of 1,800 chart states laid
// out from 125 units up; at 98-120 the forecast chart's log axis had no
// width, and a 130 CSS px window, a 98 px column, threw at init until
// 2026-10-04; audit #32.)
const CHART_MIN_W = 240;
let chartViewW = CHART_MAX_W;
// The charts' column, in CSS px, kept within [CHART_MIN_W, CHART_MAX_W]:
// #month-panel is a plain block in the body's content box, laid out even
// when its sections are collapsed. A page narrower than CHART_MIN_W may have
// no column at all (a hidden or zero-width iframe has a 0-wide viewport, and
// a 20 px one only the body's padding); its charts draw at CHART_MIN_W, and
// the resize that gives it width redraws them. Until 2026-10-04 init threw
// here and left such a page blank (audit #32). A column with no width in a
// viewport at least CHART_MIN_W wide is a layout bug.
function chartColumnWidth() {
  const w = byId("month-panel").clientWidth;
  const viewport = document.documentElement.clientWidth;
  assert(w > 0 || viewport < CHART_MIN_W, "the charts' column has no width", {w, viewport});
  return Math.min(CHART_MAX_W, Math.max(CHART_MIN_W, Math.round(w)));
}

// The accessible name of a mark on a chart several companies share (the MPI
// and distribution charts): its company's label, " · " and its tip, as the
// growth chart's tips read ("Tesla · 2025-06 ..."). The tip a sighted reader
// sees leaves the company out, the dot's colour and the legend saying it
// (2026-06-19); a screen reader has neither, and until 2026-10-04 heard 15
// identical names for the Humans (AV cities) marks (audit #15).
function seriesMarkName(helmer, tip) {
  return `${helmerLabel(helmer)} · ${tip}`;
}

// Every chart's tooltip targets: one invisible circle per mark, drawn after
// all of the chart's glyphs, so a glyph never covers a target. Its radius is
// half the distance to the nearest other target more than HIT_R_MIN away, at
// most HIT_R_MAX, and at least HIT_R_MIN unless that would bring its edge
// within HIT_R_MIN / 2 of that neighbour's centre: a 24 CSS px target where
// there is room (a chart unit is about a CSS px; chartViewW), and never so
// large that it takes over a neighbour's centre, even in WebKit, whose SVG
// hit area runs ~0.15-0.2 CSS px past a circle's drawn edge (until
// 2026-10-23 a HIT_R_MIN floor let a circle 4.15 units from a neighbour take
// the neighbour's tooltip there). Until 2026-10-03 the MPI chart's fixed
// r=8 circles took the tooltip of dots 6.4 units away that they did not
// touch (audit #63), and the VMT, distribution and growth charts' marks were
// their own 3.3-5 unit targets, 1.4-2.1 CSS px across on a phone (audit
// #28). Only marks drawn within HIT_R_MIN of each other, which no radius can
// separate, share a centre (the later target wins there), so they do not
// shrink each other's targets: counted, they held the default view's six
// distribution markers on a phone (each Peak beside its Median) to 8 CSS px
// targets with no other mark near. Targets are given in Tab order; their
// centres are rounded before the radii are taken, so the radii follow from
// the drawn positions. Each target carries its accessible name (`name`): its
// tip, or on a chart several companies share its company's label, " · " and
// its tip (seriesMarkName).
const HIT_R_MIN = 4;
const HIT_R_MAX = 12;
function hitCircles(targets) {
  for (const t of targets) assert(typeof t.name === "string" && t.name.endsWith(t.tip), "a chart target's name must end with its tip", {name: t.name, tip: t.tip});
  const at = targets.map(t => ({x: Number(t.x.toFixed(2)), y: Number(t.y.toFixed(2)), tip: t.tip, name: t.name}));
  // Each target's nearest neighbour more than HIT_R_MIN away, every pair
  // measured once.
  const near = at.map(() => Infinity);
  for (let i = 0; i < at.length; i++) {
    for (let j = i + 1; j < at.length; j++) {
      const d = Math.hypot(at[j].x - at[i].x, at[j].y - at[i].y);
      if (d <= HIT_R_MIN) continue;
      near[i] = Math.min(near[i], d);
      near[j] = Math.min(near[j], d);
    }
  }
  return at.map((t, i) => {
    const r = Math.min(HIT_R_MAX, Math.max(near[i] / 2, Math.min(HIT_R_MIN, near[i] - HIT_R_MIN / 2)));
    return `<circle cx="${t.x}" cy="${t.y}" r="${r.toFixed(2)}" fill="none" data-tip="${escAttr(t.tip)}"${tipTargetAttrs(t.name)}></circle>`;
  }).join("");
}

function renderAllHelmersMpiChart(series) {
  const metric = selectedMonthMetric();
  const svgW = chartViewW;
  const svgH = 520;
  const mRight = 16;
  const mTop = 14;
  const mBot = 40;
  const pH = svgH - mTop - mBot;
  // hollow = k=0 month (prior-only median, no event data), matching the
  // distribution chart's hollow k=0 dots.
  const renderDot = (x, y, color, s, hollow) => {
    const r = 3.1 * s;
    return `<circle class="month-dot" cx="${x}" cy="${y}" r="${r}" style="fill:${hollow ? "none" : color};stroke:${color}"></circle>`;
  };

  const seriesRows = [];
  let yMax = 0; // stays 0 with no data, and the y axis is then labelled "0" alone (linearTicks)
  for (const helmer of includedHelmers()) {
    const rows = helmerMonthRows(series, helmer);
    const vals = rows.map(row => {
      if (row === null) return null;
      const mpi = row.mpiByMetric[metric.key];
      if (!mpi) return null;
      // covRatio: the month's whole completeness at worst for the metric
      // shown (receivedShare: the receipt coverage on the five-day track,
      // times the incident coverage on the Monthly track; 1 = fully
      // reported), the factors the metric's effective miles carry, the same
      // metric-data selection mpiByMetric makes. Drives the dot, error-bar
      // and "?" opacity, so incomplete months are visually demoted without a
      // separate code path; its tooltip line (partialCountLine) gives the
      // share, best and worst. Until 2026-11-02 it was the incident coverage
      // alone on the Monthly track (incident_coverage_min, 27% for 2026-09,
      // whose release held ~4% of its incidents at worst) and 1 on the
      // five-day track (decision 23(a) of the 2026-11-01 open questions).
      // Read from the coverage columns directly: until 2026-09-26 it was the
      // ratio of two differently composed VMT edges, (receipt best / receipt
      // min) x incCovMin, i.e. 24% where the sanity table said 17.3%.
      const fiveDay = metric.fiveDay === true;
      const covRatio = receivedShare(row, fiveDay).worst;
      // Y-range: the axis tops out at the first tick at or above the largest
      // posterior median among the drawn dots, every month's counting alike
      // whatever its completeness (the human's choice of 2026-11-03), so
      // every dot is on-scale; an error bar or fan band that runs past the
      // top is cut at the plot's edge (clampY). Until then a fully received
      // month (covRatio above 0.99) lifted the axis to its top effective
      // miles over its incident count (a human cohort's band high edge)
      // wherever that was finite, a fault mass or fatality share under 1
      // included, at up to 20 times its top effective miles: Waymo
      // 2026-05's 0.05 at-fault injuries (20,544,572 / 0.05 = 411M) put the
      // default view's at-fault-injury top at 500M, its 48 dots in the
      // bottom 15% of the plot.
      yMax = Math.max(yMax, mpi.mpiMedian);
      return {...mpi, covRatio, partialLine: partialCountLine(row, fiveDay)};
    });
    seriesRows.push({helmer, metric, vals});
  }

  // Subset metrics must have higher MPI (rarer events = more miles between).
  for (const cohort of HUMAN_HELMERS) {
    const humanMpi = helmerMonthRows(series, cohort)[0];
    if (!humanMpi) continue;
    const subsetChains = [
      ["all", "nonstationary", "roadwayNonstationary"],
      ["all", "atfault", "atfaultInjury"],
      ["all", "injury", "atfaultInjury"],
      ["injury", "hospitalization", "fatality"],
    ];
    for (const chain of subsetChains) {
      for (let i = 1; i < chain.length; i++) {
        const a = humanMpi.mpiByMetric[chain[i-1]];
        const b = humanMpi.mpiByMetric[chain[i]];
        if (!a || !b) continue;
        assert(a.mpiBest <= b.mpiBest,
          "human MPI ordering violated", {
            cohort,
            lesser: chain[i-1], lesserMpi: a.mpiBest,
            greater: chain[i], greaterMpi: b.mpiBest,
          });
      }
    }
  }

  const yTicks = linearTicks(0, yMax, 4);
  const mLeft = axisLeftMargin(yTicks.map(fmtMiles));
  const pW = svgW - mLeft - mRight;
  const xPad = 28;
  const mapX = monthColumnX(series.months.length, mLeft + xPad, mLeft + pW - xPad);
  // The axis tops out at its last tick (linearTicks), at or above yMax.
  const mapY = y => scaleLinear(y, 0, yTicks[yTicks.length - 1], mTop + pH, mTop);
  const clampY = v => Math.max(mTop, Math.min(mTop + pH, mapY(v)));

  const lines = seriesRows.map(row => {
    let d = "";
    let penDown = false;
    for (let i = 0; i < row.vals.length; i++) {
      const mpi = row.vals[i];
      // Break at no-VMT months AND k=0 months: a prior-only median isn't part of the
      // data trend (it still shows as a hollow dot), so no line is drawn through it.
      if (mpi === null || mpi.incidentCount === 0) { penDown = false; continue; }
      d += `${penDown ? " L " : "M "}${mapX(i).toFixed(2)} ${clampY(mpi.mpiMedian).toFixed(2)}`;
      penDown = true;
    }
    return `<path class="month-mpi-all-line" d="${d}" style="${metricLineStyle(row.helmer)}${derivedBandDash(row.metric, row.helmer)}"></path>`;
  }).join("");

  // Error bars: the 95% credible interval (same quantity as the widest fan
  // level and the tooltip's "Range" line), clamped to the plot like every
  // other layer. Capless: a cap at a clamped endpoint would assert a CI
  // boundary that isn't there. Bar opacity matches the dot's coverage fade.
  const errs = seriesRows.map(row =>
    row.vals.map((mpi, i) => {
      if (mpi === null) return "";
      const x = mapX(i);
      const ci95 = mpi.bands[mpi.bands.length - 1];
      const barOpacity = (0.35 + 0.65 * mpi.covRatio).toFixed(3);
      return `
        <line class="month-err" x1="${x.toFixed(2)}" y1="${clampY(ci95.lo).toFixed(2)}" x2="${x.toFixed(2)}" y2="${clampY(ci95.hi).toFixed(2)}" style="${metricErrStyle(row.helmer)};opacity:${barOpacity}"></line>
      `;
    }).join("")
  ).join("");

  // Each month's dot, then (hitCircles) every dot's tooltip target over all
  // of them.
  const glyphs = [], targets = [];
  for (const row of seriesRows) {
    row.vals.forEach((mpi, i) => {
      if (mpi === null) return;
      const x = mapX(i);
      const color = metricMarkerColor(row.helmer);
      const k = mpi.incidentCount;
      const ci95 = mpi.bands[mpi.bands.length - 1];
      const kLine = k !== null ? ` (${splur(k, "incident")})${countNoteLine(row.metric)}` : "";
      const ciLabel = k !== null ? "95% CI" : "Range";
      const tip = `${series.months[i]}\nMPI: ${fmtMiles(mpi.mpiMedian)}${kLine}\n${ciLabel}: ${fmtMiles(ci95.lo)} – ${fmtMiles(ci95.hi)}${mpi.partialLine}`;
      // Dot at the posterior median (finite even at k=0); hollow for k=0 months
      // (prior-only, no event data) like the distribution chart.
      const yc = clampY(mpi.mpiMedian);
      const dotOpacity = (0.35 + 0.65 * mpi.covRatio).toFixed(3);
      glyphs.push(`<g opacity="${dotOpacity}">${renderDot(x, yc, color, 1, k === 0)}</g>`);
      targets.push({x, y: yc, tip, name: seriesMarkName(row.helmer, tip)});
    });
  }
  const marks = glyphs.join("") + hitCircles(targets);

  // One "?" per month at the top of its column, fading in as that month's
  // reporting completeness falls (opacity 0 when complete: grayed out, not
  // suppressed): the largest incompleteness among the shown helmers' dots
  // that month. Until 2026-09-26, when a "?" sat beside every helmer's dot,
  // helmers whose dots were close overprinted each other's glyph. Only a
  // list row is incomplete, and the list rows share one month
  // (checkGhostVmtRows), so no two "?" sit side by side. (From 2026-10-04 to
  // 2026-11-21 a run of adjacent incomplete months shared one "?": NHTSA's
  // data-through month and a helmer's Monthly-lag month before it, whose
  // glyphs read "??" on a phone, audit #36; such months are pending now and
  // have no dot.)
  const qmarks = series.months.map((_month, i) => {
    const opacity = Math.max(0, ...seriesRows.map(r => r.vals[i]).filter(v => v !== null).map(v => 1 - v.covRatio));
    return `<text class="month-tick" x="${mapX(i).toFixed(2)}" y="${(mTop + 12).toFixed(2)}" text-anchor="middle" style="opacity:${opacity.toFixed(3)};pointer-events:none">?</text>`;
  }).join("");

  // Fan chart: nested CI bands at 50%, 80%, 95% with decreasing opacity.
  // Bands are always continuous — even months with k=0 have a valid posterior
  // (Gamma(0.5, m)), just with very high MPI and wide uncertainty.
  // Clamp to plot range so SVG coordinates stay reasonable.
  const bands = seriesRows.map(row => {
    const color = metricMarkerColor(row.helmer);
    // Draw widest band first (95%), then 80%, then 50% on top
    return CI_FAN_LEVELS.slice().reverse().map((_level, li) => {
      const bandIdx = CI_FAN_LEVELS.length - 1 - li; // index into bands array
      const bandOpacity = (0.10 * (1 + li * 0.5)).toFixed(3);
      // Split into contiguous segments (skip null vals)
      const segments = [];
      let seg = [];
      for (let i = 0; i < row.vals.length; i++) {
        if (row.vals[i] !== null) { seg.push(i); }
        else { if (seg.length > 0) { segments.push(seg); seg = []; } }
      }
      if (seg.length > 0) segments.push(seg);
      return segments.map(indices => {
        let d = "";
        for (const i of indices) {
          d += `${d ? " L " : "M "}${mapX(i).toFixed(2)} ${clampY(row.vals[i].bands[bandIdx].hi).toFixed(2)}`;
        }
        for (let j = indices.length - 1; j >= 0; j--) {
          d += ` L ${mapX(indices[j]).toFixed(2)} ${clampY(row.vals[indices[j]].bands[bandIdx].lo).toFixed(2)}`;
        }
        d += " Z";
        return `<path d="${d}" style="fill:${color};opacity:${bandOpacity}"></path>`;
      }).join("");
    }).join("");
  }).join("");

  // Title lives in the collapsible section header (#mpi-heading), set by
  // renderWindowedViews, so it stays visible when the section is collapsed.
  return `
    ${helmerChipLegend(
      seriesRows.map(row => row.helmer),
      new Set(seriesRows.filter(row => !row.vals.some(v => v !== null)).map(row => row.helmer)),
    )}
    <svg class="month-svg" viewBox="0 0 ${svgW} ${svgH}" role="figure" aria-labelledby="mpi-heading">
      ${drawSingleMonthAxes(
        series.months, svgH, mLeft, mTop, pW, pH, mapX, yTicks, mapY, fmtMiles, "Miles Per Incident (MPI)",
      )}
      ${bands}
      ${lines}
      ${errs}
      ${marks}
      <g aria-hidden="true">${qmarks}</g>
    </svg>
  `;
}

// Draw each density curve only while it clears this fraction of the TALLEST curve's
// peak — a visibility floor. It's robust to heavy tails (a short,
// uncertain curve can't lower the tallest peak, so its thin tail gets cut where it's
// a sliver relative to the confident curves) where quantile/CI-based extents blow out
// to billions for the k<0.5 (alpha<1) at-fault posteriors.
const DIST_VIS_FLOOR = 0.05;
// X-range for the distribution chart: the window where some curve's density clears
// DIST_VIS_FLOOR of the tallest peak. Coarse probe over the curves' own density
// extents finds the tallest peak, then the visible band, which the frame
// covers with one probe step to spare at each end.
function distributionExtent(curves) {
  let pMin = Infinity, pMax = 0;
  for (const c of curves) { pMin = Math.min(pMin, c.xMin); pMax = Math.max(pMax, c.xMax); }
  if (!Number.isFinite(pMin)) return {xMin: 1e4, xMax: 1e8}; // no curves: default span
  const probe = 160, lo = Math.log(pMin), hi = Math.log(pMax);
  const at = i => Math.exp(lo + (hi - lo) * i / (probe - 1));
  let yMax = 0;
  const cols = curves.map(c => {
    const col = new Float64Array(probe);
    for (let i = 0; i < probe; i++) { col[i] = c.densityFn(at(i)); if (col[i] > yMax) yMax = col[i]; }
    return col;
  });
  const floor = DIST_VIS_FLOOR * yMax;
  let xMin = Infinity, xMax = 0;
  for (const col of cols) for (let i = 0; i < probe; i++) if (col[i] >= floor) {
    const x = at(i); if (x < xMin) xMin = x; if (x > xMax) xMax = x;
  }
  const band = xMin < xMax ? {xMin, xMax} : {xMin: pMin, xMax: pMax};
  // Every curve's two markers must be on-frame: a flat prior-only (k=0)
  // curve can sit entirely under the visibility floor when a confident band
  // sets a tall peak (fatality, since the 2026-08-28 IIHS re-vintage), so the
  // band is widened to cover each curve's posterior median AND its density
  // peak (the argmax over the probe columns). Until 2026-09-04 only the
  // medians were covered, so a k=0 curve's true peak (~2 x VMT) sat off-frame
  // on the fatality view and the "Peak" marker degenerated to the frame edge
  // (= the median). renderDistributionChart then refines the peak within the
  // frame, so covering the probe-grid argmax keeps the refined peak inside.
  const medians = curves.map(c => c.postMedian);
  // The probe grid is coarse (~7% steps for a k=0 curve), so cover the probe
  // NEIGHBOURS of each argmax: a unimodal curve's true mode lies between them.
  const peakLo = [], peakHi = [];
  for (const col of cols) {
    let best = 0;
    for (let i = 1; i < probe; i++) if (col[i] > col[best]) best = i;
    peakLo.push(at(Math.max(best - 1, 0)));
    peakHi.push(at(Math.min(best + 1, probe - 1)));
  }
  // Medians get the same one-probe margin as the peaks: covered with
  // equality, the curve with the largest median put its Median dot on the
  // frame's right edge, where the clip-path halved it (2026-09-26).
  // So does the band, at both ends: its ends are the outermost probes at
  // which some curve still clears the floor, so a frame that ended there cut
  // a curve at the floor or above it at each edge, and a narrow one, which
  // can fall from near half its height to under the floor within one probe
  // step, at up to 28% of the tallest peak in the windows that end at the
  // newest month (Waymo's at-fault curve with every helmer checked; audit A3
  // of 2026-11-20) and 43% in an earlier one (Humans (AV cities) on fatality,
  // January 2024 to April 2025). One probe further out every curve is under
  // the floor (quals/distribution-frame.qual.mjs).
  const step = Math.exp((hi - lo) / (probe - 1));
  return {xMin: Math.min(band.xMin / step, ...medians.map(m => m / step), ...peakLo),
          xMax: Math.max(band.xMax * step, ...medians.map(m => m * step), ...peakHi)};
}

function renderDistributionChart(series) {
  const metric = selectedMonthMetric();
  const {start, end} = seriesMonthBounds(series);
  const summaryRows = windowSummaryRows(series);
  const curves = [];
  for (const row of summaryRows) {
    if (!monthHelmerEnabled[row.helmer]) continue;
    const est = row.mpiEstimates[metric.key];
    if (!est) continue;
    curves.push({
      helmer: row.helmer, metric, est,
      densityFn: est.densityFn,
      xMin: est.xMin, xMax: est.xMax,
      postMedian: est.postMedian,
    });
  }
  // X-axis range = the visible band (see distributionExtent): where some curve clears
  // DIST_VIS_FLOOR of the tallest peak. Frames where the curves are visibly present instead of
  // letting one heavy-tailed posterior stretch the axis to billions. With no curves it
  // falls back to a default span so the axes still draw (Anti-Magic Principle).
  // (Since 2026-11-21 the frame runs one probe step past the band at each
  // end, so every curve meets the frame's edge under the floor.)
  const {xMin, xMax} = distributionExtent(curves);
  assert(xMin < xMax, "distribution chart: degenerate x range", {xMin, xMax});

  const svgW = chartViewW, svgH = 280;
  const mLeft = 68, mTop = 14, mBot = 40;
  const mRight = axisRightMargin(xMin, xMax, fmtMiles, mLeft, svgW);
  const pW = svgW - mLeft - mRight;
  const pH = svgH - mTop - mBot;
  const baseline = mTop + pH;
  const logMin = Math.log(xMin);
  const logMax = Math.log(xMax);
  const mapX = x => mLeft + (Math.log(x) - logMin) / (logMax - logMin) * pW;

  // Each curve is drawn through the frame's log-uniform grid merged with a
  // dense grid of its own across its extent (clipped to the frame): on the
  // shared grid alone, a band as narrow as Humans (US average) on fatality
  // (sigma 0.020 in ln x) got 3-9 samples whenever ADS curves widened the
  // frame, and drew as a jagged spike (audit #26). The peak is the curve's
  // own maximum to the figures its tooltip prints: a golden-section search of
  // the curve's density between the grid neighbours of its largest sample (a
  // unimodal curve's maximum lies between them), run until both ends of the
  // bracket print alike. Until 2026-10-04 it was one parabola step through
  // the samples around the largest, off by up to 1.6e-3 (Tesla's at-fault
  // Peak read 323.0K for a maximum at 322,924) and dependent on the frame,
  // i.e. on which helmers were checked (Zoox 935.0K with four, 935.1K with
  // six; audit #50). A parabola on the density itself had read a human band's
  // Peak 87.5M against its Median 87.4M (audit #89); human bands now take
  // their exact peak (below).
  const GOLDEN = (Math.sqrt(5) - 1) / 2;
  const frameGrid = logUniformGrid(logMin, logMax, DIST_FRAME_POINTS);
  let yMax = 0;
  for (const c of curves) {
    const ownLo = Math.max(logMin, Math.log(c.xMin)), ownHi = Math.min(logMax, Math.log(c.xMax));
    const own = logUniformGrid(ownLo, ownHi, DIST_CURVE_POINTS);
    const ownYs = own.map(u => c.densityFn(Math.exp(u)));
    const i = ownYs.reduce((best, y, j) => y > ownYs[best] ? j : best, 0);
    const at = u => c.densityFn(Math.exp(u));
    let a = own[Math.max(i - 1, 0)], b = own[Math.min(i + 1, own.length - 1)];
    let u1 = b - GOLDEN * (b - a), u2 = a + GOLDEN * (b - a), f1 = at(u1), f2 = at(u2);
    // (A bracket narrower than 1e-12 in ln x whose ends still print apart
    // holds a peak on a rounding boundary; either print is then right.)
    for (let step = 0; fmtMiles(Math.exp(a)) !== fmtMiles(Math.exp(b)) && b - a > 1e-12; step++) {
      assert(step < 200, "distribution chart: the peak search did not converge", {helmer: c.helmer, a, b});
      if (f1 > f2) { b = u2; u2 = u1; f2 = f1; u1 = b - GOLDEN * (b - a); f1 = at(u1); }
      else { a = u1; u1 = u2; f1 = f2; u2 = a + GOLDEN * (b - a); f2 = at(u2); }
    }
    // A human band's density over ln x (what the chart draws) is a normal
    // centred on its median, so its peak is the median exactly. The search
    // only lands near it, which prints differently when the median is a whole
    // number of its unit: the Uber/Lyft airbag band, 300K-1.2M since the
    // 2026-10-27 hub re-pin, read "Peak: 600.0K" against "Median: 600K".
    // Human curves take the median (the one branch). The second assert holds
    // the chosen peak at least as high as the search's result (for an ADS
    // curve it compares that result with itself). A tolerance on the search's
    // bracket instead would misfire: the density is flat to the last bit for
    // about 1e-8 sigma around the median, where the bracket drifts.
    const searched = Math.exp((a + b) / 2);
    c.peakX = c.est.k === null ? c.postMedian : searched;
    assert(Number.isFinite(c.peakX), "distribution chart: peak search failed", {helmer: c.helmer, i, a, b});
    assert(c.densityFn(c.peakX) >= c.densityFn(searched),
      "distribution chart: a human band's median is not its peak", {helmer: c.helmer, peak: c.peakX, searched});
    c.points = [...frameGrid.map(u => [u, c.densityFn(Math.exp(u))]), ...own.map((u, j) => [u, ownYs[j]])]
      .sort((p, q) => p[0] - q[0]);
    // The y scale covers every drawn sample and both markers (the refined
    // peak's density tops the grid's samples).
    yMax = Math.max(yMax, ...c.points.map(p => p[1]), c.densityFn(c.peakX), c.densityFn(c.postMedian));
  }
  yMax = yMax || 1; // no curves to scale against: default so the axes still draw
  // DENSITY_HEADROOM above the tallest curve, so its markers draw whole (the
  // scale topped out at the tallest sample, which put the Peak marker of the
  // tallest curve half above the plot in every state; audit #25).
  const mapY = y => mTop + pH * (1 - y / (yMax * DENSITY_HEADROOM));

  const axes = `<g aria-hidden="true">
    ${drawLogXTicks(xMin, xMax, mapX, fmtMiles, mTop, baseline, svgH - 16)}
    <line class="month-axis" x1="${mLeft}" y1="${mTop}" x2="${mLeft}" y2="${baseline}"></line>
    <line class="month-axis" x1="${mLeft}" y1="${baseline}" x2="${mLeft + pW}" y2="${baseline}"></line>
    <text class="month-label" x="18" y="${mTop + pH / 2}" transform="rotate(-90 18 ${mTop + pH / 2})" text-anchor="middle">Probability Density for True MPI</text>
  </g>`;

  // Curve fills (low opacity) and strokes — unified for all helmers
  const fills = curves.map(c => {
    const color = HELMER_COLORS[c.helmer];
    let d = `M ${mapX(Math.exp(c.points[0][0])).toFixed(2)} ${baseline.toFixed(2)}`;
    for (const [u, y] of c.points) {
      d += ` L ${mapX(Math.exp(u)).toFixed(2)} ${mapY(y).toFixed(2)}`;
    }
    d += ` L ${mapX(Math.exp(c.points[c.points.length - 1][0])).toFixed(2)} ${baseline.toFixed(2)} Z`;
    // k=0 curves carry no event data — they're just the Jeffreys prior shaped by VMT,
    // so two similar-mileage helmers coincide. Fade + dash them so they don't read as
    // a real overlap claim.
    return `<path d="${d}" style="fill:${color};opacity:${c.est.k === 0 ? 0.04 : 0.120}"></path>`;
  }).join("");

  const strokes = curves.map(c => {
    const d = c.points.map(([u, y], j) => `${j === 0 ? "M " : " L "}${mapX(Math.exp(u)).toFixed(2)} ${mapY(y).toFixed(2)}`).join("");
    // prior-only (k=0, no event data) and modeled-proxy human bands both dash
    const dash = c.est.k === 0 ? ";stroke-dasharray:6 4" : derivedBandDash(c.metric, c.helmer);
    return `<path d="${d}" style="${metricLineStyle(c.helmer)};fill:none${dash}"></path>`;
  }).join("");

  // Two markers per curve: the visual peak ("most likely") and the posterior median.
  // They coincide for well-determined curves and separate for skewed near-zero-data
  // ones (the gap = the skew). Tooltip says which point it is plus the other central
  // values: the other marker's, and the MLE (∞ at k=0). Until 2026-11-21 it
  // also gave the drawn curve's mean, which is infinite whenever a mixture
  // component has shape 1 or less: for an at-fault mixture that turned on
  // whether the 1e-12 trim of the fault weights (MIX_WEIGHT_FLOOR) kept the
  // K = 0 component, so Waymo's at-fault injuries read "mean ∞" in the default
  // window and "mean 15.7M" in full history (15.8M when the audit read it),
  // the model's mean being infinite in both (audit A35 of 2026-11-20; the
  // page's estimate is the median everywhere, and the human had the mean
  // dropped). No helmer name — the dot colour +
  // legend identify the curve. The markers draw after the clip-path group,
  // not inside it, so the frame never cuts one (a k=0 curve's markers sit on
  // the baseline); distributionExtent puts every peak and median inside the
  // frame, and that is asserted here.
  const infOr = v => Number.isFinite(v) ? fmtMiles(v) : "∞";
  // The markers, then (hitCircles) their tooltip targets over all of them.
  const glyphs = [], targets = [];
  for (const c of curves) {
    const color = HELMER_COLORS[c.helmer];
    const kLine = c.est.k !== null ? ` (${splur(c.est.k, "incident")})${countNoteLine(c.metric)}` : "";
    const ciLine = `${c.est.k !== null ? "95% CI" : "Range"}: ${fmtMiles(c.est.lo)} – ${fmtMiles(c.est.hi)}${kLine}`;
    const mle = c.est.k !== null ? c.est.median : NaN; // vmtBest/k, ∞ at k=0
    const tail = c.est.k !== null ? ` · MLE ${infOr(mle)}` : "";
    const dots = [
      ["Peak", c.peakX, `median ${fmtMiles(c.est.postMedian)}`],
      ["Median", c.est.postMedian, `peak ${fmtMiles(c.peakX)}`],
    ];
    const dotStyle = c.est.k === 0 ? `fill:none;stroke:${color}` : `fill:${color}`; // k=0: hollow (prior only)
    for (const [label, mx, other] of dots) {
      assert(mx >= xMin && mx <= xMax, "distribution marker outside the frame", {helmer: c.helmer, label, mx, xMin, xMax});
      const tip = `${label}: ${fmtMiles(mx)}${c.est.k !== null ? `\n${other}${tail}` : ""}\n${ciLine}`;
      const x = mapX(mx), y = mapY(c.densityFn(mx));
      glyphs.push(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="3.5" class="month-dot" style="${dotStyle}"></circle>`);
      targets.push({x, y, tip, name: seriesMarkName(c.helmer, tip)});
    }
  }
  const markers = glyphs.join("") + hitCircles(targets);

  // Title lives in the collapsible section header (#dist-heading), set by
  // renderWindowedViews, so it stays visible when the section is collapsed.
  return `
    ${helmerChipLegend(
      summaryRows.filter(r => monthHelmerEnabled[r.helmer]).map(r => r.helmer),
      new Set(summaryRows
        .filter(r => monthHelmerEnabled[r.helmer] && !curves.some(c => c.helmer === r.helmer))
        .map(r => r.helmer)),
    )}
    <svg class="month-svg" viewBox="0 0 ${svgW} ${svgH}" role="figure" aria-labelledby="dist-heading">
      <defs><clipPath id="dist-clip"><rect x="${mLeft}" y="${mTop}" width="${pW}" height="${pH}"></rect></clipPath></defs>
      ${axes}
      <g clip-path="url(#dist-clip)">
      ${fills}
      ${strokes}
      </g>
      ${markers}
    </svg>
  `;
}

// Density charts (the MPI distribution chart, the growth forecast) scale y
// to this multiple of the tallest drawn density, so the tallest curve peaks
// 1/21 of the plot's height (~11 units) below its top and the r=3.5
// markers on it (plus their 0.75 halo) stay inside the plot.
const DENSITY_HEADROOM = 1.05;
const DIST_FRAME_POINTS = 250; // the distribution chart's shared log grid
const DIST_CURVE_POINTS = 121; // each curve's own grid across its extent

// n points uniform on [lo, hi] (in ln x).
function logUniformGrid(lo, hi, n) {
  assert(lo < hi && n >= 2, "logUniformGrid: empty range", {lo, hi, n});
  return Array.from({length: n}, (_, i) => lo + (hi - lo) * i / (n - 1));
}

// --- Growth forecasts (GROWTH_FORECAST_DATE: Jan 1, 2028) -------------------
// [AI TEXT] A forward-looking forecast of how many vehicles each helmer will have
// in the service whose crashes this page counts (the operator modes whose
// miles are in each helmer's VMT denominator: data/slurp.py
// PUBLIC_SERVICE_OPERATOR_TYPES) on Jan 1, 2028, and (MILES_FORECAST and
// RIDES_FORECAST below) its cumulative miles and rides through Dec 31, 2027.
// These are EXTERNAL judgment forecasts, NOT derived from the NHTSA incident
// or VMT pipelines, re-authored 2026-10-29 when the forecast date moved from
// Jan 1, 2027 (the human's choice; the AGENTS.md ledger records the Jan-1-2027
// forecasts for scoring).
//
// Each helmer's distribution is a mixture of components {weight, parts}, the
// format of all three tables: each component the comonotonic sum of its
// parts (its p-quantile the sum of theirs, at every p), each part a two-piece
// log-normal band {best, lo, hi}. Only Tesla's scenario C has two parts
// (below); every other component has one, its band. (Until 2026-11-04 each
// component was one band {weight, best, lo, hi}, and until 2026-10-29 the
// fleet's were {median, sigma} log-normals, converted to symmetric bands per
// call.) A band's `best` is its mode, and lo and hi sit 1.6449 sigmas out on
// their own sides, so 10% of the band's mass lies outside [lo, hi], split
// between the two tails in proportion to the two sides' widths, not 5%
// apiece: 3.65-6.35% each in the parts below, 6.35% under lo and 3.65% over
// hi in the eyes-off miles band and the rides band, its multiple, and
// 4.0-6.0% in the others (until the sixth fix run's third review,
// 2026-11-05, this comment gave 4-6%, from before 2026-11-04, when the
// eyes-off band, its low side the widest, became a part of its own). Tesla's
// modes are three different futures, not one smooth ramp:
//   A: the slow robotaxi ramp continues;
//   B: Tesla scales its dedicated robotaxi service aggressively (Cybercab
//      deployment at hundreds to a thousand a week);
//   C: Tesla turns on eyes-off (operator-none) FSD for customer HW4 cars,
//      so a large fraction of privately owned HW4 Teslas count as ADS. Mode C
//      is a BROADER "fleet" than the robotaxi-service scope Waymo and Zoox are
//      counted under, so A+B (scope "robotaxi") and C (scope "hw4") are drawn
//      as two SEPARATE Tesla curves. Customer cars carrying riders in Tesla's
//      network (from ~Q2 2027, Q3-2026 call, Oct 21) count in C, as before.
//      C is Tesla's whole ADS service in that world: the robotaxi lane's own
//      mix, A or B at their relative weights (0.78 and 0.15 of 0.93), each
//      plus the customer cars' eyes-off driving (TESLA_EYES_OFF): one C
//      component per robotaxi scenario in every table (the human's
//      decisions, 2026-10-30 and 2026-11-03; from 2026-10-31 to 2026-11-03 C
//      carried A's robotaxi ramp alone), whose two parts are that scenario's
//      band and the eyes-off band, taken as moving together: C's p-quantile
//      is the scenario's p-quantile plus the eyes-off band's, at every p (the
//      human's decision, 2026-11-04, "Hold exactly"; teslaComponents). So
//      C's lane sits at or above the robotaxi lane at every percentile, the
//      rule of the human's decision of 2026-10-30: each C component's
//      quantiles sit above its scenario's, and the two lanes share the
//      scenarios' weights (fleet-forecast.qual.mjs reads it at every tenth of
//      a percentile, quals/forecast-sum.qual.mjs the sum). From 2026-11-03 to
//      2026-11-04 each C component was one two-piece band through its two
//      parts' summed edges, whose mode, the sum of the parts' modes, is not
//      the sum's, and whose low side is wider in ln x than its robotaxi
//      part's, so the drawn all-HW4 lane fell under the robotaxi lane below
//      about the 3rd percentile (miles 2.8%, rides 2.7%; the fleet only under
//      0.001%; with C on A alone, from 2026-10-31 to 2026-11-03, miles 2.9%
//      and rides 3.4% before the 2026-11-02 refit and 3.5% after it), and
//      printed, for Jan 1, 2028, fleet 50,200 [5,860, 324,000]
//      car-equivalents, miles 810M [87.1M, 6.06B] and rides 38.1M [8.78M,
//      176M], where the sum prints 48,400 [5,870, 319,000], 571M [84.7M,
//      5.22B] and 30.2M [8.37M, 155M].
// Tesla's robotaxi fleet is cars driving on a typical day, from miles (the
// human's choice, 2026-10-29; FLEET_HISTORY), so A and B are authored as daily
// robotaxi miles on the forecast date (TESLA_ROBOTAXI_SCENARIOS): the fleet
// forecast is those miles / TESLA_MILES_PER_CAR_DAY, and the miles forecast
// the cumulative along a constant-growth path to them (teslaCumulativeMiles).
// C's fleet is the same unit, car-equivalents (the human's choice,
// 2026-10-30): its ADS miles a day on the forecast date over
// TESLA_MILES_PER_CAR_DAY; until 2026-10-31 it counted distinct customer cars.
//
// Tesla's weights (A 0.78, B 0.15, C 0.07) are judgment since 2026-12-16 (the
// human: "drop the stale market presumably"), kept at their last fit's values
// when A and B were rebuilt on the December 2026 pace (below). That fit, of
// 2026-11-02 at the human's decision (open question 22(a)), matched Manifold's
// "Will Tesla have more autonomous vehicles providing ridehailing than Waymo
// on Dec 31 2027?" at 18.46% (0.184638; 9 bettors, last trade Oct 23, 2026;
// https://manifold.markets/HillaryClinton/will-tesla-have-more-autonomous-veh-qLuQQPP6Cy):
// the probability that Tesla's distinct cars (~1.3x its car-equivalents)
// exceed Waymo's end-2027 fleet (log-normal, median ~14k, sigma 0.45, from
// Manifold's "How many Waymo robotaxis at the end of 2027?", last trade Oct
// 30, 2026) was 0.041 under the old A and 0.641 under the old B, and C counted
// toward the market at ~0.8. Under the rebuilt bands it is 0.207 under A and
// 0.959 under B, so the forecast prices the market at 24.9% with B at weight
// 0: no weights fit a price set when Tesla drove about a fifth of its
// mid-December miles a day (79,669 a day in the week to Oct 18, against the
// 383,447 Tesla's counter states on Dec 15); a fit would have held A's
// central to about 700,000 a day, 1.8 times December's pace, with about 3% on
// B (computed 2026-12-16 by quals/tesla-forecast-inputs.qual.mjs's method of
// then). With the judgment weights the forecast puts about 36% on Tesla's
// distinct cars exceeding Waymo's end-2027 fleet. Until 2026-11-02 the
// weights were the fit of 2026-10-29 (A 0.79, B 0.14, at the market's 18.5%,
// with B's high at 60,000), and until 2026-10-29 A 0.71, B 0.24, C 0.05, fit
// to the Jan-2-2027 market. C = 0.07 is a judgment between the 2026 Level-3
// market (3.9%) and the any-maker "read a book while driving" market's 2027
// bucket (31%), discounted by Tesla's guidance (customer cars only inside its
// network, from ~Q2 2027) and its record on this promise (end-2025, then Q4
// 2026, now Q2 2027). Until 2026-12-16 this comment also checked the old
// bands against two markets (~0.74 on Tesla's cumulative miles reaching 100M
// before 2028, against 0.50 for "Before 2028" on Manifold's "When will
// vision-only level 4 self-driving be widely deployed?"); every edge of the
// rebuilt bands passes 100M, so that check no longer tells anything.
//
// Anchors (Dec 2026), for the bands rebuilt 2026-12-16: Tesla's counter at
// 383,447 no-monitor miles a day from Dec 15, about 2,130 car-equivalents
// (371,176 a day on Dec 23, TESLA_COUNTER_LATEST: flat since mid-December);
// Texas's registry of Dec 16, 2,295 Tesla Robotaxi LLC vehicles (1,561
// Cybercab, 734 Model Y; 573 Cybercabs on Nov 16 and 1,224 on Dec 4, so about
// 230 a week over the month and 200 a week since Dec 4, in batches, 337 of
// them on Dec 11, the Model Ys flat since mid-November; 2,128 Cybercabs on
// Dec 24, so about 310 a week since Dec 4;
// https://txmccs.txdmv.gov/truckstop/companies/81edcff1-8a6e-4ed0-be1f-60668515e223/automated-motor-vehicles);
// 589 Florida titles (Dec 10, a Robotaxi Log graphic shared on X, not checked
// at a registry); "over 1,000 Cybercabs in Texas" and eight cities, with Las
// Vegas, Jacksonville and Phoenix next (@Tesla, Dec 3); "Highway operations
// coming soon" (Musk on X, Dec 3); Cybercab capacity over 125,000 a year
// (Q3-2026 deck). Waymo about 4,500 across 15 markets (Axios, Dec 3, as
// corrected Dec 4).
// Anchors (Oct 2026), of the bands of 2026-10-29: Tesla 465 car-equivalents in October, as FLEET_HISTORY
// then had it (402 from 2026-11-17, on the camera estimate's miles, and 441
// since 2026-12-04, on the split of Tesla's counter miles),
// 1,080 registered in Texas (573 Cybercab, 507 Model Y; TxDMV, Oct 28),
// Cybercab capacity over 125,000 a year (Q3-2026 deck) with the line
// "outpacing our deployments" (Moravy, Oct 26), a Dallas Cybercab launch "next
// month" and 24/7 operation "over the rest of this year" (Q3-2026 call).
// Waymo ~4,700 (FLEET_HISTORY), "roughly 4,000" with plans for 8,000 by
// end-2026 and 20,000 by end-2027 (Semafor, Oct 19; Waymo declined to
// comment), ~5,100 Ojai imports on pace by end-2026 (MoffettNathanson via the
// NY Post, Oct 19), 1,259 registered in Texas (Oct 28). Zoox ~120
// (FLEET_HISTORY); 5-6 built a day (CEO, Aug 10), a 100-a-week target and a
// plant built for 10,000 a year (Jun 2026); NHTSA's operating authorization
// allows 600 at once, up to 1,000 on request (Oct 6); Las Vegas's
// 100-vehicle cap expired Sep 25.
//
// The weights for each helmer must sum to 1 (asserted in forecastLanes). The
// `scope` tag splits a helmer into separate drawn curves (see forecastLanes);
// untagged components (Waymo's two modes) stay a single curve.
//
// Tesla's robotaxi scenarios A and B as daily robotaxi miles on the forecast
// date, rebuilt 2026-12-16 from the December 2026 pace (the human: "yes to
// rebuilding tesla scenarios"; the bands of 2026-10-29, authored when Tesla
// ran about 110,000 miles a day, were A 504k [162k, 1.44M] and B 2.7M [0.9M,
// 7.2M], and on Dec 15 the robotaxi lane's 5th percentile, 943
// car-equivalents, lay under December's observed low edge, 1,203:
// fleet-forecast.qual.mjs's floor rule). A, a slow ramp: Cybercab additions
// fall well under December's ~200-230 a week (demand saturating in the
// launched metros, slow approvals in new ones, an incident), so Tesla's daily
// miles grow about 2.6 times through 2027: 1.0M a day, ~5,600 car-equivalents
// [340k, 0.89 of the Dec 15 pace: a pause or cutback that leaves the fleet a
// little under December's; 3.0M: December's additions held through 2027,
// ~16,700 car-equivalents]. B, an aggressive Cybercab scale-up: deployment
// rising to ~1,300 a week by late 2027 as production nears the line's
// capacity of over 125,000 a year and new metros and highways open: 7.2M a
// day, ~40,000 car-equivalents [2.7M: the ramp stalling near 400 a week, or
// utilization near 120 miles a car-day; 18M, ~100,000 car-equivalents: the
// line's capacity deployed through most of 2027]. On the path below, from
// 372,240 miles a day on Jan 1, 2027 (TESLA_PATH_START), A's low edge lies
// under the start (0.91 of it), so along it the miles a day fall; A's central
// is 2.69 times the start, and B's edges all lie above it (the page's
// growth-tesla-path entry says so of A's low edge, and
// quals/assumptions-list.qual.mjs holds that sentence to these constants).
const TESLA_MILES_PER_CAR_DAY = 180;
const TESLA_MILES_PER_CAR_DAY_RANGE = [120, 250];
const TESLA_ROBOTAXI_SCENARIOS = [
  { weight: 0.78, best: 1000000, lo: 340000,  hi: 3000000 },  // A: slow ramp
  { weight: 0.15, best: 7200000, lo: 2700000, hi: 18000000 }, // B: aggressive Cybercab scale-up
];
// Scenario C's eyes-off driving on customer HW4 cars, which C adds to each
// robotaxi scenario's own band, A's and B's, in all three tables, quantile by
// quantile (the comonotonic sum, teslaComponents; the human's decisions,
// 2026-10-30, 2026-11-03 and 2026-11-04; to A's alone until 2026-11-03, and
// edge by edge, one band through the summed edges, until 2026-11-04). ~1M US
// HW4 cars with paid FSD today and ~1.5M by end-2027
// (1.74M FSD subscriptions and purchases worldwide, HW3 included; Q3-2026
// deck): 400k cars eyes-off on the forecast date [60k; 2.0M, more than the
// ~1.5M with paid FSD by end-2027, which needs eyes-off on HW4 cars without
// paid FSD too], from a launch anywhere in Apr-Dec 2027, at 25 eyes-off
// miles a car-day [15, 30]: 10M miles a day [0.9M, 60M].
// The 25 is Tesla's latest FSD (Supervised) miles per active FSD car-day,
// sourced at the human's decision (open question 22(b), 2026-11-02; ~16 until
// then, an estimate with no source). Tesla's Q3-2026 Update (Oct 21, 2026)
// charts "Cumulative Miles Driven with FSD (Supervised)" (p. 8;
// vector-extracted, 11.818B at the end of June 2026 and 15.493B at the end of
// September; from June 2025 on, month by month, within 0.04B of the Q2-2026
// Update's own chart) and counts "Active FSD Subscriptions" (p. 5: 1.48M at
// Q2's end, 1.74M at Q3's; the "metric includes both upfront payment and
// monthly subscriptions and excludes free trials"). Q3's 3.675B miles over its
// 92 days and the quarter's mean count, 1.61M, give 24.8 miles a car-day; the
// quarters before give 12.9 (Q3 2025), 16.1, 17.0 and 21.4 (Q2 2026), on the
// counts of 0.95M (the Q2-2026 Update's, at Q2 2025's end), 1.04M, 1.10M and
// 1.28M. As a rate per car it runs high: the miles include free trials, which
// the count leaves out, and both are worldwide and include HW3 cars. lo 15,
// near late 2025's rate (16.1 in Q4), allows an eyes-off domain narrower than
// today's supervised use; hi 30, a little over what an average US Tesla is
// driven, ~27 miles a day (Tesla's FSD safety page, captured Oct 23, 2026: the
// US fleet's "size (over three million U.S. vehicles)" and "activity (over 30
// billion miles annually in the U.S.)"), since a car's eyes-off miles cannot
// exceed its miles, though the cars on FSD are driven more than the average.
// Through Dec 31, 2027 they drive ~750M eyes-off miles [20M, 6B], and
// Tesla-Network rides carry ~10% of those miles at ~6 miles a ride (12.5M
// [0.33M, 100M]). The research of 2026-10-29 paired its ~600M [~20M, ~6B]
// with 400k eyes-off cars at 20 miles a car-day over a ~75-day ramp of
// December-2027 rates; at Tesla's 25 the same ramp gives 750M (the human's
// decision, 2026-11-03, open question 30), and the 20M and 6B edges, at 15
// and 30 a car-day, stay (quals/tesla-forecast-inputs.qual.mjs re-derives
// each edge from the cars and miles a car-day). From 2026-11-02 to 2026-11-03
// the 600M stood beside the 25, read then as derived at ~16 a car-day.
const TESLA_EYES_OFF = {
  weight: 0.07,
  cars: { best: 400000, lo: 60000, hi: 2000000 },               // eyes-off on the forecast date
  milesPerCarDay: { best: 25, lo: 15, hi: 30 },                 // each one's eyes-off miles a day
  cumulative: { best: 750000000, lo: 20000000, hi: 6000000000 }, // through the day before
  ridesPerMile: 0.1 / 6,                                         // Tesla-Network rides
};
// Two {best, lo, hi} bands multiplied edge by edge (scenario C's eyes-off
// cars and their miles a car-day, taken as moving together): C's eyes-off
// miles a day on the forecast date.
function productBands(a, b) {
  return { best: a.best * b.best, lo: a.lo * b.lo, hi: a.hi * b.hi };
}
// A band of ADS miles a day on the forecast date as car-equivalents, each
// edge over TESLA_MILES_PER_CAR_DAY: the unit of Tesla's fleet line.
function carEquivalents(band) {
  return { best: band.best / TESLA_MILES_PER_CAR_DAY, lo: band.lo / TESLA_MILES_PER_CAR_DAY, hi: band.hi / TESLA_MILES_PER_CAR_DAY };
}
// Tesla's components in a forecast table, from robotaxiBand, each robotaxi
// scenario's band in the table's unit, and eyesOff, the eyes-off band in it:
// A and B (scope "robotaxi"), each of one part, its band; and C (scope
// "hw4"), one component per robotaxi scenario at TESLA_EYES_OFF.weight times
// its share of the robotaxi weights, whose parts are the scenario's band and
// the eyes-off band, so its p-quantile is theirs summed and C's lane holds
// the robotaxi lane's own A/B mix.
function teslaComponents(robotaxiBand, eyesOff) {
  const robotaxiWeight = TESLA_ROBOTAXI_SCENARIOS.reduce((s, r) => s + r.weight, 0);
  const bands = TESLA_ROBOTAXI_SCENARIOS.map(s => robotaxiBand(s));
  return [
    ...TESLA_ROBOTAXI_SCENARIOS.map((s, i) => ({ weight: s.weight, parts: [bands[i]], scope: "robotaxi" })),
    ...TESLA_ROBOTAXI_SCENARIOS.map((s, i) => ({ weight: TESLA_EYES_OFF.weight * s.weight / robotaxiWeight,
      parts: [bands[i], eyesOff], scope: "hw4" })),
  ];
}
// The path's start (the human's choice, 2026-10-30: "start at Oct's exit
// rate"): the day after data/vmt.csv's newest Tesla month, at that month's
// late-month rate, so the cumulative takes no step at the month boundary.
// On Jan 1, 2027, the start is December's projected cumulative and the
// rate held through Dec 31: the pace Tesla's newest reading of its counter
// states (TESLA_COUNTER_LATEST, Dec 23, 2026, the average of the week before
// it; until 2026-12-24 the Dec 15 reading's, 383,447, and until 2026-12-15 the
// Dec 2 base's own) and December's 33,000 monitor-aboard miles over 31 days.
// Previously Dec 1, 2026, at late November's rate. Tesla's page ends at Oct 18, so
// November's no-monitor miles are its part of the miles Tesla's counter
// added from Oct 18 to Dec 2, split by day (data/README.md, Ghost months;
// quals/tesla-camera-miles.qual.mjs): 5,190,000 for Nov 1-29, so Nov 30, the
// month's last day, ran at the teslanomonitor 2026-11 row's 5,426,000 less
// those, 236,000 (Austin 99,507 at its camera week's rate, the other
// cities 136,599 on their straight line; Tesla's counter runs at 232,122 a day from
// Dec 2). The monitor-aboard remainder adds its November average (the tesla
// row's 5,459,000 less the teslanomonitor row's, over 30 days): 237,100 a
// day in all. The cumulative is the tesla row's through Nov 30 (12,163,000).
// growth-ghost-month.qual.mjs checks all three against data/vmt.csv's newest
// Tesla rows. Until 2026-12-04, when Tesla's counter replaced the camera
// estimate of every city's miles, the start was 131,225 a day on 9,848,000,
// the week of Nov 23's camera rate held for Nov 30 (3,330,000 no-monitor
// miles); until the camera
// table saved on 2026-12-04 the start was 111,100 a day on 9,687,000, the
// week of Nov 16's rate held from Nov 23 (3,169,000 no-monitor miles); until
// the camera table saved on 2026-11-23 it was 117,033 a day on 9,776,000, the
// week of Nov 9's rate held from Nov 16 (3,258,000 no-monitor miles). Until
// 2026-11-17 the start was Nov 1, 2026, at 107,347 a day on 6,835,000: the
// October rows of before the camera estimate, whose projection of Oct 19-31
// grew 21.4% a week. From 2026-10-29 to 2026-10-31 the path started at
// October's typical day (2,594,000 / 31, mid-October), so on Nov 1 every
// scenario edge ran 8-20% under the late-October rate.
const TESLA_COUNTER_PACE = 232122; // miles per day in Tesla's counter from Dec 2, 2026
// Tesla's newest reading of its counter (quals/tesla-camera-miles.qual.mjs
// READINGS, rule 9): since Dec 14-15, 2026 the pages' script reads the
// counter from an API, and the Wayback Machine's capture of its response of
// Dec 23, 20:10 UTC gives the miles at the hour it names and the pace it
// states from then (milesPerMs, here a day), the average of the seven days
// before it (that qual compares readings a week apart).
const TESLA_COUNTER_LATEST = {hour: "2026-12-23T17:00:00Z", miles: 17577351.847,
  pace: 0.004296012771164023 * 86400000};
// Whole car-equivalents at that reading's fixed pace, allowing only
// utilization to vary (until 2026-12-15 at the Dec 2 base's pace).
const TESLA_COUNTER_CARS = {
  lo: Math.ceil(TESLA_COUNTER_LATEST.pace / TESLA_MILES_PER_CAR_DAY_RANGE[1]),
  best: Math.round(TESLA_COUNTER_LATEST.pace / TESLA_MILES_PER_CAR_DAY),
  hi: Math.floor(TESLA_COUNTER_LATEST.pace / TESLA_MILES_PER_CAR_DAY_RANGE[0]),
};
const TESLA_PATH_START = {day: "2027-01-01", cumulative: 23154000,
  milesPerDay: TESLA_COUNTER_LATEST.pace + 33000 / 31};
// Tesla's cumulative robotaxi miles through the day before the forecast date
// for a band of daily miles on the forecast date, edge by edge: each edge's
// path grows its daily miles at a constant rate from the start's, on its day,
// to the edge's on the forecast date, so its cumulative is the start's plus
// the days times the logarithmic mean of the two rates. (The research of
// 2026-10-29 also tried a front-loaded path, the Q4-2026 surge then slower
// growth, which gave A's central ~25% more miles than the path from
// mid-October's typical day then in use.)
function teslaCumulativeMiles(band) {
  const T = (Date.parse(GROWTH_FORECAST_DATE) - Date.parse(TESLA_PATH_START.day)) / 86400000;
  const m0 = TESLA_PATH_START.milesPerDay;
  const cumulative = milesPerDay => {
    assert(milesPerDay !== m0, "teslaCumulativeMiles: the path's daily miles must change", {milesPerDay});
    return TESLA_PATH_START.cumulative + T * (milesPerDay - m0) / Math.log(milesPerDay / m0);
  };
  return { best: cumulative(band.best), lo: cumulative(band.lo), hi: cumulative(band.hi) };
}
const FLEET_FORECAST = [
  // Every Tesla scenario's fleet is its ADS miles a day on the forecast date
  // over TESLA_MILES_PER_CAR_DAY: car-equivalents, the unit of Tesla's line.
  // C sums each robotaxi scenario's daily miles and the eyes-off daily miles
  // (TESLA_EYES_OFF), quantile by quantile, one component per scenario at
  // its share of the robotaxi weights (teslaComponents), so C's lane holds
  // the robotaxi lane's own A/B mix.
  { helmer: "Tesla", components: teslaComponents(carEquivalents,
    carEquivalents(productBands(TESLA_EYES_OFF.cars, TESLA_EYES_OFF.milesPerCarDay))) },
  { helmer: "Waymo", components: [
    // Base: 7,000 on Jan 1, 2027 (Waymo's count of Dec 22, 2026,
    // FLEET_HISTORY), then ~500 a month in 2027 (above 2026's ~330 a month,
    // 3,067 to 7,000) on continued Ojai imports and the Ioniq 5. Low: imports
    // stopped (Senate bill S.4429) or demand stalls, the fleet of Dec 22 held.
    // High: ~875 a month. Until 2026-12-24 the same monthly paces ran from an
    // assumed ~5,500: 11,500 [7,000, 16,000].
    { weight: 0.78, parts: [{ best: 13000, lo: 7000, hi: 17500 }] },
    // Plan: toward Semafor's 20,000 by end-2027 (its 8,000 by end-2026 was
    // 7,000 on Dec 22); drawn as the base mode's upper tail, not a second peak
    // (fleet-forecast.qual.mjs).
    { weight: 0.22, parts: [{ best: 17000, lo: 12000, hi: 27000 }] },
  ] },
  { helmer: "Zoox", components: [
    // ~120 in October 2026 plus ~20 a month in 2027 (2.5x 2026's ~8): Las Vegas
    // past its cap, Los Angeles via Uber, Austin and Miami going public.
    // Production is not the limit; NHTSA's 1,000 at once bounds the high end,
    // and the low end is a pause holding the fleet near today's.
    { weight: 1, parts: [{ best: 400, lo: 150, hi: 1000 }] },
  ] },
];

// A helmer can be drawn as more than one curve ("lane"), split by its components'
// `scope` tag. Tesla splits into its two scopes (robotaxi vs the broader HW4-fleet
// scenario); Waymo/Zoox are a single untagged lane.
const HW4_COLOR = "#e08a2e"; // Tesla "all HW4 ADS" scope — distinct from robotaxi red
const FLEET_LANE_META = {
  robotaxi: {label: "Tesla robotaxi", color: HELMER_COLORS.Tesla},
  hw4:      {label: "Tesla all-HW4 ADS", color: HW4_COLOR, dashed: true, conditional: true},
};

function renormComponents(components) {
  const total = components.reduce((s, c) => s + c.weight, 0);
  assert(total > 0, "renormComponents: total weight must be positive", {total});
  return components.map(c => ({...c, weight: c.weight / total}));
}

// One lane per (helmer × scope), for any scenario-component forecast table
// (fleet, miles, rides). scenarioProb is the lane's share of its helmer's
// total mass, so Tesla's two lanes read A+B's and C's weights; each lane's
// components are renormalized to a proper density. `mainline` marks the apples-to-apples lane
// (Tesla's robotaxi lane, not the conditional HW4 one).
function forecastLanes(table) {
  const lanes = [];
  for (const entry of table) {
    const total = entry.components.reduce((s, c) => s + c.weight, 0);
    assert(Math.abs(total - 1) < 1e-9, "forecast weights must sum to 1",
      {helmer: entry.helmer, total});
    const byScope = new Map();
    for (const c of entry.components) {
      assert(Array.isArray(c.parts) && c.parts.length > 0, "a forecast component holds its parts, one band or more",
        {helmer: entry.helmer, component: c});
      const scope = c.scope ?? entry.helmer;
      if (!byScope.has(scope)) byScope.set(scope, []);
      byScope.get(scope).push(c);
    }
    for (const [scope, comps] of byScope) {
      const meta = FLEET_LANE_META[scope] ?? {label: entry.helmer, color: HELMER_COLORS[entry.helmer]};
      lanes.push({
        key: scope, historyHelmer: entry.helmer, mainline: meta.conditional !== true,
        scenarioProb: comps.reduce((s, c) => s + c.weight, 0) / total,
        label: meta.label, color: meta.color, dashed: meta.dashed === true,
        components: renormComponents(comps),
      });
    }
  }
  return lanes;
}

// A scenario group's probability as the legend and the scenario note print it.
function scenarioPct(prob) {
  return Math.round(prob * 100);
}
// A lane's legend chip carries its scenario share when it isn't the whole helmer.
function laneLegendLabel(lane) {
  return lane.scenarioProb < 0.999
    ? `${lane.label} (~${scenarioPct(lane.scenarioProb)}%)`
    : lane.label;
}

// Fleet curves via the shared band machinery, built per call so a corrupted
// FLEET_FORECAST still fails loudly at build time.
function fleetForecastCurves() {
  return bandForecastCurves(FLEET_FORECAST);
}

// The standard normal quantile function, the z at which the standard normal
// CDF reaches p, 0 < p < 1: algorithm AS 241 (M. J. Wichura, "The Percentage
// Points of the Normal Distribution", Applied Statistics 37, 1988), PPND16,
// accurate to about one part in 1e16 (quals/normal-quantile.qual.mjs checks
// its coefficients against the published ones, and its values against
// reference values; until 2026-11-04 the central denominator's last
// coefficient read 5226.495278852545925, where AS 241 prints
// 5226.4952788528545610). Three rational functions, each the ratio of
// two polynomials whose coefficients run from the constant term up: one for
// p within 0.425 of one half, in 0.180625 - (p - 1/2)^2, its numerator times
// p - 1/2; and two for the tails, for r = sqrt(-ln(min(p, 1 - p))) at most
// 5 and beyond, in r - 1.6 and r - 5, their sign that of p - 1/2. The gamma
// machinery's starting points (normalQuantApprox) keep their coarser
// approximation.
const NORMAL_QUANTILE = {
  central: {num: [3.387132872796366608, 133.14166789178437745, 1971.5909503065514427, 13731.693765509461125,
    45921.953931549871457, 67265.770927008700853, 33430.575583588128105, 2509.0809287301226727],
  den: [1, 42.313330701600911252, 687.1870074920579083, 5394.1960214247511077, 21213.794301586595867,
    39307.89580009271061, 28729.085735721942674, 5226.4952788528545610]},
  near: {from: 1.6, num: [1.42343711074968357734, 4.6303378461565452959, 5.7694972214606914055, 3.64784832476320460504,
    1.27045825245236838258, 0.24178072517745061177, 0.0227238449892691845833, 7.7454501427834140764e-4],
  den: [1, 2.05319162663775882187, 1.6763848301838038494, 0.68976733498510000455, 0.14810397642748007459,
    0.0151986665636164571966, 5.475938084995344946e-4, 1.05075007164441684324e-9]},
  far: {from: 5, num: [6.6579046435011037772, 5.4637849111641143699, 1.7848265399172913358, 0.29656057182850489123,
    0.026532189526576123093, 0.0012426609473880784386, 2.71155556874348757815e-5, 2.01033439929228813265e-7],
  den: [1, 0.59983220655588793769, 0.13692988092273580531, 0.0148753612908506148525, 7.868691311456132591e-4,
    1.8463183175100546818e-5, 1.4215117583164458887e-7, 2.04426310338993978564e-15]},
};
// A polynomial at x, its coefficients from the constant term up (Horner).
function polynomialAt(coefficients, x) {
  let sum = 0;
  for (let i = coefficients.length - 1; i >= 0; i--) sum = sum * x + coefficients[i];
  return sum;
}
function normalQuantile(p) {
  assert(p > 0 && p < 1, "normalQuantile: need 0 < p < 1", {p});
  const q = p - 0.5;
  if (Math.abs(q) <= 0.425) {
    const r = 0.180625 - q * q;
    return q * polynomialAt(NORMAL_QUANTILE.central.num, r) / polynomialAt(NORMAL_QUANTILE.central.den, r);
  }
  const r = Math.sqrt(-Math.log(Math.min(p, 1 - p)));
  const tail = r <= 5 ? NORMAL_QUANTILE.near : NORMAL_QUANTILE.far;
  return Math.sign(q) * polynomialAt(tail.num, r - tail.from) / polynomialAt(tail.den, r - tail.from);
}

// Two-piece log-normal: in ln x a normal with its mode at ln `best` and one
// sigma on each side, set so lo and hi sit 1.6449 of their side's sigmas out.
// Lets every forecast table's bands (fleet, miles, rides), given only as
// {best, lo, hi}, asymmetric for Tesla, be honest, normalized, single-peaked
// densities.
function splitLogNormalSigmas(best, lo, hi) {
  assert(lo <= best && best <= hi && lo > 0, "splitLogNormal: need 0 < lo <= best <= hi", {best, lo, hi});
  const mu = Math.log(best);
  return [Math.max((mu - Math.log(lo)) / 1.6449, 1e-6),
          Math.max((Math.log(hi) - mu) / 1.6449, 1e-6)];
}
// A two-piece band's shape in ln x: its mode mu and its two sides' sigmas.
function bandShape(band) {
  const [sLo, sHi] = splitLogNormalSigmas(band.best, band.lo, band.hi);
  return {mu: Math.log(band.best), sLo, sHi};
}
// A two-piece band, by its shape, at the quantile level whose lower and
// upper tail probabilities are p and q = 1 - p (both given, so that either
// tail keeps its precision): its quantile there as u = ln x, and its density
// over ln x there, g. Below the mode (mass sLo / (sLo + sHi)) its CDF is
// 2 sLo / (sLo + sHi) times the normal CDF of z = (u - mu) / sLo; above it,
// 1 less 2 sHi / (sLo + sHi) times the normal CDF of -z, z = (u - mu) / sHi.
function shapeAtLevel({mu, sLo, sHi}, p, q) {
  const lower = p * (sLo + sHi) < sLo;
  const z = lower ? normalQuantile(p * (sLo + sHi) / (2 * sLo)) : -normalQuantile(q * (sLo + sHi) / (2 * sHi));
  return {u: mu + z * (lower ? sLo : sHi), g: 2 / (Math.sqrt(2 * Math.PI) * (sLo + sHi)) * Math.exp(-0.5 * z * z)};
}
// The comonotonic sum of some parts, by their shapes, at the quantile level
// of log-odds L (the level's p = 1 / (1 + e^-L), q = 1 - p): its quantile
// there, the sum x of the parts' quantiles x_i, as u = ln x, and its density
// over ln x there, g = 1 / the sum of (x_i / x) / g_i (since x's change with
// the level, dx/dp, is the sum of the x_i / g_i, g_i each part's density over
// ln x at the level), with p, q and L. For L in [-700, 700] each share
// x_i / x is at most 1 and each 1 / g_i at most about 2.7e302 times its
// part's sLo + sHi (1e303 for today's widest part), so the sum cannot
// overflow and g is positive. Until the sixth fix run's second review
// (2026-11-05) g was x / the sum of x_i / g_i, whose terms overflowed far
// out in the upper tail, g then 0: from L of about 647 (q about 7e-282) for
// the miles scenario-C components, and from L of 674 to 698 for the one-part
// components.
function sumAtLevel(shapes, L) {
  const p = 1 / (1 + Math.exp(-L)), q = 1 / (1 + Math.exp(L));
  const parts = shapes.map(shape => shapeAtLevel(shape, p, q));
  const xs = parts.map(part => Math.exp(part.u));
  let x = 0, spread = 0;
  for (const xi of xs) x += xi;
  parts.forEach((part, i) => { spread += xs[i] / x / part.g; });
  return {u: Math.log(x), g: 1 / spread, p, q, L};
}
// The point where an increasing function reaches `target`, from a start t
// inside a bracket [lo, hi]: Newton's method kept to the bracket of points
// known to lie below and above the solution, as in Numerical Recipes' rtsafe
// (a Newton step that would leave the bracket, or that is not under half the
// move before last, gives way to bisecting the bracket, so every Newton move
// taken is under half the move before last, and every bisection halves the
// bracket), done when the step or the bracket is within 1e-12 of t's scale.
// at(t) gives the function's value and slope at t, with anything else its
// caller wants; this returns at's result where it stops. A bracket that does
// not hold the solution stops it at the bracket's end nearest the solution,
// and an infinite slope (a zero step) where it occurs, away from the target
// (neither caller's function has one since 2026-11-05): each caller asserts
// what it reached (until the sixth fix run's first review, 2026-11-04,
// neither did; quals/forecast-solve.qual.mjs checks that both asserts fire).
function solveIncreasing(at, target, lo, hi, t) {
  let last = hi - lo, beforeLast = hi - lo;
  for (let i = 0; i < 200; i++) {
    const a = at(t);
    const step = (a.value - target) / a.slope;
    if (step > 0) hi = t; else lo = t;
    const tolerance = 1e-12 * (1 + Math.abs(t));
    if (Math.abs(step) <= tolerance || hi - lo <= tolerance) return a;
    const newton = t - step;
    const next = newton > lo && newton < hi && Math.abs(step) < beforeLast / 2 ? newton : (lo + hi) / 2;
    beforeLast = last;
    last = Math.abs(next - t);
    t = next;
  }
  return fail("solveIncreasing: no solution within 200 steps", {target, lo, hi, t});
}
// A forecast component, the comonotonic sum of its parts, at ln x = u: the
// level at which its quantile is x (its CDF at x is that level's p, and its
// upper tail q) and its density over ln x there (g), solving for the level's
// log-odds L in [-700, 700] (p or q down to e^-700, about 1e-304), where the
// quantile's slope in L is p q / g. The density is positive and finite at
// every L in the range (sumAtLevel), so the solve stops away from x only at
// an end of the range, x beyond the component's quantile there (about 37
// sigmas from its parts' modes), where no figure drawn or printed can tell
// the tail from the true one: it then reports that end's p and q, the smaller
// e^-700 (about 1e-304), above the true tail (bandMixtureQuantiles gives what
// that does to a lane's CDF). Asserted: the solve reaches ln x within 1e-8 of
// its scale, or it stops within 1e-9 (relative) of an end of the range with x
// beyond the quantile there, on that end's side (until the sixth fix run's
// third review, 2026-11-05, no qual read the side test at the high end, nor
// either tolerance; quals/forecast-solve.qual.mjs). Until the sixth fix run's
// second review (2026-11-05) the density underflowed to 0 far out in the
// upper tail, and the solve stopped there, away from x, where q was under
// about 1e-281 (7.1e-282 at worst on the tables of 2026-11-04, the miles
// scenario-C components; this comment said 1e-284, from a probe of seven
// points), while the assert passed any stop where p or q was under 1e-280:
// with the eyes-off miles band's high edge at 7.5B for 6B a correct density
// threw, and a solve stopped at the range's wrong end passed.
function componentAt(c, u) {
  const shapes = c.parts.map(bandShape), end = 700;
  const at = solveIncreasing(L => {
    const sum = sumAtLevel(shapes, L);
    return {...sum, value: sum.u, slope: sum.p * sum.q / sum.g};
  }, u, -end, end, 0);
  assert(Math.abs(at.u - u) <= 1e-8 * (1 + Math.abs(u))
    || (end - Math.abs(at.L) <= 1e-9 * end && Math.sign(u - at.u) === Math.sign(at.L)),
    "componentAt: the solve must reach ln x, or stop at an end of its level range with x beyond the quantile there",
    {u, reached: at.u, L: at.L, p: at.p, q: at.q, g: at.g, parts: c.parts});
  return at;
}

// Mixture of comonotonic sums of two-piece log-normals: the single density
// behind every forecast curve (until 2026-11-04 of two-piece log-normals
// alone, and until 2026-10-29 the fleet's {median, sigma} components were
// converted to symmetric bands first). Each scenario component is a
// {weight, parts} sum of {best, lo, hi} bands, the same banding idiom as
// every other miles/rides figure. A band's `best` is its MODE, so displayed
// medians and CIs are always computed from the components' CDFs
// (bandMixtureQuantiles), never read off the parameters. The density, over
// ln x, at x: its components' densities there, weighted.
function bandMixtureLogDensity(components, x) {
  const u = Math.log(x);
  let d = 0;
  for (const c of components) d += c.weight * componentAt(c, u).g;
  return d;
}
// The mixture's quantile at each level in ps: the root, in ln x, of its CDF's
// log-odds less the level's, its CDF's log-odds being ln(P / Q) for P its
// components' CDFs, weighted, and Q their upper tails, weighted (each
// component's p and q from its level's log-odds, so that both tails keep
// their precision). The root lies between the smallest and the largest of its
// components' own quantiles at that level (at the smallest every component's
// CDF is at or below the level, so the mixture's is too, and at the largest
// at or above it); for a mixture of one component, its own quantile. The
// solve stops when its step, or its bracket, in ln x is within 1e-12 of
// ln x's scale, 1 + |ln x| (solveIncreasing), so it leaves the log-odds
// within about that step times their slope in ln x, g / P + g / Q (g the
// components' densities over ln x, weighted), plus the error componentAt's
// own solves leave in P and Q: their levels within 1e-12 of their scale, up
// to about 7e-10 in the log-odds at the ends of their range. On today's
// tables the most a sweep found is 6.8e-11 from 0.001 to 0.999 and 7.1e-10
// from 1e-300 to 1 - 1e-15 (sweeps of 9,981 to 20,001 levels and of 4,401 to
// 13,001, the sixth fix run's third review, 2026-11-05; its second gave 6e-11
// and 3e-10, the most it found at 1,010 levels, as bounds). Asserted: the
// log-odds at the quantile found within 1e-8 of the level's, plus what a step
// of 1e-11 of ln x's scale (ten times the solve's) moves them, with the slope
// finite. The 1e-8 holds componentAt's error, which in a far tail can exceed
// what the step moves the log-odds (an assert on the step alone threw on
// correct quantiles of a wide band whose far quantiles pass near x = 1); the
// step term holds a steep CDF's, such as a point band's (its sigmas floored
// at 1e-6) beside a wide one, whose log-odds the solve's precision in ln x
// leaves off by up to about their slope times 1e-12 of ln x's scale, a bound
// with no fixed size, since the slope grows without limit as a band narrows
// (on quals/forecast-solve.qual.mjs's three steep made-up mixtures, at 999
// levels from 0.001 to 0.999, up to 1.6e-5; up to 2.1e-5 on other point-band
// mixtures, the sixth fix run's fourth review, 2026-11-05; until the third
// review the assert read the 1e-8 alone, and threw on such correct
// quantiles; quals/forecast-solve.qual.mjs reads both). Until 2026-11-07
// this comment gave the 1.6e-5 as the most the solve leaves off. The CDF is
// componentAt's: a component whose quantile at its
// level range's low end lies above x reports that end's p, e^-700 (about
// 1e-304), above its true one, so below about 1e-296 a lane's CDF, and its
// quantiles there, are good only to that floor times the component's weight,
// relative to the level: 8.3e-5 at 1e-300 on today's tables (by mpmath),
// where the page asks only 0.05, 0.5 and 0.95.
// Until the sixth fix run's second review (2026-11-05) the solve was on P
// itself, which near 1 resolves only about 1e-16, so past about 1 - 1e-8 its
// assert (P within 1e-8 of the level's smaller tail) threw on correct
// quantiles and passed inaccurate ones (off by up to 3.7% at 1 - 1e-15),
// though the page asks only 0.05, 0.5 and 0.95. Until 2026-11-04 the
// quantiles came from the density integrated on a grid of 6,000 points in
// ln x, to within about 4e-6 of the exact ones.
function bandMixtureQuantiles(components, ps) {
  return ps.map(level => {
    const target = Math.log(level / (1 - level));
    const own = components.map(c => sumAtLevel(c.parts.map(bandShape), target).u);
    const lo = Math.min(...own), hi = Math.max(...own);
    const root = solveIncreasing(u => {
      let P = 0, Q = 0, g = 0;
      for (const c of components) {
        const at = componentAt(c, u);
        P += c.weight * at.p;
        Q += c.weight * at.q;
        g += c.weight * at.g;
      }
      return {u, value: Math.log(P) - Math.log(Q), slope: g / P + g / Q, P, Q};
    }, target, lo, hi, (lo + hi) / 2);
    const bound = 1e-8 + root.slope * 1e-11 * (1 + Math.abs(root.u));
    assert(Math.abs(root.value - target) <= bound && Number.isFinite(bound),
      "bandMixtureQuantiles: the mixture's CDF at its quantile must be the level",
      {level, target, logOdds: root.value, slope: root.slope, bound, cdf: root.P, tail: root.Q, u: root.u, lo, hi});
    return Math.exp(root.u);
  });
}

// Plottable curves for a band-component forecast table (fleet, miles, rides):
// one per lane (Tesla splits into robotaxi + HW4). Each lane's probe extent
// [xMin, xMax] runs from a third of its components' smallest summed low edge
// (the sum of a component's parts' lo) to three times their largest summed
// high edge.
function bandForecastCurves(table) {
  return forecastLanes(table).map(lane => {
    let xMin = Infinity, xMax = 0;
    for (const c of lane.components) {
      xMin = Math.min(xMin, c.parts.reduce((s, b) => s + b.lo, 0) / 3);
      xMax = Math.max(xMax, c.parts.reduce((s, b) => s + b.hi, 0) * 3);
    }
    const [lo90, median, hi90] = bandMixtureQuantiles(lane.components, [0.05, 0.5, 0.95]);
    return {
      ...lane, legendLabel: laneLegendLabel(lane),
      densityFn: x => bandMixtureLogDensity(lane.components, x),
      xMin, xMax, lo90, median, hi90,
    };
  });
}

// The distribution ("final") chart follows the same toggle as the trajectory.
// All three metrics are scenario mixtures with the same Tesla scope split.
function fleetDistributionCurves(metricKey) {
  if (metricKey === "fleet") return fleetForecastCurves();
  return bandForecastCurves(metricKey === "miles" ? MILES_FORECAST : RIDES_FORECAST);
}

// Legend for the fleet charts: one chip per drawn curve (helmers + Tesla's two
// scopes), keyed on each curve's own colour + label. Can't reuse helmerChipLegend,
// which is keyed on the global helmer list.
function fleetCurveLegend(curves) {
  return `
    <div class="month-legend">
      ${curves.map(c => `
      <span class="month-legend-item">
        <span class="month-chip" style="background:${c.color}"></span>${c.legendLabel}
      </span>`).join("")}
    </div>`;
}

function renderFleetForecastChart() {
  const spec = growthMetricSpec(selectedGrowthMetric);
  const curves = fleetDistributionCurves(selectedGrowthMetric);
  // Frame the axis on the curves' own 90% intervals (a little margin past each
  // edge) rather than distributionExtent's visible-peak band: Tesla's broad
  // high-vehicle "HW4 fleet" mode carries real mass but little peak height, so a
  // peak-height floor would clip it off — we want it on screen.
  const xMin = Math.min(...curves.map(c => c.lo90)) / 1.6;
  const xMax = Math.max(...curves.map(c => c.hi90)) * 1.6;
  assert(xMin < xMax, "fleet forecast chart: degenerate x range", {xMin, xMax});

  const nPts = 250;
  const logMin = Math.log(xMin), logMax = Math.log(xMax);
  const logStep = (logMax - logMin) / (nPts - 1);
  const xs = [];
  for (let i = 0; i < nPts; i++) xs.push(Math.exp(logMin + logStep * i));

  // The y scale covers every sample and every median marker (a marker near
  // its curve's peak can sit above the grid's samples), with DENSITY_HEADROOM.
  let yMax = 0;
  for (const c of curves) {
    c.ys = xs.map(x => c.densityFn(x));
    yMax = Math.max(yMax, ...c.ys, c.densityFn(c.median));
  }
  assert(yMax > 0, "fleet forecast chart: all densities zero", {yMax});

  const svgW = chartViewW, svgH = 280;
  const mLeft = 68, mTop = 14, mBot = 48;
  const mRight = axisRightMargin(xMin, xMax, spec.fmt, mLeft, svgW);
  const pW = svgW - mLeft - mRight;
  const pH = svgH - mTop - mBot;
  const baseline = mTop + pH;
  const mapX = x => mLeft + (Math.log(x) - logMin) / (logMax - logMin) * pW;
  const mapY = y => mTop + pH * (1 - y / (yMax * DENSITY_HEADROOM));

  const [fy, fm, fd] = GROWTH_FORECAST_DATE.split("-").map(Number);
  const yTitle = `Probability density for ${fy} ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[fm - 1]} ${fd}`;
  const axes = `<g aria-hidden="true">
    ${drawLogXTicks(xMin, xMax, mapX, spec.fmt, mTop, baseline, baseline + 16)}
    <line class="month-axis" x1="${mLeft}" y1="${mTop}" x2="${mLeft}" y2="${baseline}"></line>
    <line class="month-axis" x1="${mLeft}" y1="${baseline}" x2="${mLeft + pW}" y2="${baseline}"></line>
    <text class="month-label" x="18" y="${mTop + pH / 2}" transform="rotate(-90 18 ${mTop + pH / 2})" text-anchor="middle">${yTitle}</text>
    <text class="month-tick" x="${mLeft + pW / 2}" y="${svgH - 9}" text-anchor="middle">${spec.yLabel}</text>
  </g>`;

  const fills = curves.map(c => {
    let d = `M ${mapX(xs[0]).toFixed(2)} ${baseline.toFixed(2)}`;
    for (let i = 0; i < nPts; i++) d += ` L ${mapX(xs[i]).toFixed(2)} ${mapY(c.ys[i]).toFixed(2)}`;
    d += ` L ${mapX(xs[nPts - 1]).toFixed(2)} ${baseline.toFixed(2)} Z`;
    return `<path d="${d}" style="fill:${c.color};opacity:${c.dashed ? 0.06 : 0.120}"></path>`;
  }).join("");

  const strokes = curves.map(c => {
    let d = "";
    for (let i = 0; i < nPts; i++) d += `${i === 0 ? "M " : " L "}${mapX(xs[i]).toFixed(2)} ${mapY(c.ys[i]).toFixed(2)}`;
    return `<path d="${d}" style="stroke:${c.color};stroke-width:2;fill:none${c.dashed ? ";stroke-dasharray:6 4" : ""}"></path>`;
  }).join("");

  // Markers draw after the clip-path group, so the frame never cuts one
  // (the tallest curve's median marker lost its top until 2026-10-03; audit
  // #25). Each median lies inside the frame, which spans every curve's 90%
  // interval.
  // The markers, then (hitCircles) their tooltip targets over them.
  const marks = curves.map(c => {
    assert(c.median >= xMin && c.median <= xMax, "fleet forecast marker outside the frame", {label: c.legendLabel, median: c.median, xMin, xMax});
    const tip = `${c.legendLabel}\n${forecastQuantilesText(spec, c.median, c.lo90, c.hi90)}`;
    return {x: mapX(c.median), y: mapY(c.densityFn(c.median)), color: c.color, tip, name: tip};
  });
  const markers = marks.map(m => `<circle cx="${m.x.toFixed(2)}" cy="${m.y.toFixed(2)}" r="3.5" class="month-dot" style="fill:${m.color}"></circle>`).join("")
    + hitCircles(marks);

  return `
    ${fleetCurveLegend(curves)}
    <svg class="month-svg" viewBox="0 0 ${svgW} ${svgH}" role="figure" aria-label="${escAttr(`${yTitle} ${spec.yLabel}`)}">
      <defs><clipPath id="fleet-clip"><rect x="${mLeft}" y="${mTop}" width="${pW}" height="${pH}"></rect></clipPath></defs>
      ${axes}
      <g clip-path="url(#fleet-clip)">
      ${fills}
      ${strokes}
      </g>
      ${markers}
    </svg>
  `;
}

// --- Fleet-size trajectory (history + extrapolation) -------------------------
// [AI TEXT] Monthly fleet-size anchors per helmer, each with a lo/hi
// uncertainty range: Waymo's and Zoox's are vehicles in driverless robotaxi
// service, Tesla's its cars driving on a typical day, from miles (below). The
// trajectory is then extrapolated to the GROWTH_FORECAST_DATE forecast (its
// median + 90% interval, taken from the same FLEET_FORECAST mixture the
// distribution chart draws), so the two charts share the endpoint by
// construction. Waymo's and Zoox's counts are NOT from the NHTSA/VMT pipeline
// (fleet headcounts are noisier than the cumulative-mileage milestones the VMT
// series anchors to, hence the wide lo/hi ranges); Tesla's line is
// data/vmt.csv's miles in car units.
//
// Anchors (rounded, sourced from mid-2026 reporting): Waymo 1,500 (May 2025) ->
// 2,500 (Nov) -> 3,067 5th-gen (Dec) -> 3,300 (Feb 2026, from the "over 3,000"
// report plus the ~280 cars/mo pace) -> 3,750 (May, consistent with the Jun-13
// recall's 3,871 5th-gen vehicles cited below); Zoox ~50 (Jan 2026) -> ~90
// (Mar) -> ~100 (Jun). Added 2026-10-03 (audit #87, #19), each a stock at the
// step of the day it was counted, as the fleet forecast sits at its date's
// month: Waymo 2026-09 = "more than 4,000 vehicles" (TechCrunch, Sep 1) as the
// floor: the Jun-13 recall's 3,871 5th-gen vehicles plus the ~300 6th-gen Ojai
// in service by Sep 1 make ~4,200, later 5th-gen additions a little more, so
// ~4,300; the ceiling is ~280 cars a month (the pace of the Jan-1-2027
// forecast then in place; see October below) run from Waymo's "around 4,000"
// of Jun 29 (~4,600, rounded up);
// Zoox 2026-09 = "about 100 custom-built robotaxis ... spread across four
// U.S. cities" (TechCrunch, Sep 17), after recall 26E044000 covered 105
// units, its whole deployed driverless fleet, on Jul 10, so ~105 [95, 120].
//
// Tesla's line is cars driving on a typical day, from miles (the human's
// choice: 2026-10-28 for October's point, 2026-10-29 for the whole line;
// AGENTS.md ledger, 2026-10-29). From 2025-09 every month is data/vmt.csv's
// Tesla miles for the month over its days at ~180 miles per car per day
// (Q2 2026's miles per active car-day), its range the miles band and 120-250
// miles per car-day combined in quadrature; growth-ghost-month.qual.mjs
// re-derives each point, so re-derive them whenever a month's miles row
// changes. It is miles in car units, so utilization moves it: Q2 2026's slump
// reads 78 (March) to 29 (June). June 2025 keeps the launch count, about a
// dozen cars (the human's choice, 2026-10-29): its 683 miles give 0.13
// car-equivalents over the month's 30 days (0.4 over the 9 days from the Jun
// 22 launch), under the axis's floor. Until 2026-10-29 the line mixed
// reported counts (Dec 2025 ~20; Apr 2026 ~25, the no-monitor count; Jun 2026
// ~28 active) with an August point, 150 [90, 220], from the distinct cars
// Robotaxi Tracker (https://robotaxitracker.com) had seen that month.
// Each helmer's rows run through its newest ghost month (data/README.md, Ghost
// months; since 2026-10-28, growth-ghost-month.qual.mjs), each as on a typical
// day of the month. December 2026's have their sources beside them, below.
// Tesla's October and November are its miles rows' (October 465 [312, 788]
// until 2026-11-17, on the row of before the camera estimate; October 402
// [281, 653] and November 609 [341, 1221] until 2026-11-20, on the bands of
// before the camera estimate's drift term; October [280, 656] and November
// [335, 1234] until 2026-11-23, on the every-mode floors of before both edges
// took the quadrature rule, quals/tesla-every-mode.mjs; November 609 [337,
// 1234] until the camera table saved on 2026-11-23, whose whole week of Nov
// 16 replaced the week of Nov 9's rate held from Nov 16; November 593 [354,
// 1116] until the camera table saved on 2026-12-04, whose whole week of Nov
// 23 replaced the week of Nov 16's rate held from Nov 23; October 402 [281,
// 656] and November 623 [394, 1099] until 2026-12-04, when Tesla's counter
// replaced the camera estimate of every city's miles: data/README.md, Ghost
// months). The first October and November estimates for Waymo and Zoox used
// no fleet count after September, so each ran September's count on at a pace;
// Zoox's stand, Waymo's went when newer counts came (the comments beside its
// rows). Waymo: 4,300 on Sep 1, then ~280 cars a
// month (above 2026's average of ~180 a month, as Ojai imports ramp: ~5,100
// on pace by end-2026, MoffettNathanson via the NY Post, Oct 19), ~4,700 in
// mid-October and ~5,000 in mid-November; the floor is "roughly 4,000 cars"
// (Semafor via Reuters, Oct 19; Waymo did not comment), the ceiling ~400 a
// month (~5,300 in October's row, ~5,700 in November's). Alphabet's Q3
// remarks (Oct 28) gave no fleet figure. Zoox: 105 on Sep 17, then ~13 a
// month (above 2026's average of ~8 a month, with Hayward building 5-6 a
// day: CEO, Aug 10), ~120 in October and ~133 in November; the floor stays
// September's, and the ceiling is a Hayward ramp of ~35 a month (140, 175).
const FLEET_HISTORY = {
  Tesla: [
    {month: "2025-06", best: 12, lo: 8, hi: 20},
    {month: "2025-09", best: 19, lo: 13, hi: 30},
    {month: "2025-10", best: 26, lo: 18, hi: 42},
    {month: "2025-11", best: 35, lo: 24, hi: 57},
    {month: "2025-12", best: 36, lo: 24, hi: 58},
    {month: "2026-01", best: 53, lo: 36, hi: 85},
    {month: "2026-02", best: 64, lo: 44, hi: 103},
    {month: "2026-03", best: 78, lo: 54, hi: 125},
    {month: "2026-04", best: 69, lo: 48, hi: 111},
    {month: "2026-05", best: 34, lo: 23, hi: 55},
    {month: "2026-06", best: 29, lo: 20, hi: 47},
    {month: "2026-07", best: 50, lo: 35, hi: 77},
    {month: "2026-08", best: 93, lo: 65, hi: 145},
    {month: "2026-09", best: 186, lo: 132, hi: 294},
    {month: "2026-10", best: 441, lo: 307, hi: 709},
    {month: "2026-11", best: 1011, lo: 542, hi: 1622},
    {month: "2026-12", best: 1970, lo: 1318, hi: 3422, paceRange: TESLA_COUNTER_CARS,
      // https://txmccs.txdmv.gov/truckstop/companies/81edcff1-8a6e-4ed0-be1f-60668515e223/automated-motor-vehicles
      // https://x.com/WorldlyReviewer/status/2131058057215926534
      // Blah blah about how to estimate Tesla's fleet size:
      // Astra's hideous translation of the Latin below: `The whisker holds Tesla's December 2 counter rate fixed at ${fmtWhole(TESLA_COUNTER_PACE)} miles per day. If those miles were driven without a safety monitor, that pace would take about ${fmtWhole(TESLA_COUNTER_CARS.best)} cars averaging ${TESLA_MILES_PER_CAR_DAY} miles per car per day, or ${fmtWhole(TESLA_COUNTER_CARS.lo)}–${fmtWhole(TESLA_COUNTER_CARS.hi)} cars at ${TESLA_MILES_PER_CAR_DAY_RANGE.join("–")} miles per car per day.\nBy December 10, Texas had authorized 1,958 Tesla vehicles. Robotaxi Log reported 589 vehicle titles in Florida. How many cars drove that day is unknown.`
      //detail: `Virgula cursum diei 2 Decembris fixum tenet: ${fmtWhole(TESLA_COUNTER_PACE)} milia passuum in dies. Si haec sine custode acta sunt, ${fmtWhole(TESLA_COUNTER_CARS.best)} autocineta, si singula ${TESLA_MILES_PER_CAR_DAY} milia passuum in dies pergunt, aut ${fmtWhole(TESLA_COUNTER_CARS.lo)}–${fmtWhole(TESLA_COUNTER_CARS.hi)}, si ${TESLA_MILES_PER_CAR_DAY_RANGE.join("–")}.\nDie 10 Decembris Texas 1,958 autocineta Tesla probaverat. In Florida 589 titulos esse Robotaxi Log rettulit. Quot autocineta illo die cucurrerint nescimus.`},
      detail: ``},
  ],
  Waymo: [
    {month: "2025-05", best: 1500, lo: 1300, hi: 1700},
    {month: "2025-11", best: 2500, lo: 2200, hi: 2800},
    {month: "2025-12", best: 3067, lo: 2850, hi: 3300},
    {month: "2026-02", best: 3300, lo: 3000, hi: 3700},
    {month: "2026-05", best: 3750, lo: 3400, hi: 4200},
    {month: "2026-09", best: 4300, lo: 4000, hi: 4700},
    // October lies between Sep 1's count and the November recall's (4,700
    // [4,000, 5,300] until 2026-12-24, September's count run on at ~280 a
    // month, above what the recall then counted); its floor is "roughly 4,000
    // cars" (Semafor via Reuters, Oct 19).
    {month: "2026-10", best: 4400, lo: 4000, hi: 4700},
    // Waymo's November recall covered 4,488 driverless-capable ADS units
    // through Nov 11; Axios reported about 4,500 deployed in early December.
    // The November range allows for units outside the recall and for those
    // not deployed.
    // https://static.nhtsa.gov/odi/rcl/2026/RCLRPT-26E086-1357.pdf
    // https://www.axios.com/2026/12/04/zoox-robotaxi-growing-pains-waymo
    {month: "2026-11", best: 4500, lo: 4000, hi: 5000},
    // "grew our fleet to over 7,000 vehicles" (Waymo, Dec 22, 2026,
    // https://waymo.com/blog/2026/12/2026-year-in-review/). Waymo does not say
    // what it counts, and 2,500 more cars than Axios's deployed count of 19
    // days before suggests cars not yet driving riders: Zeekr's recall 26V784
    // alone (Nov 25) lists 2,577 Ojai built. So the low edge is the cars its
    // stated 7 million miles a week take at September's 189 miles a car a day,
    // 5,300; the high edge is 5% over. (4,500 [4,275, 4,725] until 2026-12-24,
    // Axios's count.)
    {month: "2026-12", best: 7000, lo: 5300, hi: 7350},
  ],
  Zoox: [
    {month: "2026-01", best: 50,  lo: 35, hi: 70},
    {month: "2026-03", best: 90,  lo: 70, hi: 115},
    {month: "2026-06", best: 100, lo: 80, hi: 130},
    {month: "2026-09", best: 105, lo: 95, hi: 120},
    {month: "2026-10", best: 120, lo: 95, hi: 140},
    {month: "2026-11", best: 133, lo: 95, hi: 175},
    // Zoox told Axios about 150 in six markets in early December (link
    // above). Allow ten either side for rounding and changes during December.
    {month: "2026-12", best: 150, lo: 140, hi: 160},
  ],
};
// The growth forecasts' date, the one place it is set (Jan 1, 2027 until
// 2026-10-29). The fleet, a stock, plots at its month; the cumulative rides
// and miles, month-end totals, at the month before (CUMULATIVE_END_MONTH).
// The human wants the horizon as a reader's slider instead (2026-10-30): see
// AGENTS.md's open question "FORECAST HORIZON AS A SLIDER".
const GROWTH_FORECAST_DATE = "2028-01-01";
const FLEET_TS_END_MONTH = GROWTH_FORECAST_DATE.slice(0, 7);

// Month <-> integer index, with index 0 == 2025-05 (the earliest anchor).
function fleetMonthIndex(monthIso) {
  const [y, m] = monthIso.split("-").map(Number);
  assert(Number.isInteger(y) && Number.isInteger(m) && m >= 1 && m <= 12,
    "fleet month must be YYYY-MM", {monthIso});
  return (y - 2025) * 12 + (m - 5);
}
function fleetMonthIso(index) {
  const abs = 2025 * 12 + 4 + index;
  return `${Math.floor(abs / 12)}-${String(abs % 12 + 1).padStart(2, "0")}`;
}

// [AI TEXT] The growth extrapolator toggles between three metrics: the fleet count
// (a stock), cumulative miles (from the repo VMT master — matches the top section
// up to today, then extrapolates), and cumulative rides (rough — see below). Each
// metric's forecast endpoint mirrors the fleet's scenario mixture: Tesla's upper
// bound balloons because the "HW4 fleet goes ADS" scenario would explode its miles
// and rides too.
// CUMULATIVE rides (rough, monotonic). Waymo's is pinned to published trip
// milestones, Tesla's derives from the deck-anchored cumulative miles, Zoox's
// from published rider milestones (see each block).
const RIDES_HISTORY = {
  // Tesla rides derive from the repo's (deck-anchored) cumulative VMT at a
  // total-scope miles-per-ride corridor of [4.7, 6.2, 8.3]: an author-set
  // ~4-5 mi average paid ride (corroborated by Robotaxi Tracker's
  // receipt-synced trips, https://robotaxitracker.com, Nov 2025 - Jul 2026,
  // n~2,400 ex sub-0.5-mi hops: mean 3.81 mi, contributor-skewed low; the
  // once-cited Electrek 2026-04-30 article is fleet-counts-only and never
  // carried ride lengths) divided by a 0.6-0.85 passenger-on-board share of
  // fleet service miles (deadhead 15-40%). Pinned by
  // rides-provenance.qual against the VMT master. (The old [7.6, 10, 13]
  // corridor reconciled the miles with a "~700k paid miles by late Apr 2026"
  // figure that was actually mid-February vintage; Tesla's Q1-2026 deck puts
  // end-Mar cumulative paid miles at ~1.717M, so these rows are ~2x the old.)
  // The rows sit at quarter ends, then at every month from 2026-10. Through
  // 2026-06 they are deck-chart months, whose miles are near-exact, so each
  // band is the corridor's alone (cume / 8.3 .. cume / 4.7); 2026-09 (added
  // 2026-10-03, audit #87), 2026-10 (added 2026-10-28), 2026-11 (added
  // 2026-11-17) and the ghost month 2026-12 (added 2026-12-10;
  // growth-ghost-month.qual.mjs) are estimate months of data/vmt.csv, so each
  // band divides the kyoom band by the corridor's far ends, as RIDES_FORECAST
  // does: 4,241,000 / 6.2, 4,007,800 / 8.3, 4,975,000 / 4.7; 6,704,000 / 6.2,
  // 6,120,800 / 8.3, 8,120,000 / 4.7; 12,163,000 / 6.2, 9,336,800 / 8.3,
  // 15,080,000 / 4.7; and 23,154,000 / 6.2, 18,061,800 / 8.3, 31,068,000 /
  // 4.7 (September on the cumulative band of 2026-11-23, when both edges of
  // the every-mode months took the quadrature rule; October and November on
  // the rows of 2026-12-04, from Tesla's counter, as the camera table of Dec
  // 10 left them; December on Tesla's counter reading of Dec 23, until
  // 2026-12-24 on Dec 15's, 23,391,000, 16,899,800 and 34,038,000. Until
  // 2026-12-04 October 6,485,000, 5,964,800
  // and 7,920,000 and November 9,848,000, 8,409,800 and 12,924,000, from the
  // camera table saved on 2026-12-04; before that table November 9,687,000,
  // 8,118,800 and 13,120,000 from the camera table saved on 2026-11-23, and
  // before 2026-11-23 4,004,800 and 4,976,000, 5,934,800 and 7,921,000, and
  // November 9,776,000, 7,930,800 and 13,782,000). (2026-09
  // sat on September's cumulative of before the 2026-10-23 re-pin, 3,630,000
  // [3,194,800, 4,506,000], until 2026-10-28; 2026-10 on October's of before
  // the camera estimate, 6,835,000 [6,079,800, 8,611,000], until 2026-11-17;
  // 2026-10 and 2026-11 on the cumulative bands of before the camera
  // estimate's drift term, [5,950,800, 7,902,000] and [7,991,800,
  // 13,686,000], until 2026-11-20.)
  // Re-derive a row whenever its month's cumulative miles change.
  Tesla: [
    {month: "2025-09", best: 19500,  lo: 14500,  hi: 26000},
    {month: "2025-12", best: 106000, lo: 79000,  hi: 140000},
    {month: "2026-03", best: 277000, lo: 207000, hi: 365000},
    {month: "2026-06", best: 394000, lo: 294000, hi: 519000},
    {month: "2026-09", best: 684000, lo: 483000, hi: 1059000},
    {month: "2026-10", best: 1081000, lo: 737000, hi: 1728000},
    {month: "2026-11", best: 1962000, lo: 1125000, hi: 3209000},
    {month: "2026-12", best: 3735000, lo: 2176000, hi: 6610000},
  ],
  // Waymo pinned to published cumulative milestones (rides-provenance.qual):
  // 10M paid trips May 20 2025 (CNBC/Google I/O), ~20M lifetime end-2025
  // (Waymo 2025 year-in-review); interpolated with the published weekly rates
  // (250k/wk May 2025 -> 450k/wk Dec 2025 -> 500k/wk Mar 2026, CNBC/TechCrunch).
  // 2026-09 (added 2026-10-03, audit #87) extends 2026-05 by the 17.4 weeks to
  // Sep 30 on Waymo's "over half a million trips each week" (Sep 14; the floor
  // it has stated since late March, so no newer level): lo = May's lo + 500k a
  // week (rounded up), best = May's best + ~575k a week (the 2026-03 ->
  // 2026-05 rows' pace), hi = May's hi + 700k a week. 2026-10 (added
  // 2026-10-28) extends 2026-09 the same way by October's 4.43 weeks, and the
  // ghost month 2026-11 (added 2026-11-17) extends that by November's 4.29:
  // Alphabet's Q3 remarks (Oct 28) gave no newer weekly figure.
  // Since 2026-12-24 October to December run to the first newer one, "last
  // week, provided more than 925,000 rides" (Waymo, Dec 22, 2026,
  // https://waymo.com/blog/2026/12/2026-year-in-review/). best: a straight
  // line of rides a week from mid-September's 623k (CPUC's 1,528,823 trips on
  // Waymo's California deployment that month, scaled by the US miles over
  // California's in data/vmt.csv's September row; the same scaling of CPUC's
  // Q2 and Q3 trips gives 15.0M rides, the 2026-03 to 2026-09 rows' own
  // difference) to 925k in the week to Dec 21, then flat. lo: 500k, the floor
  // Waymo still repeated on Nov 17 ("over half a million trips each week",
  // TechCrunch), until then, rising to 925k by that week. hi: from 700k to a
  // million by Nov 1, the end-2026 goal Waymo has not said it met. (Until
  // then 43.5M [39.1M, 49.8M], 46.0M [41.3M, 52.8M] and 48.5M [43.6M,
  // 55.9M], on 500k, 575k and 700k a week.)
  Waymo: [
    {month: "2025-06", best: 11500000, lo: 10500000, hi: 12800000},
    {month: "2025-09", best: 16000000, lo: 14500000, hi: 17800000},
    {month: "2025-12", best: 20000000, lo: 19000000, hi: 21500000},
    {month: "2026-03", best: 26000000, lo: 24000000, hi: 28500000},
    {month: "2026-05", best: 31000000, lo: 28000000, hi: 34500000},
    {month: "2026-09", best: 41000000, lo: 36800000, hi: 46700000},
    {month: "2026-10", best: 44200000, lo: 39000000, hi: 50700000},
    {month: "2026-11", best: 47700000, lo: 41300000, hi: 55000000},
    {month: "2026-12", best: 51800000, lo: 45100000, hi: 59400000},
  ],
  // Zoox rides anchor to its published cumulative RIDER counts — >300k riders
  // by late 2025, >350k by late Mar 2026 (CleanTechnica 2026-03-24, The
  // Robot Report; the same milestones the VMT series cites), and half a
  // million by Jun 24, 2026 (Zoox's robotaxi-redesign post,
  // https://zoox.com/journal/the-updated-zoox-robotaxi, 2026-06-24:
  // "feedback from half a million riders") — divided by an occupancy band of
  // 1.2-2.0 riders per ride (central 1.5; the vehicle seats four and Vegas
  // groups are common). Pinned by rides-provenance.qual. (The 500k milestone
  // implies Q2 ridership ~3x Q1's pace; the pre-milestone 2026-06 row here,
  // 265k, had extrapolated ~12k riders/month and ran ~25% low.) The ghost
  // month 2026-10 (added 2026-10-28) has no newer rider count: Zoox's Jul 30
  // post repeats the floor, "more than half a million riders"
  // (https://zoox.com/journal/zoox-nhtsa-part-555-commercial-exemption). It
  // runs the 500k riders on four months at Q2's rider pace (>350k riders on
  // Mar 23 to half a million on Jun 24, about 50k a month) at 1.5 riders a
  // ride (467k, about 7.7k rides a week since June). Its band, ~33k riders a
  // month at 2.0 riders a ride (317k) to ~137k at 1.2 (872k), is the rider
  // pace range of the Jan-1-2027 forecast (350k-1.1M rides by end-2026),
  // kept when the forecast moved to Jan 1, 2028. The ghost month 2026-11
  // (added 2026-11-17) runs the same paces one more month: 750k riders at
  // 1.5 a ride (500k), 665k at 2.0 (333k) to 1.185M at 1.2 (988k).
  // The Nov 23 milestone below superseded that November estimate.
  Zoox: [
    {month: "2025-12", best: 200000, lo: 150000, hi: 265000},
    {month: "2026-03", best: 235000, lo: 175000, hi: 300000},
    {month: "2026-06", best: 333000, lo: 250000, hi: 417000},
    {month: "2026-10", best: 467000, lo: 317000, hi: 872000},
    // Zoox passed one million riders by Nov 23. From June 24's half a
    // million, about 3,290 riders a day for 152 days. Carry that rate into
    // Nov 30 and Dec 31 at 1.5 per ride, with a floor of the milestone at
    // two per ride and the previous high scenario of 137k per month at 1.2.
    // https://x.com/zoox/status/2124911719915135411
    {month: "2026-11", best: 682000, lo: 500000, hi: 988000},
    {month: "2026-12", best: 750000, lo: 500000, hi: 1102000},
  ],
};
// Cumulative-miles forecast through the day before GROWTH_FORECAST_DATE (Dec 31,
// 2027), re-authored 2026-10-29 (the Jan-1-2027 values are in the AGENTS.md
// ledger). Tesla mirrors FLEET_FORECAST's scenario mixture (same A/B/C weights
// and robotaxi/HW4 scope split); its A and B follow from their daily miles on
// the forecast date (TESLA_ROBOTAXI_SCENARIOS, teslaCumulativeMiles).
const MILES_FORECAST = [
  // C: each robotaxi scenario's miles plus the customer cars' eyes-off miles
  // (TESLA_EYES_OFF: ~750M [20M, 6B]), quantile by quantile, one component
  // per scenario at its share of the robotaxi weights (teslaComponents).
  // From 2026-11-03 to 2026-11-04 each C component was one band through the
  // two's summed edges; from 2026-10-31 to 2026-11-03 C was A's miles alone
  // plus ~600M eyes-off; until 2026-10-31 C counted the customer cars' miles
  // alone.
  { helmer: "Tesla", components: teslaComponents(teslaCumulativeMiles, TESLA_EYES_OFF.cumulative) },
  { helmer: "Waymo", components: [
    // US. End-2026 stands at 430.0M: Waymo's "over 420 million" on Dec 21
    // plus the month's last ten days (data/vmt.csv, 2026-12-24). 2027 adds
    // ~520M on the fleet forecast's base path, 7,000 cars to 13,000, an
    // average of ~10,000, at the ~144 miles a car-day Waymo's two December
    // figures give (7.08M a week over 7,000 cars): ~950M in all. High: an
    // average fleet of ~15,500 at ~145. Until 2026-12-24 the central was
    // 880M and the high edge 1.2B, authored 2026-10-29 for average fleets of
    // ~8,500 and ~13,000 at ~155 miles a car-day on ~420M at end-2026. Q2
    // 2026 ran 616k a day over ~3,800-3,900 cars and September 812k over
    // ~4,300.
    // The previous low edge held November's daily rate flat for the 396 days from
    // Dec 1, 2026 through Dec 31, 2027 (716M). The July-August CPUC update
    // alone gave 674M, after 673M on the November row of 2026-11-17.
    // Before then the floor was 667M on October's 718k a day from Nov 1,
    // and 680M until 2026-10-31, against a flat hold then given as 676M.
    // December's 30.944M over 31 days, held through 2027, plus its 429.971M:
    // 794M (722M on 25.647M and 419.735M until 2026-12-24, and 716M on
    // 25.333M and 417.475M until 2026-12-17).
    { weight: 1, parts: [{ best: 950000000, lo: 794000000, hi: 1250000000 }] },
  ] },
  { helmer: "Zoox", components: [
    // The mileage model reaches 4,149,920 through November and gives December
    // about 300,000 more, or ~4.45M at end-2026. The 13M central then implies
    // ~8.55M in 2027, within the original ~8.3-8.8M for an average fleet of
    // ~270-285 at ~85 miles a vehicle-day. November's ~9,667 a day on
    // ~100-133 vehicles gives ~73-97 miles a vehicle-day.
    // December's low edge holds its 300,000 over 31 days through 2027.
    // The previous low edge held November's 290,000 over its 30 days flat for the 396
    // days from Dec 1, 2026 through Dec 31, 2027 (7.98M). The November row
    // before the Q3 filing gave 8.15M. October's row gave 8.01M until
    // 2026-11-17, after 7.86M until 2026-11-03 and 7.5M until 2026-10-31.
    // quals/fleet-forecast.qual.mjs re-derives both flat edges from data/vmt.csv.
    { weight: 1, parts: [{ best: 13000000, lo: 7980000, hi: 24000000 }] },
  ] },
];

// Tesla miles per paid ride (RIDES_HISTORY's corridor: 4-5 loaded miles over a
// 0.6-0.85 on-trip share; rides-provenance.qual pins the implied ratio to
// [4.5, 8.5]). Divides the miles scenarios into the rides scenarios.
const TESLA_MILES_PER_RIDE = { lo: 4.7, best: 6.2, hi: 8.3 };
// The corridor's basis, named for the page's assumptions list (ASSUMPTIONS,
// 2026-11-20): an assumed 4-5 mile paid ride (loadedMiles) over a 60-85% share
// of fleet miles with a rider aboard (riderShare). The corridor's edges are
// its far ends, to a tenth, which the load asserts.
const TESLA_RIDE_BASIS = { loadedMiles: [4, 5], riderShare: [0.6, 0.85] };
assert(TESLA_MILES_PER_RIDE.lo === Math.round(10 * TESLA_RIDE_BASIS.loadedMiles[0] / TESLA_RIDE_BASIS.riderShare[1]) / 10 &&
  TESLA_MILES_PER_RIDE.hi === Math.round(10 * TESLA_RIDE_BASIS.loadedMiles[1] / TESLA_RIDE_BASIS.riderShare[0]) / 10,
  "TESLA_MILES_PER_RIDE's edges must be TESLA_RIDE_BASIS's loaded miles over its rider shares, to a tenth",
  {TESLA_MILES_PER_RIDE, TESLA_RIDE_BASIS});
// A band of Tesla robotaxi miles as rides on that corridor: a low corridor
// value gives the HIGH rides edge, so lo/hi swap.
function teslaRidesBand(miles) {
  return { best: miles.best / TESLA_MILES_PER_RIDE.best, lo: miles.lo / TESLA_MILES_PER_RIDE.hi, hi: miles.hi / TESLA_MILES_PER_RIDE.lo };
}
// Cumulative-rides forecast through the day before GROWTH_FORECAST_DATE (Dec 31,
// 2027), re-authored 2026-10-29. Tesla mirrors FLEET_FORECAST's scenario
// mixture (same A/B/C weights and robotaxi/HW4 scope split), because a
// one-humped band can't represent three weighted futures (slow, aggressive,
// HW4): its computed median lands between the scenarios instead of inside
// one. Tesla's A/B bands are the miles scenarios divided by the same [4.7,
// 6.2, 8.3] miles-per-ride corridor as RIDES_HISTORY (teslaRidesBand); C's
// rides are each robotaxi scenario's plus Tesla-Network rides from eyes-off
// customer cars (participation deeply uncertain, hence the width).
const RIDES_FORECAST = [
  // A and B are the miles scenarios over the ride corridor, tied in code
  // (2026-09-26: A had stayed on the 2026-07-22 miles figures when
  // MILES_FORECAST A was re-based on 2026-09-04): each scenario's band is its
  // cumulative miles (teslaCumulativeMiles, MILES_FORECAST's) over the
  // corridor. C: Tesla's rides in that world, each robotaxi scenario's rides
  // plus the Tesla-Network rides on the eyes-off miles (TESLA_EYES_OFF: ~10%
  // of them at ~6 a ride, ~12.5M [0.33M, 100M]), quantile by quantile, one
  // component per scenario at its share of the robotaxi weights
  // (teslaComponents). From 2026-11-03 to 2026-11-04 each C component was
  // one band through the two's summed edges; from 2026-10-31 to 2026-11-03 C
  // was A's rides alone plus ~10M eyes-off rides; until 2026-10-31 C was
  // authored as ~15M [2M, 150M], the Jan-1-2027 forecast's figures with a
  // wider high edge, which put the lane's median and 5th percentile under
  // the robotaxi lane's.
  { helmer: "Tesla", components: teslaComponents(s => teslaRidesBand(teslaCumulativeMiles(s)),
    { best: TESLA_EYES_OFF.cumulative.best * TESLA_EYES_OFF.ridesPerMile,
      lo: TESLA_EYES_OFF.cumulative.lo * TESLA_EYES_OFF.ridesPerMile,
      hi: TESLA_EYES_OFF.cumulative.hi * TESLA_EYES_OFF.ridesPerMile }) },
  { helmer: "Waymo", components: [
    // End-2026 ~51.8M (RIDES_HISTORY); 2027 adds ~69M (~120M in all): the
    // same average fleet of ~10,000 at the ~19 rides a car-day of Waymo's
    // December figures (925,000 a week over 7,000 cars). Low: flat at 925,000
    // a week less a pause. High: ~2M a week on average, which Manifold's 2027
    // weekly-rides market has it reaching (2M a week at 83%, thin; read
    // 2026-10-29). Until 2026-12-24 100M [75M, 140M], from ~48.7M at end-2026,
    // an average fleet of ~8,300-8,700 at ~16 rides a car-day and a flat 0.56M
    // a week.
    { weight: 1, parts: [{ best: 120000000, lo: 96000000, hi: 155000000 }] },
  ] },
  { helmer: "Zoox", components: [
    // The original scenario assumed end-2026 ~0.53M (467k through October, RIDES_HISTORY, plus Nov-Dec at
    // about 7.7k rides a week); 2027 adds ~1.2M: an average fleet of ~270-285
    // at ~12 rides a vehicle-day (now ~11: about 7.7k rides a week, Q2's ~50k
    // riders a month at 1.5 riders a ride as in RIDES_HISTORY, on ~100
    // vehicles).
    { weight: 1, parts: [{ best: 1800000, lo: 900000, hi: 3800000 }] },
  ] },
];

// Cumulative miles = the repo's own cumulative VMT (vmtCume) with its kyoom band,
// straight from data/vmt.csv — so this line matches the top VMT section by
// construction: its analysis rows through the last NHTSA data month, then its
// ghost months (data/vmt.js's ghost rows; drawn faded on the dashed stretch,
// as the VMT charts draw them), and only the dashed tail past them is new.
// (Until 2026-10-28 it read the analysis rows only and stopped a month short
// of the VMT charts.)
function milesHistory(helmer) {
  return [...vmtRows, ...ghostVmtRows]
    .filter(r => r.helmer === helmer && fleetMonthIndex(r.month) >= 0)
    .map(r => ({month: r.month, best: r.vmtCume, lo: r.kyoomMin, hi: r.kyoomMax}));
}

// The toggle-able metrics. Each provides a `lanes()` list of drawable series plus
// its own y-axis framing and number formats: `fmt` for its axis ticks, and
// `tipAt(v, n)` for the values in its tooltips, v at n significant figures
// and never below whole units: the fleet and rides in full digits, miles
// before their unit suffix (milesAtSigFigs). A forecast prints at
// FORECAST_SIG_FIGS (forecastQuantilesText), a history point at
// historySigFigs. Every metric forks Tesla into its two scopes (robotaxi
// mainline + conditional HW4 branch).
function growthMetricSpec(key) {
  const specs = {
    fleet: {label: "Fleet size", yLabel: "Fleet size", valueLabel: "Fleet size", fmt: fmtWhole, tipAt: wholeAtSigFigs,
      // yMax 1,000,000, the decade above the largest value drawn (the all-HW4
      // lane's 95th percentile: ~319,000 since 2026-11-04, the exact sum,
      // each C component the comonotonic sum of its two parts; ~324,000 from
      // 2026-11-03 to 2026-11-04, C's robotaxi part the A/B mix through
      // summed edges; ~317,000 on the 2026-11-02 refit's tables; and
      // ~358,000 from 2026-10-31 until that refit; decision 23(g) of the
      // 2026-11-01 open questions; quals/fleet-timeseries.qual.mjs). 4,000,000 until
      // 2026-11-02, set when that lane counted distinct customer cars (its
      // 95th percentile 2.86M for Jan 1, 2027, 1.92M for Jan 1, 2028 on
      // 2026-10-29), before it counted car-equivalents (2026-10-31).
      yMin: 6, yMax: 1000000, yTicks: [10, 100, 1000, 10000, 100000, 1000000],
      // The note should say that Tesla's fleet line, the
      // all-HW4 fork included, counts car-equivalents (its ADS miles a day
      // divided by TESLA_MILES_PER_CAR_DAY, 180 miles a car-day), while
      // Waymo's and Zoox's lines count cars (decision 23(d), the human's
      // "Yes, in Latin", 2026-11-02).
      // DONE (open question 32): the note names only the all-HW4 scenario as car-equivalents, but Tesla's robotaxi line counts them too (miles a day / TESLA_MILES_PER_CAR_DAY at every point from Sep 2025; only June 2025's 12, the launch fleet, is a car count); and it says "per day day". fleet-timeseries.qual requires the note to state the figure (${TESLA_MILES_PER_CAR_DAY}).
      note: `For number of vehicles, the scenario where all HW4 Teslas with "Full Self-Driving" become unsupervised is, perhaps confusingly, counting "car equivalents": ADS miles per car-day divided by ${TESLA_MILES_PER_CAR_DAY}, our assumed miles per car-day. Waymo and Zoox count actual number of vehicles. This is an attempt to be more apples-to-apples since a private Tesla that takes one short trip a month shouldn't count for as much as a full-time robotaxi.` +
        // Blah blah about estimating Tesla's fleet size:
        // Astra's hideous translation of the Latin below: ` Tesla's whisker (${fmtWhole(TESLA_COUNTER_CARS.lo)}–${fmtWhole(TESLA_COUNTER_CARS.hi)} cars) holds the December 2, 2026 counter rate fixed and varies the daily miles per car. The shaded band shows the range for the full month's average fleet size.`
        //` Virgula Tesla (${fmtWhole(TESLA_COUNTER_CARS.lo)}–${fmtWhole(TESLA_COUNTER_CARS.hi)}) cursum diei 2 Decembris 2026 fixum tenet et milia passuum cuiusque autocineti in dies variat. Umbra totum mensem complectitur.`,
        ``,
      lanes: () => trajectoryLanes(fleetForecastCurves(), h => FLEET_HISTORY[h], FLEET_TS_END_MONTH)},
    rides: {label: "Rides (cumulative)", yLabel: "Cumulative rides", valueLabel: "Rides", fmt: fmtWhole,
      tipAt: wholeAtSigFigs,
      yMin: 3000, yMax: 400000000, yTicks: [10000, 100000, 1000000, 10000000, 100000000],
      note: "Waymo's estimates based on published ride milestones; Zoox's on published rider counts; Tesla's on published miles with assumed ride length",
      lanes: () => trajectoryLanes(bandForecastCurves(RIDES_FORECAST), h => RIDES_HISTORY[h], CUMULATIVE_END_MONTH)},
    miles: {label: "Miles (cumulative)", yLabel: "Cumulative miles", valueLabel: "Miles", fmt: fmtMiles,
      tipAt: milesAtSigFigs,
      // yMin 100 keeps Tesla's first cumulative points (683 / 9.3k / 20k mi)
      // and their ranges on-plot, June 2025's from 200 (quals/fleet-timeseries.qual.mjs
      // holds every view's frame to what it draws). Until 2026-11-21 it was
      // 500, set on 2026-09-04 when that range was 614-751 (100000 had clipped
      // those points and Zoox's early lower band); the range has reached down
      // to 200 since 2026-10-31, and the plot cut it at the axis.
      yMin: 100, yMax: 10000000000, yTicks: [1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000, 10000000000],
      note: "Cumulative miles = the top section's VMT, extrapolated forward; the solid part should match the VMT charts above.",
      lanes: () => trajectoryLanes(bandForecastCurves(MILES_FORECAST), milesHistory, CUMULATIVE_END_MONTH)},
  };
  assert(specs[key] !== undefined, "unknown growth metric", {key});
  assert(typeof specs[key].note === "string" && specs[key].note.trim() !== "", "a growth metric's note must be non-empty", {key});
  return specs[key];
}

// The forecast's step on the trajectory's month axis, by each metric's own
// time convention. The fleet is a stock, counted on the forecast date: that
// date's month (FLEET_TS_END_MONTH). Cumulative rides and miles are month-end
// totals (the 2026-08 point is the total through Aug 31), so the total
// through the day before the forecast date is the month before. Until
// 2026-10-03 every metric put it at the fleet's step, five steps after August
// for four months of driving, so the dashed leg showed 4/5 of its slope
// (audit #86). Either way its tooltip names the date it stands for,
// GROWTH_FORECAST_DATE.
const CUMULATIVE_END_MONTH = fleetMonthIso(fleetMonthIndex(FLEET_TS_END_MONTH) - 1);

// A forecast's median and 90% interval as both growth charts print them: in
// the metric's own format, at FORECAST_SIG_FIGS significant figures, all that
// an authored judgment forecast carries (until 2026-10-03 the forecast chart
// printed "407,979,419" where the trajectory printed "408.0M", and rides to
// eight digits in both; audit #57).
const FORECAST_SIG_FIGS = 3;
function forecastQuantilesText(spec, median, lo, hi) {
  const f = v => spec.tipAt(v, FORECAST_SIG_FIGS);
  return `Median: ${f(median)}\n90% CI: ${f(lo)} – ${f(hi)}`;
}
// The growth charts' tooltip figures: v at n significant figures, never
// below whole units (a value of k whole digits prints at most k figures).
// Miles before the unit suffix ("6.27M", "99.0M", "1.50B"; MILES_AT_SIG_FIGS
// holds the formatter for each count of figures, n - 1 its index); the fleet
// and rides in full digits. Until 2026-10-04 a forecast rounded to three
// figures was then printed by fmtMiles, which keeps one decimal of the unit
// (6.3M, 99M, 1.5B), and a history point by fmtMiles alone, so Tesla's
// 2026-03 read "1.7M / Range: 1.7M – 2.0M" (audit #51).
const MILES_AT_SIG_FIGS = Array.from({length: 15}, (_, i) => new Intl.NumberFormat(NUMBER_LOCALE,
  {notation: "compact", minimumSignificantDigits: i + 1, maximumSignificantDigits: i + 1}));
function milesAtSigFigs(v, n) {
  assert(Number.isFinite(v) && v >= 1, "growth tooltip figure must be at least 1", {v});
  const k = Math.min(n, String(Math.round(v)).length);
  assert(k <= MILES_AT_SIG_FIGS.length, "growth tooltip: more figures than MILES_AT_SIG_FIGS holds", {v, n});
  return MILES_AT_SIG_FIGS[k - 1].format(v);
}
// (fmtWhole rounds to whole units whatever n is.)
function wholeAtSigFigs(v, n) {
  assert(Number.isFinite(v) && v >= 1, "growth tooltip figure must be at least 1", {v});
  return fmtWhole(Number(v.toPrecision(n)));
}
// The figures a growth-chart history point prints its value and its range's
// edges at: the fewest, at least FORECAST_SIG_FIGS, at which every two of
// them that differ in whole units print apart; two equal in whole units
// print alike, so the figures stop at whole units (decision #51b of the
// 2026-10-04 audit, the human's "Enough digits for the range", 2026-10-05).
// At three figures a tight band could print an edge as its value: the
// decision's example, Waymo's 2025-12 miles as of 2026-10-05, 174,262,000
// [173,562,000, 175,162,000], read "174M / Range: 174M – 175M" for "174.3M /
// Range: 173.6M – 175.2M". On 2026-10-31's data the one such point was
// Waymo's 2026-03 miles, 222,463,000 [221,553,000, 223,763,000]: "222M /
// Range: 222M – 224M" until then, "222.5M / Range: 221.6M – 223.8M" after.
// From 2026-11-02 that point was 222,408,000 and printed "222.4M / Range:
// 221.6M – 223.8M"; since 2026-12-17 it is 223,189,000 [222,054,000,
// 224,807,000], which three figures tell apart.
function historySigFigs(values) {
  const at = n => values.map(v => Math.round(Number(v.toPrecision(n))));
  const tied = n => values.some((v, i) => values.some((w, j) =>
    Math.round(v) !== Math.round(w) && at(n)[i] === at(n)[j]));
  let n = FORECAST_SIG_FIGS;
  for (; tied(n); n++) assert(n < 21, "historySigFigs: no count of figures prints the values apart", {values});
  return n;
}
// A history point's value and range edges as its tooltip prints them.
function historyTipFigures(spec, p) {
  const n = historySigFigs([p.best, p.lo, p.hi]);
  return [p.best, p.lo, p.hi].map(v => spec.tipAt(v, n));
}

// A lane's point list: history + the forecast endpoint at
// endMonth, asserting lo <= best <= hi on every point and the months in
// order. A history point in a month for which data/vmt.js's second segment
// holds the helmer's row (a ghost month, after the newest NHTSA month: an
// estimate of the month in progress; or a pending month of that helmer, its
// reports still arriving) is flagged ghost, as the VMT charts flag theirs,
// and carries the row's note. (Until 2026-11-21 the flag was the month's,
// whichever the helmer: every line's rows ended at the same month then.)
function growthLanePoints(helmer, history, forecast, endMonth) {
  const notes = new Map(ghostVmtRows.filter(row => row.helmer === helmer).map(row => [row.month, row.note]));
  const points = [...history.map(p => ({...p, ghost: notes.has(p.month), note: notes.get(p.month)})),
    {month: endMonth, ...forecast, forecast: true}];
  for (const p of points) {
    assert(p.lo <= p.best && p.best <= p.hi,
      "growth point must satisfy lo <= best <= hi", {point: p});
  }
  assert(points.every((p, i) => i === 0 || p.month > points[i - 1].month),
    "growth points' months must increase", {months: points.map(p => p.month)});
  return points;
}

// Trajectory lanes for any metric, one per forecast curve and in the curves'
// order (forecastLanes: Tesla's robotaxi and all-HW4 scopes, Waymo, Zoox), so
// the two growth charts' legends agree (until 2026-10-03 the trajectory
// listed Waymo and Zoox first; audit #65). A conditional curve (Tesla's
// all-HW4 scenario) is a faded dashed FORK off its helmer's last history
// point. Forecast endpoints carry the curves' computed quantiles (median +
// 90% CI), so the two charts agree by construction.
function trajectoryLanes(curves, historyFn, endMonth) {
  return curves.map(c => {
    const history = historyFn(c.historyHelmer);
    assert(history.length > 0, "trajectoryLanes: empty history (vmtRows not initialized?)", {helmer: c.historyHelmer});
    return {label: c.legendLabel, helmer: c.historyHelmer, key: c.key, share: c.scenarioProb,
      color: c.color, branchOnly: !c.mainline,
      points: growthLanePoints(c.historyHelmer, c.mainline ? history : history.slice(-1),
        {best: c.median, lo: c.lo90, hi: c.hi90}, endMonth)};
  });
}

// Note under the growth charts' legend (the human's copy): Tesla's forecast
// splits into its robotaxi scenarios (A and B, the share on the "Tesla
// robotaxi" chip) and the scenario in which unsupervised FSD runs in all HW4
// cars (C, the share on "Tesla all-HW4 ADS"). Until 2026-10-28 it also said
// that those numbers are the scenarios' probabilities; the human removed that
// sentence. Until 2026-10-03 the page explained neither (audit #83).
function growthScenarioNote(lanes) {
  const pct = key => {
    const lane = lanes.find(l => l.key === key);
    assert(lane !== undefined, "growthScenarioNote: no lane for the scenario", {key});
    return scenarioPct(lane.share);
  };
  // Notes on "splits into two scenarios" below: the
  // model has three (A slow robotaxi ramp 0.78, B aggressive scale-up 0.15,
  // C eyes-off FSD on all HW4 cars 0.07). The robotaxi curve mixes A and B;
  // B is its fat right shoulder toward 15,000 car-equivalents.
  return `Tesla forecast splits into two scenarios: the robotaxi (~${pct("robotaxi")}%) ` +
    `and unsupervised FSD in all HW4 cars (~${pct("hw4")}%). `;
}

function renderFleetTimeSeriesChart() {
  const spec = growthMetricSpec(selectedGrowthMetric);
  const lanes = spec.lanes();

  const months = [];
  for (let i = 0; i <= fleetMonthIndex(FLEET_TS_END_MONTH); i++) months.push(fleetMonthIso(i));

  const yTicks = growthYTicks(spec);
  const svgW = chartViewW, svgH = 280, mRight = 24, mTop = 14, mBot = 48;
  const mLeft = axisLeftMargin(yTicks.map(v => spec.fmt(v)));
  const pW = svgW - mLeft - mRight, pH = svgH - mTop - mBot;
  const xPad = 28;
  const {yMin, yMax} = spec; // log scale framed per metric (vehicles / miles / rides)
  const mapX = monthColumnX(months.length, mLeft + xPad, mLeft + pW - xPad);
  const mapY = v => mTop + pH * (1 - (Math.log(v) - Math.log(yMin)) / (Math.log(yMax) - Math.log(yMin)));

  // The marks, then (hitCircles) every mark's tooltip target over them, in
  // lane order (history points, then the forecast endpoint). The targets draw
  // last, outside the plot's clip-path group, which clips only the visible
  // marks: inside it, Tesla's 2025-06 Miles target, whose circle reaches below
  // the x axis, had its focus ring cut flat and missed a pointer under the
  // dot (until 2026-10-04, audit #64).
  const bands = [], lines = [], marks = [], targets = [];
  for (const lane of lanes) {
    const color = lane.color;
    const pts = lane.points;
    const X = p => mapX(fleetMonthIndex(p.month));
    const solid = `stroke:${color};stroke-width:2;fill:none`;
    const dashedStroke = `${solid};stroke-dasharray:6 4`;

    // Uncertainty band (lo..hi) spanning the lane's points; fainter for the fork.
    const up = pts.map((p, i) => `${i ? "L" : "M"} ${X(p).toFixed(2)} ${mapY(p.hi).toFixed(2)}`).join(" ");
    const down = [...pts].reverse().map(p => `L ${X(p).toFixed(2)} ${mapY(p.lo).toFixed(2)}`).join(" ");
    bands.push(`<path d="${up} ${down} Z" style="fill:${color};opacity:${lane.branchOnly ? 0.06 : 0.10}"></path>`);

    const hist = pts.filter(p => !p.forecast);
    const solidHist = hist.filter(p => !p.ghost);
    const fc = pts[pts.length - 1];
    const linePath = ps => ps.map((p, i) => `${i ? "L" : "M"} ${X(p).toFixed(2)} ${mapY(p.best).toFixed(2)}`).join(" ");
    // Full lanes draw a solid history line + markers; a fork lane (branchOnly) draws
    // only the dashed leg from its single anchor point to the scenario endpoint.
    if (!lane.branchOnly) {
      assert(solidHist.length > 0, "a growth line's ghost months follow no month of its history", {lane: lane.label});
      lines.push(`<path d="${linePath(solidHist)}" style="${solid}"></path>`);
      for (const p of hist) {
        // History points carry the master's authored ranges (kyoom bands,
        // fleet/rides corridors), not a computed 90% interval — that label
        // belongs to the forecast marker only. They are labelled by their
        // helmer: a scenario share is a forecast's (until 2026-10-03 every
        // Tesla point read "Tesla robotaxi (~95%) · ..."; audit #83). A ghost
        // or pending month's dot is faded (class month-ghost) and its tip
        // ends with the note its VMT chart's dot ends with, as on those
        // charts.
        const [best, lo, hi] = historyTipFigures(spec, p);
        const tip = [`${lane.helmer} · ${p.month}\n${spec.valueLabel}: ${best}\nRange: ${lo} – ${hi}`, p.detail, p.note].filter(Boolean).join("\n");
        if (p.paceRange) {
          const x = X(p), left = (x - 4).toFixed(2), right = (x + 4).toFixed(2);
          const low = mapY(p.paceRange.lo).toFixed(2), high = mapY(p.paceRange.hi).toFixed(2);
          const bar = `M ${left} ${low} H ${right} M ${x.toFixed(2)} ${low} V ${high} M ${left} ${high} H ${right}`;
          marks.push(`<path class="month-err fleet-pace" d="${bar}" style="stroke:${color};fill:none"></path>`);
        }
        marks.push(`<circle${p.ghost ? ' class="month-ghost"' : ""} cx="${X(p).toFixed(2)}" cy="${mapY(p.best).toFixed(2)}" r="3.3" style="fill:${color}"></circle>`);
        targets.push({x: X(p), y: mapY(p.best), tip, name: tip});
      }
    }
    // The dashed leg runs from where the solid line ends (a fork's lone
    // anchor, when it is no ghost) through the ghost months' faded dots to the
    // forecast.
    lines.push(`<path d="${linePath([...solidHist.slice(-1), ...hist.filter(p => p.ghost), fc])}" style="${dashedStroke}"></path>`);
    const fx = X(fc);
    marks.push(`
      <line class="month-err" x1="${fx.toFixed(2)}" y1="${mapY(fc.lo).toFixed(2)}" x2="${fx.toFixed(2)}" y2="${mapY(fc.hi).toFixed(2)}" style="stroke:${color}"></line>
      <circle cx="${fx.toFixed(2)}" cy="${mapY(fc.best).toFixed(2)}" r="4" class="month-dot" style="fill:var(--card);stroke:${color}"></circle>`);
    const forecastTip = `${lane.label} · ${GROWTH_FORECAST_DATE} (forecast)\n${forecastQuantilesText(spec, fc.best, fc.lo, fc.hi)}`;
    targets.push({x: fx, y: mapY(fc.best), tip: forecastTip, name: forecastTip});
  }

  return `
    ${renderGrowthMetricToggle()}
    ${fleetCurveLegend(lanes.map(l => ({color: l.color, legendLabel: l.label})))}
    <p class="month-note">${growthScenarioNote(lanes)}</p>
    <p class="month-note">${spec.note}</p>
    <svg class="month-svg" viewBox="0 0 ${svgW} ${svgH}" role="figure" aria-label="${escAttr(spec.yLabel)}">
      <defs><clipPath id="fleet-ts-clip"><rect x="${mLeft}" y="${mTop}" width="${pW}" height="${pH}"></rect></clipPath></defs>
      <g clip-path="url(#fleet-ts-clip)">
      ${bands.join("")}
      ${lines.join("")}
      ${marks.join("")}
      </g>
      ${drawSingleMonthAxes(months, svgH, mLeft, mTop, pW, pH, mapX, yTicks, mapY, spec.fmt, spec.yLabel)}
      ${hitCircles(targets)}
    </svg>
  `;
}

// The metric's y-ticks, clipped to its [yMin, yMax] so none draw off-axis.
function growthYTicks(spec) {
  return spec.yTicks.filter(t => t >= spec.yMin && t <= spec.yMax);
}

const GROWTH_METRIC_KEYS = ["fleet", "rides", "miles"];
// Radio toggle for the growth extrapolator's metric. Re-renders only the chart on
// change (the toggle markup itself is re-emitted by renderFleetTimeSeriesChart, so
// the handlers are rebound each render — same lightweight pattern as the chart's
// own dots).
function renderGrowthMetricToggle() {
  return `<div class="month-legend" id="growth-metric-toggle">${
    GROWTH_METRIC_KEYS.map(key => `
      <label class="month-legend-item">
        <input type="radio" name="growth-metric" data-focus-key="growth-${key}" value="${key}" ${key === selectedGrowthMetric ? "checked" : ""}>
        ${growthMetricSpec(key).label}
      </label>`).join("")
  }</div>`;
}

// Bind the (re-emitted) growth-metric radios via event delegation on the chart
// container, so a re-render doesn't strand the listener. The toggle drives BOTH the
// trajectory and the distribution below it. One listener, set once.
function initGrowthMetricToggle() {
  byId("chart-fleet-timeseries").addEventListener("change", e => {
    const value = e.target.value;
    assert(GROWTH_METRIC_KEYS.includes(value), "unknown growth metric toggle", {value});
    selectedGrowthMetric = value;
    rerenderKeepingFocus(() => {
      byId("chart-fleet-timeseries").innerHTML = renderFleetTimeSeriesChart();
      byId("chart-fleet-forecast").innerHTML = renderFleetForecastChart();
    });
    syncUrlState();
  });
}

// The months a window shows, as a test of a month: the window's own (its
// analysis months, <months>), and, when the window ends at the slider's last
// month (the newest month of vmtRows), every later month too: such a window
// runs to the present, and the months after its last are the ones no rate
// counts yet. A window that ends earlier is a stretch of the past and shows
// only its own months. The VMT charts and the VMT sources table follow it for
// the second segment's rows (windowGhostRows: the pending line-months' and
// the ghost months'), and the incident browser for the pending incidents
// (windowPendingIncidents). Until 2026-11-21 a window ending at the newest
// NHTSA month showed every ghost row, and another none; the ghost rows were
// then all after every window.
function windowShows(months) {
  const analysisMonths = vmtMonthList();
  const first = months[0], last = months[months.length - 1];
  const openEnded = last === analysisMonths[analysisMonths.length - 1];
  return month => month >= first && (openEnded || month <= last);
}
function windowGhostRows(months) {
  return ghostVmtRows.filter(row => windowShows(months)(row.month));
}
function windowPendingIncidents(months) {
  return pendingIncidents.filter(inc => windowShows(months)(monthKeyFromIncidentLabel(inc.date)));
}

// A company's own VMT chart: its one line, on its own linear axis.
function renderHelmerMonthlyChart(globalSeries, helmer) {
  // One company's chart (its figure says whose), so a mark's name is its tip.
  return renderVmtChart(globalSeries, [helmer], yLabel => `${helmerLabel(helmer)} ${yLabel}`, (h, tip) => tip).svg;
}

// The combined VMT chart, last in its section (2026-10-24): every checked
// line (ADS_SERIES: each company, and Tesla's no-monitor line) on one linear
// axis, under their legend chips, a line with no months in the window grayed
// (as on the MPI and distribution charts). Its figure names no one line, so
// each mark is named for its line (seriesMarkName).
function renderCombinedVmtChart(globalSeries) {
  const lines = ADS_SERIES.filter(helmer => monthHelmerEnabled[helmer]);
  const {svg, emptyHelmers} = renderVmtChart(globalSeries, lines, yLabel => yLabel, seriesMarkName);
  return `
    ${helmerChipLegend(lines, emptyHelmers)}
    ${svg}`;
}

// A VMT chart: each of <helmers> (ADS_SERIES keys) as a line with its months'
// ranges as error bars, on one linear axis from 0, over the window's months in
// which any of them has VMT. <figureName> names the figure from its axis
// title; <markName> names a mark from its line and its tip.
function renderVmtChart(globalSeries, helmers, figureName, markName) {
  // Each line's row by month: its analysis months in the window, then the
  // rows of the second segment that the window shows (windowGhostRows: its
  // pending months and the ghost months), each flagged ghost, with the note
  // its dot's tooltip ends with and the fields a VMT chart reads from a month.
  // Until 2026-11-21 a ghost month was a point of its own after the window's
  // (ghostPoints), every line's row in it a ghost row; a pending row sits in
  // a month in which another line can have an analysis row, so the flag is
  // the row's.
  const ghostRows = windowGhostRows(globalSeries.months);
  const byMonth = helmers.map(helmer => new Map([
    ...globalSeries.points.filter(point => point.helmers[helmer] !== null).map(point => [point.month, point.helmers[helmer]]),
    ...ghostRows.filter(row => row.helmer === helmer).map(row => [row.month, {
      ghost: true, note: row.note,
      vmtMonthMin: row.vmtMin, vmtMonthBest: row.vmtBest, vmtMonthMax: row.vmtMax,
      vmtCume: row.vmtCume, kyoomMin: row.kyoomMin, kyoomMax: row.kyoomMax,
    }]),
  ]));
  // The months in which any of these lines has a row. With none in range the
  // chart falls back to the window's months, so it still renders as empty
  // axes instead of vanishing (Anti-Magic Principle). The line/mark loops
  // skip the months a line has no row for, so it stays one path.
  const present = [...new Set(byMonth.flatMap(rows => [...rows.keys()]))].sort();
  const series = {months: present.length > 0 ? present : globalSeries.months};
  const svgW = chartViewW;
  const svgH = 250;
  const mRight = 24;
  const mTop = 14;
  const mBot = 48;
  const pH = svgH - mTop - mBot;
  const rowsOf = byMonth.map(rows => series.months.map(month => rows.get(month)));
  // Monthly vs cumulative VMT view (global toggle). Cumulative plots the kyoom
  // band, which is monotone, so its floors don't wiggle like the monthly bars.
  const best = row => vmtCumulative ? row.vmtCume : row.vmtMonthBest;
  const lo = row => vmtCumulative ? row.kyoomMin : row.vmtMonthMin;
  const hi = row => vmtCumulative ? row.kyoomMax : row.vmtMonthMax;
  const yLabel = vmtCumulative ? "Cumulative VMT" : "Vehicle Miles Traveled (VMT)";
  // 0 with no rows in the window: the empty axes are labelled "0" alone (linearTicks).
  const vmtMax = Math.max(0, ...rowsOf.flat().map(row => row ? hi(row) : 0));
  const yTicks = linearTicks(0, vmtMax, 4);
  const mLeft = axisLeftMargin(yTicks.map(fmtMiles));
  const pW = svgW - mLeft - mRight;
  const xPad = 28; // match the cross-helmer MPI chart's edge inset
  const mapX = monthColumnX(series.months.length, mLeft + xPad, mLeft + pW - xPad);
  // The axis tops out at its last tick (linearTicks), at or above vmtMax.
  const mapVmtY = y => scaleLinear(y, 0, yTicks[yTicks.length - 1], mTop + pH, mTop);
  // The incident count on the miles' basis: the month's, or (cumulative
  // view) all through it, as vmtCume is.
  const incidentsOf = row => vmtCumulative ? row.incidentsCume : row.incidents.total;
  // The partial-count note (partialCountLine) describes the month's own count,
  // so only the monthly view's tooltips carry it (decision #35 of the
  // 2026-10-04 audit, the human's "Monthly view only"): under the cumulative
  // view's running total, Waymo's 2026-09 read "2,135 incidents / Count above
  // only includes incidents received by 2026-09-15: ~8% of the month's
  // eventual incidents" until 2026-10-31.
  const partialOf = row => vmtCumulative ? "" : partialCountLine(row, false);

  // Each line's error bars, its path, then its dots and (hitCircles, over
  // every line's) each month's targets: its range's low and high ends, then
  // its dot, so the Tab order walks month by month and the dot wins where its
  // ends lie under it.
  // A pending or ghost month's marks are faded (class month-ghost), grayed
  // rather than dropped (Anti-Magic Principle).
  const fade = row => row.ghost ? " month-ghost" : "";
  const errs = [], vmtPaths = [], dots = [], targets = [];
  helmers.forEach((helmer, h) => {
    const rows = rowsOf[h];
    const vmtColor = HELMER_COLORS[helmer];
    for (let i = 0; i < series.months.length; i++) {
      const row = rows[i];
      if (!row) continue; // no row for this helmer this month
      const cx = mapX(i);
      const yLo = mapVmtY(lo(row));
      const yHi = mapVmtY(hi(row));
      errs.push(`
      <line class="month-err${fade(row)}" x1="${cx.toFixed(2)}" y1="${yLo.toFixed(2)}" x2="${cx.toFixed(2)}" y2="${yHi.toFixed(2)}" style="stroke:${vmtColor}"></line>
      <line class="month-err${fade(row)}" x1="${(cx - 4).toFixed(2)}" y1="${yLo.toFixed(2)}" x2="${(cx + 4).toFixed(2)}" y2="${yLo.toFixed(2)}" style="stroke:${vmtColor}"></line>
      <line class="month-err${fade(row)}" x1="${(cx - 4).toFixed(2)}" y1="${yHi.toFixed(2)}" x2="${(cx + 4).toFixed(2)}" y2="${yHi.toFixed(2)}" style="stroke:${vmtColor}"></line>
    `);
    }

    // The line through the line's analysis months; where the chart continues
    // into its pending and ghost months, a faded dashed stretch runs on from
    // the last analysis month's point through theirs (from the first of
    // theirs, in a window that holds none of the line's analysis months: the
    // slider's last month alone, for a line pending in it).
    const drawn = series.months.map((_, i) => i).filter(i => rows[i]);
    const solid = drawn.filter(i => !rows[i].ghost);
    const ghost = drawn.filter(i => rows[i].ghost);
    assert(ghost.every(i => solid.every(j => j < i)), "a VMT chart's pending and ghost months must follow its line's analysis months", {helmer});
    const linePath = idx => idx.map((i, n) => `${n ? "L" : "M"} ${mapX(i).toFixed(2)} ${mapVmtY(best(rows[i])).toFixed(2)}`).join(" ");
    vmtPaths.push(`<path class="month-vmt-line" d="${linePath(solid)}" style="stroke:${vmtColor}"></path>`);
    if (ghost.length > 0) {
      vmtPaths.push(`<path class="month-vmt-line month-ghost" d="${linePath([...solid.slice(-1), ...ghost])}" style="stroke:${vmtColor}"></path>`);
    }

    rows.forEach((row, i) => {
      if (!row) return;
      const x = mapX(i);
      const y = mapVmtY(best(row));
      dots.push(`<circle class="month-dot${fade(row)}" cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="3.3" style="fill:${vmtColor}"></circle>`);
      const month = series.months[i];
      // A pending or ghost month has no incident count: its tooltip says
      // what the month is instead (the row's note).
      const low = vmtEndTooltip(month, lo(row), VMT_RANGE_EDGE.lo);
      const high = vmtEndTooltip(month, hi(row), VMT_RANGE_EDGE.hi);
      const dot = row.ghost
        ? vmtGhostTooltip(month, best(row), lo(row), hi(row), row.note)
        : vmtDotTooltip(month, best(row), lo(row), hi(row), incidentsOf(row)) + partialOf(row);
      targets.push(
        {x, y: mapVmtY(lo(row)), tip: low, name: markName(helmer, low)},
        {x, y: mapVmtY(hi(row)), tip: high, name: markName(helmer, high)},
        {x, y, tip: dot, name: markName(helmer, dot)},
      );
    });
  });
  const vmtMarks = dots.join("") + hitCircles(targets);

  const svg = `
    <svg class="month-svg" viewBox="0 0 ${svgW} ${svgH}" role="figure" aria-label="${escAttr(figureName(yLabel))}">
      ${errs.join("")}
      ${vmtPaths.join("")}
      ${vmtMarks}
      ${drawSingleMonthAxes(
        series.months, svgH, mLeft, mTop, pW, pH, mapX, yTicks, mapVmtY, fmtMiles,
        yLabel,
      )}
    </svg>
  `;
  const emptyHelmers = new Set(helmers.filter((_, i) => byMonth[i].size === 0));
  return {svg, emptyHelmers};
}

// A summary card's multiplier against the human benchmark
// (multiplierInterval's median): "6.01x" in the one ratio format (fmtRatio),
// colored by its 95% interval as printed (ratioShown): safer when the
// interval's low end is above 1x, worse when its high end is below 1x,
// uncolored when it holds 1x; at k = 0 the prior-only marking instead of a
// color. Until 2026-11-17 colored by the multiplier alone, safer from 1x up.
function cardMultSpan(mult, k) {
  const text = `${fmtRatio(mult.median)}x`;
  const marks = priorOnlyMarks(k, text);
  const verdict = ratioShown(mult.lo) > 1 ? " safer" : ratioShown(mult.hi) < 1 ? " worse" : "";
  return `<span class="mpi-card-mult${marks.cls || verdict}"${marks.attrs}>${text}</span>`;
}

// What an estimate "if human cars were empty as often" rests on, for a line
// and a metric: the tooltip of the [?] after it, an agent's words, so it opens
// with AI_TEXT_PREFIX. The range prints to three significant figures, as the
// human bands are authored.
function ifEmptyHint(row, metricKey) {
  const human = METRIC_BY_KEY[metricKey].humanMPI.HumansAV, moved = bandIfEmpty(metricKey, row.emptyShare), inside = INSIDE_ONLY[metricKey];
  const pct = share => `${Math.round(100 * share)}%`, miles = band => `${fmtWhole(sigFigs(band.lo, 3))} \u2013 ${fmtWhole(sigFigs(band.hi, 3))}`;
  const tip = `${AI_TEXT_PREFIX}A human car always holds its driver. A robotaxi is often empty, and an empty car has nobody inside to hurt. Nobody, not even a safety monitor, was aboard in ${fmtCount(row.empty)} of the ${fmtCount(row.aboard + row.empty)} crashes here whose reports say who was, so ${pct(row.emptyShare.lo)} to ${pct(row.emptyShare.hi)} of these miles are taken to be empty. In ${pct(inside.lo)} to ${pct(inside.hi)} of the human crashes this metric counts, everyone harmed was in that car, so with nobody in it the crash would not count. If human cars were empty as often, the human range would be ${miles(moved)} MPI, not ${miles(human)}. This is an estimate and may not take out the whole effect.`;
  return ` <span class="if-empty-hint"${htmlTipAttrs(tip, tip)}><span aria-hidden="true">[?]</span></span>`;
}
// The card's line under a multiple of a metric that counts people hurt: the
// multiple and its 95% interval if human cars were empty as often, printed,
// colored and marked as the multiple above it is (cardMultSpan).
function ifEmptyLine(row, metricKey) {
  const est = row.mpiEstimates[metricKey], mult = multiplierInterval(est, bandIfEmpty(metricKey, row.emptyShare));
  return `<div class="mpi-card-if-empty"><span class="ai-text">Estimate if human cars were empty as often:</span> <span class="mpi-card-whole">${cardMultSpan(mult, est.k)} (${fmtRatio(mult.lo)}x \u2013 ${fmtRatio(mult.hi)}x)</span>${ifEmptyHint(row, metricKey)}</div>`;
}
// The stress table's mark on a verdict that would change if human cars were
// empty as often: the verdict it would be, and how few or many injury crashes
// the row rests on (every one of these metrics counts some of them).
function ifEmptyMark(row, stress) {
  return `<div class="stress-if-empty">${stressBadge(STRESS_VERDICT_META[stress.ifEmptyKey], stress.av.k)} <span class="ai-text">if human cars were empty as often; rests on ${splur(row.incInjury, "injury crash", "injury crashes")}</span>${ifEmptyHint(row, stress.metric.key)}</div>`;
}

// The VMT line of a company's card when the window holds none of its miles.
const NO_MILES_NOTE = "No miles in this window";
function renderMpiSummaryCards(series) {
  const rows = windowSummaryRows(series);
  return rows.map(row => {
    const fiveDayLabels = METRIC_DEFS.filter(m => m.fiveDay).map(m => m.cardLabel.toLowerCase()).join(", ");
    const fiveDayLine = est => `${AI_TEXT_PREFIX}Five-day-tracked VMT denominator (${fiveDayLabels}: raw VMT, with a month that a company's own list of its crashes covers counted at the share of its miles driven through the list's date): ${fmtWhole(est.vmtBest)} (${fmtWhole(est.vmtMin)} \u2013 ${fmtWhole(est.vmtMax)}).`;
    // The tooltip states the denominators only; the per-month VMT rationales
    // are in the sanity section's VMT-sources table (embedded here they made
    // the tooltip 7,000-8,700px tall).
    // The value on one line and its range on the next (until 2026-11-17 the
    // range sat in parentheses beside it), the range only when the band has
    // width, as before.
    const effectiveVmtLine = () => {
      const tip = `Effective VMT = estimated miles times estimated reporting completeness for months whose incident reports are still arriving; raw window VMT for comparison: ${fmtWhole(row.vmtRawBest)}. ${fiveDayLine(row.mpiEstimates.fatality)}`;
      const shown = [`Effective VMT: ${fmtWhole(row.vmtBest)}`,
        ...(row.vmtMin !== row.vmtBest || row.vmtMax !== row.vmtBest ? [`Range: ${fmtWhole(row.vmtMin)} \u2013 ${fmtWhole(row.vmtMax)}`] : [])];
      // The space before the break shows nothing (a line's trailing space is
      // dropped) but keeps the lines apart in the element's text, as in its
      // name (tooltip-keyboard.qual reads what a target shows from its text).
      return `<div class="mpi-card-vmt"${htmlTipAttrs(`${shown.join(" ")} ${tip}`, tip)}>${shown.join(" <br>")}</div>`;
    };
    const noMilesLine = `<div class="mpi-card-vmt">${NO_MILES_NOTE}</div>`;
    // Each source once, by URL (one label per URL: BENCHMARK_SOURCES).
    const benchmarksLine = `<div class="mpi-card-vmt">Benchmarks: ${[...new Set(METRIC_DEFS.map(m => m.humanMPI && m.humanMPI[row.helmer]).filter(Boolean).flatMap(h => h.srcLinks))].map(sourceLink).join(SOURCE_LIST_SEP)}</div>`;
    // Branch on the cohort, not on vmtBest > 0: an ADS helmer with no VMT in
    // the window used to fall into the human-cohort template and render a
    // dangling "Benchmarks:" with an empty list (2026-09-26).
    const vmtLine = HUMAN_HELMERS.includes(row.helmer) ? benchmarksLine
      : row.vmtBest > 0 ? effectiveVmtLine() : noMilesLine;
    // Until 2026-11-17 a line under the VMT gave the All-incidents stress
    // verdict, the line's 95% CI over the human band's ends (headed "All
    // incidents:", CARD_STRESS_LABEL); the human's layout of that day dropped
    // it, each multiplier carrying its own 95% interval, and the verdicts stay
    // in the sensitivity table.
    // An unchecked helmer's card stays, grayed (class unchecked), as the
    // other views gray rather than drop; until 2026-10-03 every card rendered
    // ungrayed whatever was checked, even with nothing checked (audit #67).
    return `
      <div class="mpi-card${monthHelmerEnabled[row.helmer] ? "" : " unchecked"}" style="border-left-color:${HELMER_COLORS[row.helmer]}">
        <div class="mpi-card-helmer">${helmerLabel(row.helmer)}</div>
        ${vmtLine}
        ${METRIC_DEFS.map(m => {
          const est = row.mpiEstimates[m.key];
          if (!est) return "";
          const hl = m.key === selectedMetricKey ? " highlighted" : "";
          const humanBench = m.humanMPI && m.humanMPI[row.helmer]; // this row's cohort (human cards)
          const humanRef = m.humanMPI && m.humanMPI.HumansAV; // ADS "Nx vs humans" baseline
          // The multiplier and its 95% interval (multiplierInterval: the
          // median and 95% interval of the line's MPI over the human MPI),
          // the multiplier in parentheses after the MPI and its interval in
          // parentheses after the MPI's 95% CI, in the human's layout of
          // 2026-11-17 (until then the multiplier alone, the line's median
          // over the band's geometric middle). It prints in the one ratio
          // format (fmtRatio); its color follows its interval as printed
          // (cardMultSpan); a multiplier resting on zero incidents gets the
          // prior-only marking instead of a color (audit #16, #55).
          // (est.k === null excludes the human cards.)
          // Each figure and its pair stay on one line (mpi-card-whole): the
          // MPI with its multiplier, the CI, and the multiplier's interval,
          // so that a line too long for the card breaks between them.
          const mult = (humanRef && est.k !== null) ? multiplierInterval(est, humanRef) : null;
          const [multStr, multRange] = mult === null ? ["", ""]
            : [` (${cardMultSpan(mult, est.k)})`, ` <span class="mpi-card-whole">(${fmtRatio(mult.lo)}x \u2013 ${fmtRatio(mult.hi)}x)</span>`];
          // The metrics that count people hurt also get the multiple if human
          // cars were empty as often as this line's.
          const emptyLine = mult === null || INSIDE_ONLY[m.key].hi === 0 ? "" : ifEmptyLine(row, m.key);
          const kLine = est.k !== null ? `${countHtml(m, splur(est.k, "incident"))} \u2192 ` : "";
          const ciLabel = est.k !== null ? "95% CI" : "Range";
          const srcLine = (est.k === null && humanBench)
            ? `<div class="mpi-card-sources">${humanBench.srcLinks.map(sourceLink).join(SOURCE_LIST_SEP)}</div>`
            : "";
          // The "[?]" only marks the hint, so the hint is named by its
          // derivation alone and the glyph is hidden from assistive technology
          // (until 2026-10-04 it read "[?]" glued to the derivation; audit #63).
          // An AI's src opens with AI_TEXT_PREFIX there (srcTipText).
          const srcHint = (est.k === null && humanBench && humanBench.src)
            ? ` <span class="mpi-card-src"${htmlTipAttrs(srcTipText(humanBench), srcTipText(humanBench))}><span aria-hidden="true">[?]</span></span>`
            : "";
          return `
          <div class="mpi-card-metric${m.primary ? " primary" : ""}${hl}" data-metric="${m.key}">
            <div>${m.cardLabel}: ${kLine}<span class="mpi-card-whole"><span class="mpi-card-mpi">${fmtWhole(est.postMedian)} MPI</span>${multStr}</span></div>
            <div class="mpi-card-ci">${ciLabel}: <span class="mpi-card-whole">${fmtWhole(est.lo)} \u2013 ${fmtWhole(est.hi)}</span>${multRange}${srcHint}</div>
            ${emptyLine}
            ${srcLine}
          </div>`;
        }).join("")}
      </div>
    `;
  }).join("");
}

function renderStressTestTable(series) {
  const rows = windowSummaryRows(series).filter(r => r.vmtBest > 0);
  const body = rows.flatMap(row =>
    METRIC_KEYS.filter(metricKey => row.mpiEstimates[metricKey] !== null).map(metricKey => {
      const stress = helmerHumanStress(row, metricKey);
      return `<tr>
        <td>${escHtml(helmerLabel(row.helmer))}</td>
        <td>${escHtml(stress.metric.cardLabel)}</td>
        <td class="num">${countHtml(stress.metric, fmtCount(stress.av.k))}</td>
        <td class="num pair"><span>${fmtWhole(stress.av.postMedian)};</span> <span>${fmtWhole(stress.av.lo)} \u2013 ${fmtWhole(stress.av.hi)}</span></td>
        <td class="num">${fmtWhole(stress.human.lo)} \u2013 ${fmtWhole(stress.human.hi)}</td>
        <td class="num">${fmtRatio(stress.ratioLo)}x \u2013 ${fmtRatio(stress.ratioHi)}x</td>
        <td>${stressBadge(stress, stress.av.k)}${stress.ifEmptyKey === stress.verdictKey ? "" : ifEmptyMark(row, stress)}</td>
      </tr>`;
    })
  ).join("");
  // Faultfrac sensitivity sub-table.
  const faultRows = rows
    .filter(row => row.mpiEstimates.atfault !== null)
    .map(row => {
      const stress = helmerHumanStress(row, "atfault");
      const flip = faultFlipMultiplier(stress.av, stress.human, row.incTotal);
      const multCell = flip === null ? "—"
        : flip.mult === Infinity ? "∞"
        : `${fmtRatio(flip.mult)}x`;
      const flippedCell = flip === null || flip.flipped === null ? "—"
        : `<span class="stress-badge ${STRESS_VERDICT_META[flip.flipped].className}">${STRESS_VERDICT_META[flip.flipped].label}</span>`;
      return `<tr>
        <td>${escHtml(helmerLabel(row.helmer))}</td>
        <td class="num">${fmtCount(stress.av.k)}</td>
        <td>${stressBadge(stress, stress.av.k)}</td>
        <td class="num">${multCell}</td>
        <td>${flippedCell}</td>
      </tr>`;
    }).join("");
  const faultSensitivity = `
    <p>
How wrong Claude's fault judgments would have to be to change the verdicts.
The multiplier is the smallest factor that the true at-fault fraction would need to exceed the judged at-fault fraction before changing the at-fault verdict.
(We're defining fault as the probability, as judged by Claude from the incident narrative, that an expert human driver would've avoided the collision. And in the case of humans, we conservatively only count crashes where the insurer paid for someone else's damage.)
<!-- Claude: the human band bounds the same quantity: its low edge takes every crash to be the driver's fault, and its high edge counts only crashes where an insurer paid for damage the driver did to someone else's property. -->
    </p>
    <div class="table-wrap"><table class="source-table stress-table" id="sanity-fault-flip">
      <thead><tr><th>Company</th><th class="num">Judged fault</th><th>Current verdict</th><th class="num">Flip multiplier</th><th>Verdict after flip</th></tr></thead>
      <tbody>${faultRows}</tbody>
    </table></div>`;
  return `
    <h3>Sensitivity analysis</h3>
    <p>
The "AV/human ratio" column gives the possible range for that ratio based on the confidence intervals.
If the whole range is above 1, we call that "robustly safer".
    </p>
    <div class="table-wrap"><table class="source-table stress-table" id="sanity-stress">
      <thead><tr><th>Company</th><th>Metric</th><th class="num">k</th><th class="num">MPI AV (median; 95%)</th><th class="num">Human MPI (AV cities)</th><th class="num">AV/human ratio</th><th>Verdict</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    ${faultSensitivity}`;
}

function renderHumanBenchmarkTable() {
  const rows = HUMAN_HELMERS.flatMap(hh => METRIC_DEFS
    .filter(m => m.humanMPI && m.humanMPI[hh])
    .map(m => {
      const h = m.humanMPI[hh];
      // An AI's src (srcAiText) renders as AI text, the human's as plain text
      // (the one branch); the links after it are not AI text.
      const src = h.srcAiText === true ? `<span class="ai-text">${escHtml(h.src)}</span>` : escHtml(h.src);
      const derivation = `${src} (${h.srcLinks.map(sourceLink).join(SOURCE_LIST_SEP)})`;
      // srcNote: a note on the derivation, after its links, as plain text:
      // both srcNotes are the human's translations (the table rendered them
      // as AI text until 2026-11-03; open question 33).
      const note = h.srcNote === undefined ? "" : ` ${escHtml(h.srcNote)}`;
      return `<tr><td>${escHtml(helmerLabel(hh))}</td><td>${escHtml(m.cardLabel)}</td><td class="num">${fmtMiles(h.lo)}</td><td class="num">${fmtMiles(h.hi)}</td><td class="derivation">${derivation}${note}</td></tr>`;
    })).join("");
  return `
    <h3>Specific human benchmark derivations</h3>
    <p>
Sources: Kusano et al, Waymo's safety impact page, FARS.
This differs from Waymo's location-adjusted safety-impact methodology.
The all-incidents comparison is broader than Waymo's surface-street, injury-focused numbers.
    </p>
    <div class="table-wrap"><table class="source-table" id="sanity-benchmarks">
      <thead><tr><th>Cohort</th><th>Metric</th><th class="num">Low MPI</th><th class="num">High MPI</th><th>Derivation</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

// A re-render replaces the controls it draws, so the control a keyboard user
// had just operated was detached and focus fell to <body>: the next Tab
// started the group over, and a second Enter on a sort header or a second
// arrow key in a radio group did nothing (until 2026-10-03). A control a
// re-render replaces carries data-focus-key, a name unique on the page that
// the re-render gives its replacement too; this hands focus from the one to
// the other. Keyed are the helmer checkboxes, the metric select, the date
// sliders, the incident filters, sort headers and narrative toggles, the
// growth radios, and the market links, status and refresh button. Until
// 2026-10-04 the sliders, the narratives and the market links had no key, so
// focus on a market link fell to <body> whenever a market refresh landed
// (audit #17). Focus on an element with no key (a chart mark, a card's
// tooltip target) still falls to <body> when its re-render replaces it; focus
// on an element the render does not replace stays where it is.
//
// A helmer checkbox, a sort header's button or an incident filter that a
// click operates takes focus before the page redraws around it, as Chromium
// and Firefox give a clicked button or labelled checkbox focus themselves.
// WebKit gives a clicked control no focus and drops the focus it had to
// <body> on the mousedown, before any redraw, so in WebKit a click on a
// helmer label, a sort header or a filter lost the focus a slider or a
// narrative held (audit #17); and a filter that hid the focused narrative's
// row would leave nothing to hand focus to.
//
// The replacement shows a focus ring exactly when the reader's last input was
// a key press (lastInputWasKey), as :focus-visible does for focus a reader
// gives. Left to each engine's own guess for a script's focus(), WebKit drew a
// ring on a helmer checkbox whose label a mouse clicked or a finger tapped,
// and Chromium and Firefox drew none (found in review, 2026-10-05). Nor can
// the replaced control's own :focus-visible be passed on: WebKit does not set
// it on a radio an arrow key moves to, and the growth radios lost their ring.
function rerenderKeepingFocus(render) {
  const key = document.activeElement.getAttribute("data-focus-key");
  render();
  if (key === null) return;
  const matches = document.querySelectorAll(`[data-focus-key="${key}"]`);
  assert(matches.length === 1, "a re-render must leave exactly one control with the focused control's key", {key, found: matches.length});
  matches[0].focus({preventScroll: true, focusVisible: lastInputWasKey});
}

// Whether the reader's last input was a key press (true) or a pointer's
// press (false: a mouse button, a finger or a pen), recorded before the
// page's own handlers see it (capture phase). rerenderKeepingFocus gives a
// focus ring by it.
let lastInputWasKey = false;
function initInputModality() {
  document.addEventListener("keydown", () => { lastInputWasKey = true; }, true);
  document.addEventListener("pointerdown", () => { lastInputWasKey = false; }, true);
}

// What the checked helmers and the selected metric decide: the legends (the
// CI fan's stripes are the checked helmers'), the charts, the cards and the
// headings, and the URL. The month series, the date slider, the sanity
// section and the incident browser depend on neither (selection-redraw.qual
// rebuilds them under every helmer and metric), so a checkbox or the metric
// select leaves them as they are. Until 2026-10-05 either change rebuilt
// them all (buildMonthlyViews): 0.5-0.8 s a click, ~2.3 s on a phone-class
// CPU, and every expanded narrative collapsed (audit #24).
function redrawSelection() {
  renderMonthlyLegends();
  renderWindowedViews();
  syncUrlState();
}

function renderMonthlyLegends() {
  byId("month-legend-mpi-helmers").innerHTML = ALL_HELMERS.map(helmer => `
    <label class="month-legend-item month-helmer-toggle" for="${monthHelmerToggleId(helmer)}">
      <input type="checkbox" id="${monthHelmerToggleId(helmer)}" data-focus-key="helmer-${helmer}" ${monthHelmerEnabled[helmer] ? "checked" : ""}>
      <span class="month-chip" style="background:${HELMER_COLORS[helmer]}"></span>${helmerLabel(helmer)}
    </label>
  `).join("");
  for (const helmer of ALL_HELMERS) {
    const input = byId(monthHelmerToggleId(helmer));
    input.addEventListener("change", () => {
      input.focus({preventScroll: true}); // the operated control takes focus (see rerenderKeepingFocus)
      monthHelmerEnabled[helmer] = input.checked;
      rerenderKeepingFocus(redrawSelection);
    });
  }

  byId("month-legend-mpi-lines").innerHTML = `
    <label class="month-legend-item metric-select" for="month-metric-select">Miles per
      <select id="month-metric-select" data-focus-key="metric">${METRIC_DEFS.map(metric =>
        `<option value="${metric.key}"${metric.key === selectedMetricKey ? " selected" : ""}>${metric.blank}</option>`
      ).join("")}</select>
      incident</label>
  `;
  byId("month-metric-select").addEventListener("change", e => {
    selectedMetricKey = e.target.value;
    rerenderKeepingFocus(redrawSelection);
  });

  // CI fan legend: multi-stripe swatches showing each helmer's color at the
  // band's rendered opacity level for each CI width (50%, 80%, 95%).
  const fanHelmers = includedHelmers();
  const fanLevels = CI_FAN_LEVELS.map((level, i) => {
    // The bands draw widest-first at 0.10 * (1 + li * 0.5) (li = reversed
    // index: 0.10 / 0.15 / 0.20 for 95 / 80 / 50%) and NEST, so the region a
    // viewer sees for the 50% band is the composite of all three layers. The
    // swatch shows that composite alpha, 1 - prod(1 - o), not the single layer
    // (which read about half as dark as the chart until 2026-09-04).
    const li = CI_FAN_LEVELS.length - 1 - i;
    let unseen = 1;
    for (let j = 0; j <= li; j++) unseen *= 1 - 0.10 * (1 + j * 0.5);
    const opacity = (1 - unseen).toFixed(3);
    const pct = Math.round(level * 100);
    // Build vertical stripe gradient from helmer colors
    const stripeW = 100 / fanHelmers.length;
    const stops = fanHelmers.map((c, j) => {
      const color = HELMER_COLORS[c];
      return `${color} ${(j * stripeW).toFixed(1)}% ${((j + 1) * stripeW).toFixed(1)}%`;
    }).join(", ");
    const grad = `linear-gradient(to right, ${stops})`;
    // The error bars draw the widest CI level, so its legend item also gets
    // the bar glyph.
    const barKey = i === CI_FAN_LEVELS.length - 1 ? '<span class="errbar-key"></span>' : "";
    return `
      <span class="month-legend-item">
        <span class="ci-fan-swatch" style="background:${grad};opacity:${opacity}"></span>${barKey}${pct}% CI
      </span>`;
  });
  byId("month-legend-ci-fan").innerHTML = fanLevels.join("");

  // Per-helmer VMT view toggle: monthly vs cumulative VMT. (Rule-8 deviation:
  // "Monthly VMT"/"Cumulative VMT" are the user's terms, kept English to match
  // the other VMT labels.) Lives outside renderWindowedViews so toggling it
  // doesn't rebuild the radios.
  byId("vmt-mode-toggle").innerHTML = `
    <label class="month-legend-item month-helmer-toggle" for="vmt-mode-monthly">
      <input type="radio" name="vmt-mode" id="vmt-mode-monthly" ${!vmtCumulative ? "checked" : ""}>
      Monthly VMT
    </label>
    <label class="month-legend-item month-helmer-toggle" for="vmt-mode-cumulative">
      <input type="radio" name="vmt-mode" id="vmt-mode-cumulative" ${vmtCumulative ? "checked" : ""}>
      Cumulative VMT
    </label>
  `;
  byId("vmt-mode-monthly").addEventListener("change", () => { vmtCumulative = false; renderWindowedViews(); syncUrlState(); });
  byId("vmt-mode-cumulative").addEventListener("change", () => { vmtCumulative = true; renderWindowedViews(); syncUrlState(); });
}

// A range thumb is var(--thumb) wide (style.css: 18px, 26px under a coarse
// pointer), so its centre travels from half that to the slider's width less
// half that; sliderAt maps a fraction of the series into that inset span, and
// sliderSpan a fraction's length. The default-start tick and the fill share
// them, so the fill runs from thumb centre to thumb centre (until 2026-10-03
// the fill ran on raw percentages and stuck 4px out past the thumb in a
// one-month window at either end of the series; audit #66). The width is the
// stylesheet's, read by the browser, so a thumb resized there moves the fill
// with it (until 2026-10-05 this file held its own 18, audit #67).
function sliderAt(frac) {
  return `calc(var(--thumb) / 2 + (100% - var(--thumb)) * ${frac.toFixed(4)})`;
}
function sliderSpan(frac) {
  return `calc((100% - var(--thumb)) * ${frac.toFixed(4)})`;
}

function renderDateRangeControls() {
  const container = byId("date-range-controls");
  const months = fullMonthSeries.months;
  const maxIdx = months.length - 1;
  const endIdx = Math.min(
    monthRangeEnd === Infinity ? maxIdx : monthRangeEnd, maxIdx);
  const startIdx = Math.min(monthRangeStart, endIdx);
  // A month's place along the slider (a one-month series has one place).
  const frac = i => maxIdx > 0 ? i / maxIdx : 0;
  const rangeLabel = startIdx === endIdx
    ? months[startIdx]
    : `${months[startIdx]} \u2014 ${months[endIdx]}`;
  // Tick mark at DEFAULT_START_MONTH (the default analysis-window start —
  // Tesla's VMT series begins there; Zoox's runs from 2024-05): its line on
  // the track, its label in a row of its own under the end labels, so the
  // three labels never meet. Until 2026-10-31 the label shared the end
  // labels' row and met the last month's at 320 CSS px ("2025-062026-09";
  // 2026-10-30 audit, ui-render-1).
  const defIdx = months.indexOf(DEFAULT_START_MONTH);
  const defFrac = defIdx >= 0 && maxIdx > 0 ? defIdx / maxIdx : -1;
  const [tickLine, tickLabel] = defFrac >= 0
    ? [`<div class="date-range-tick" style="left:${sliderAt(defFrac)}"><div class="date-range-tick-line"></div></div>`,
       `<span class="date-range-tick-label" style="left:${sliderAt(defFrac)}">${DEFAULT_START_MONTH}</span>`]
    : ["", ""];
  container.innerHTML = `
    <div class="date-range-header">
      <span class="date-range-label">${rangeLabel}</span>
    </div>
    <div class="date-range-slider">
      <div class="date-range-track"></div>
      <div class="date-range-fill" id="date-range-fill" style="left:${sliderAt(frac(startIdx))};width:${sliderSpan(frac(endIdx) - frac(startIdx))}"></div>
      ${tickLine}
      <span class="date-range-end-label min">${months[0]}</span>
      <span class="date-range-end-label max">${months[maxIdx]}</span>
      <input type="range" class="date-range-input date-range-input-min" id="date-range-min" data-focus-key="range-min"
             min="0" max="${maxIdx}" value="${startIdx}" step="1"
             aria-label="Start month" aria-valuetext="${months[startIdx]}">
      <input type="range" class="date-range-input date-range-input-max" id="date-range-max" data-focus-key="range-max"
             min="0" max="${maxIdx}" value="${endIdx}" step="1"
             aria-label="End month" aria-valuetext="${months[endIdx]}">
    </div>
    <div class="date-range-tick-row">${tickLabel}</div>
  `;
  const minInput = byId("date-range-min");
  const maxInput = byId("date-range-max");
  const fill = byId("date-range-fill");
  const label = container.querySelector(".date-range-label");
  // The window the two thumbs set: the start thumb's month to the end
  // thumb's, which the input handlers below keep in that order.
  function thumbWindow() {
    const a = Number(minInput.value), b = Number(maxInput.value);
    assert(a <= b, "date slider: the start thumb is past the end thumb", {a, b});
    return [a, b];
  }
  // While the two thumbs share a month, the one drawn on top is the one a
  // pointer grabs, and it must be one that can still move outward: the start
  // thumb in the slider's right half (it can move left), the end thumb in the
  // left half (style.css: start z-index 2, end 3). With crossing gone (below),
  // the end thumb on top of a window collapsed onto the last month could move
  // neither way, and nothing else on the slider reaches the start thumb.
  function stackThumbs() {
    minInput.style.zIndex = Number(minInput.value) > maxIdx / 2 ? "4" : "2";
  }
  stackThumbs();
  // The slider's views follow its thumbs in the next animation frame
  // (drawFrame): the charts and cards (renderWindowedViews) as the thumbs
  // move, and, on a release or a key press, the incident browser, the sanity
  // section and the URL (the commit), which a drag in progress must not
  // interrupt. A frame draws a window the charts do not already show and
  // commits one the commit's views do not, and however many input events
  // arrive between two frames, the next one does each at most once, for the
  // window the thumbs then hold. Until 2026-10-05 the input event drew on the
  // next frame and the change event committed at once, drawing again: a key
  // press drew the charts twice with identical markup and computed the
  // window's summary rows six times, a drag's release redrew the window its
  // last frame had drawn, and a held key's ~30 presses a second queued a
  // ~0.45 s commit each (~1.9 s at 4x CPU throttling), so the page went on
  // working ~13 s after the key came up (audit #23). Without
  // requestAnimationFrame (the quals' DOM stubs) a frame runs at once.
  // The address bar is written once per commit, after every view: WebKit
  // allows 100 history.replaceState calls in 10 s, and until 2026-10-04 a
  // commit wrote it twice, the first time before the sanity checks and the
  // incident browser were rebuilt, so on a held arrow key the 101st write
  // threw and left both on an older window (audit #10).
  let shownWindow = `${startIdx}.${endIdx}`;   // the charts' and cards' window
  let committedWindow = shownWindow;           // the incident browser's, the sanity section's and the URL's
  let commitWanted = false;
  let framePending = false;
  const nextFrame = typeof requestAnimationFrame === "function" ? requestAnimationFrame : fn => fn();
  // A frame takes up both requests before its work, so a throw in that work
  // (WebKit's SecurityError past 100 history.replaceState calls in 10 s,
  // audit #10) leaves neither pending: until 2026-10-05 (review) a commit
  // asked for before such a throw stayed asked for, and in WebKit past the
  // limit every frame of a later drag rebuilt the incident browser and the
  // sanity section.
  function drawFrame() {
    framePending = false;
    const [a, b] = thumbWindow();
    const thumbs = `${a}.${b}`;
    const commit = commitWanted && thumbs !== committedWindow;
    commitWanted = false;
    if (thumbs !== shownWindow) {
      shownWindow = thumbs;
      [monthRangeStart, monthRangeEnd] = [a, b];
      renderWindowedViews();
    }
    if (commit) {
      committedWindow = thumbs;
      buildSanityChecks();
      buildBrowser();
      syncUrlState();
    }
  }
  function requestFrame() {
    if (framePending) return;
    framePending = true;
    nextFrame(drawFrame);
  }
  // A release or a key press: commit in the next frame.
  function requestCommit() {
    commitWanted = true;
    requestFrame();
  }
  // A thumb moved: the slider itself follows at once, its views in the next
  // frame. A slider's value is an index into the month series; screen readers
  // announce the month instead (they read "47" until 2026-10-03).
  function updateLive() {
    minInput.setAttribute("aria-valuetext", months[Number(minInput.value)]);
    maxInput.setAttribute("aria-valuetext", months[Number(maxInput.value)]);
    const [a, b] = thumbWindow();
    fill.style.left = sliderAt(frac(a));
    fill.style.width = sliderSpan(frac(b) - frac(a));
    label.textContent = a === b ? months[a] : `${months[a]} \u2014 ${months[b]}`;
    stackThumbs();
    requestFrame();
  }
  // The thumbs cannot cross (the WAI-ARIA multi-thumb slider): a moved thumb
  // stops at the other, so "Start month" always holds the window's first
  // month and "End month" its last. Until 2026-10-04 they crossed, and after
  // a crossing "End month" announced the window's start and its arrow keys
  // moved it (audit #14).
  minInput.addEventListener("input", () => {
    minInput.value = String(Math.min(Number(minInput.value), Number(maxInput.value)));
    updateLive();
  });
  maxInput.addEventListener("input", () => {
    maxInput.value = String(Math.max(Number(maxInput.value), Number(minInput.value)));
    updateLive();
  });
  // A release commits on its pointerup as well as on the change event:
  // WebKit fires no change event for a drag that ends where the clamp above
  // stopped the thumb (it measures a change from the value a script last
  // assigned, here the clamp's), and until 2026-10-04 (reviewer) such a
  // release left the incident browser, the sanity section and the URL on the
  // old window while the slider and the charts showed the new one. Chromium
  // and Firefox fire both events, so a frame commits only a window the
  // commit's views do not already show (committedWindow: this render's, or
  // the last commit's).
  for (const input of [minInput, maxInput]) {
    input.addEventListener("change", requestCommit);
    input.addEventListener("pointerup", requestCommit);
  }

  // Drag the filled middle to slide the whole window at fixed width. The
  // endpoint thumbs (above, z-index 2/3) still drag independently.
  fill.style.cursor = "grab";
  let dragX = null, dragA = 0, dragB = 0;
  fill.addEventListener("pointerdown", (e) => {
    if (maxIdx <= 0) return;
    dragX = e.clientX;
    [dragA, dragB] = thumbWindow();
    fill.setPointerCapture(e.pointerId);
    fill.style.cursor = "grabbing";
    e.preventDefault();
  });
  fill.addEventListener("pointermove", (e) => {
    if (dragX === null) return;
    const sliderW = fill.parentElement.getBoundingClientRect().width;
    const delta = Math.round(((e.clientX - dragX) / sliderW) * maxIdx);
    const width = dragB - dragA;
    const a = Math.max(0, Math.min(dragA + delta, maxIdx - width));
    minInput.value = String(a);
    maxInput.value = String(a + width);
    updateLive();
  });
  const endDrag = () => {
    if (dragX === null) return;
    dragX = null;
    fill.style.cursor = "grab";
    requestCommit();
  };
  fill.addEventListener("pointerup", endDrag);
  fill.addEventListener("pointercancel", endDrag);
}

// Renders only the views that depend on the selected date window. Used both by
// the full rebuild and by the live slider drag, which re-slices the
// already-computed fullMonthSeries without rebuilding the slider, incident
// table, or URL (so an in-progress drag isn't interrupted).
function renderWindowedViews() {
  setDateWindow();
  drawWindowedViews();
}

// The selected date window as state: activeSeries, and the section headings
// that name it. Nothing here needs the charts' column (chartViewW), so init
// and buildMonthlyViews set the window before building the views that are
// not charts, and draw the charts last (audit 2026-10-04 #32).
function setDateWindow() {
  if (monthRangeStart === -1) { // resolve default start month on first build
    const idx = fullMonthSeries.months.indexOf(DEFAULT_START_MONTH);
    assert(idx >= 0, "DEFAULT_START_MONTH is not in the VMT month series",
      {DEFAULT_START_MONTH, first: fullMonthSeries.months[0]});
    monthRangeStart = idx;
  }
  const maxIdx = fullMonthSeries.months.length - 1;
  // Anti-Postel: a window index past the series fails here instead of being
  // silently narrowed to a one-month window (which it was until 2026-09-04).
  // Since 2026-10-03 d= names months and the URL parser rejects any month
  // outside the series, so a link can no longer get here; only code that
  // sets the indices wrongly can.
  assert(monthRangeStart <= maxIdx && (monthRangeEnd === Infinity || monthRangeEnd <= maxIdx),
    "date range index past the VMT month series", {monthRangeStart, monthRangeEnd, maxIdx});
  const endIdx = monthRangeEnd === Infinity ? maxIdx : monthRangeEnd;
  const startIdx = Math.min(monthRangeStart, endIdx);
  const isFullRange = startIdx === 0 && endIdx === maxIdx;
  byId("month-panel").classList.toggle("date-filtered", !isFullRange);
  activeSeries = isFullRange
    ? fullMonthSeries
    : sliceSeries(fullMonthSeries, startIdx, endIdx);
  // Section headers carry the (dynamic) chart titles so they stay visible when
  // a section is collapsed. Exact strings preserved from the former chart h3s.
  const metric = selectedMonthMetric();
  const {start, end} = seriesMonthBounds(activeSeries);
  byId("mpi-heading").textContent = `${metric.label} over time`;
  byId("dist-heading").textContent = `${metric.label} probability distributions using data from ${start} to ${end}`;
}

// The window's charts (drawn at chartViewW) and summary cards.
function drawWindowedViews() {
  byId("chart-mpi-all").innerHTML = renderAllHelmersMpiChart(activeSeries);
  // Pools the slider-selected window; narrow the date range to weight recent
  // data. The monthly chart above shows how the rate moves over time.
  byId("chart-distributions").innerHTML = renderDistributionChart(activeSeries);
  byId("mpi-summary-cards").innerHTML = `<div class="mpi-cards">${renderMpiSummaryCards(activeSeries)}</div>`;
  byId("chart-helmer-series").innerHTML = ADS_SERIES
    .filter(helmer => monthHelmerEnabled[helmer])
    .map(helmer => `
    <div class="month-chart">
      <h3>${helmerLabel(helmer)}</h3>
      ${renderHelmerMonthlyChart(activeSeries, helmer)}
    </div>
  `).join("");
  byId("chart-vmt-combined").innerHTML = renderCombinedVmtChart(activeSeries);
}

function buildMonthlyViews() {
  fullMonthSeries = monthSeriesData();
  const fullSummary = windowSummaryRows(fullMonthSeries);
  for (const row of fullSummary) {
    if (row.vmtBest === 0) continue; // helmer has no data in incident window
    assert(row.incTotal > 0, "full-series total incidents must be positive", {helmer: row.helmer});
    assert(row.incNonstationary > 0, "full-series nonstationary incidents must be positive", {helmer: row.helmer});
    assert(row.incRoadwayNonstationary > 0, "full-series roadway nonstationary incidents must be positive", {helmer: row.helmer});
  }
  // Every view that is not a chart first, so a chart that cannot draw leaves
  // the rest of the page working (audit 2026-10-04 #32); the address bar
  // once, after every view (renderDateRangeControls' comment on drawFrame).
  setDateWindow();
  renderMonthlyLegends();
  renderDateRangeControls();
  buildBrowser();
  buildSanityChecks();
  drawWindowedViews();
  syncUrlState();
}

// --- Fault fraction data ---

function buildFaultDataFromIncidents(rows) {
  const data = {};
  for (const row of rows) {
    assert(typeof row.reportId === "string" && row.reportId !== "",
      "incident missing reportId for fault mapping");
    // fault === null never occurs in a passing build (fault-coverage.qual
    // requires a judgment row per incident); the skip only keeps this loader
    // from crashing before that qual can report the gap.
    if (row.fault === null) continue;
    assert(typeof row.fault === "object",
      "incident fault must be null or object", {reportId: row.reportId});
    const faultfrac = Number(row.fault.faultfrac);
    assert(Number.isFinite(faultfrac) && faultfrac >= 0 && faultfrac <= 1,
      "incident faultfrac out of range", {reportId: row.reportId, faultfrac});
    assert(typeof row.fault.reasoning === "string",
      "incident fault reasoning invalid", {reportId: row.reportId});
    assert(data[row.reportId] === undefined, "duplicate reportId in incidents", {reportId: row.reportId});
    data[row.reportId] = {faultfrac, reasoning: row.fault.reasoning};
  }
  return data;
}

function faultFrac(reportId) {
  const fd = faultData[reportId];
  return fd ? fd.faultfrac : null;
}

function faultColor(frac) {
  // Green (0) -> Yellow (0.5) -> Red (1)
  if (frac <= 0.5) {
    const r = Math.round(255 * (frac / 0.5));
    return `rgb(${r}, 180, 60)`;
  }
  const g = Math.round(180 * (1 - (frac - 0.5) / 0.5));
  return `rgb(220, ${g}, 50)`;
}

// The label that opens AI text where the page cannot draw it as AI text: a
// tooltip, plain text on a dark box. It is the human's own label for AI text
// in plain contexts (the card tooltip's five-day line, renderMpiSummaryCards'
// fiveDayLine, opens with it: written out in its text from 2026-08-31, this
// constant since 2026-11-04; the AV-cities fatality src's text did from
// 2026-08-31 until 2026-11-03), chosen for tooltips on 2026-11-03.
const AI_TEXT_PREFIX = "Claude: ";

// A human band's src as a tooltip shows it: an AI's src (srcAiText) opens
// with AI_TEXT_PREFIX, the human's reads as written (the one branch, the
// derivations table's own).
function srcTipText(h) {
  return h.srcAiText === true ? `${AI_TEXT_PREFIX}${h.src}` : h.src;
}

// A fault judgment's text in three parts: its fraction, its reasoning (an
// agent's words under the faultfrac criterion: AI text, so it opens with
// AI_TEXT_PREFIX) and the contact areas on a line of their own. The fault
// cell's tooltip joins them as plain text; the opened narrative shows the
// labelled reasoning as AI text too (the human's answers of 2026-11-03). An
// incident without a judgment, which no passing build has
// (fault-coverage.qual), has three empty parts.
function faultParts(inc) {
  const fd = faultData[inc.reportId];
  if (!fd) return {lead: "", ai: "", contact: ""};
  return {
    lead: `${fd.faultfrac.toFixed(2)} — `,
    ai: `${AI_TEXT_PREFIX}${fd.reasoning}`,
    contact: inc.svHit || inc.cpHit ? `\n${inc.svHit || "n/a"} \u{1F4A5} ${inc.cpHit || "n/a"}` : "",
  };
}

function faultTooltip(inc) {
  const p = faultParts(inc);
  return `${p.lead}${p.ai}${p.contact}`;
}


// --- Incident Browser ---

let activeFilter = "All";
let sortCol = null;   // column key or null
let sortAsc = true;

// "City, ST", or "Unknown" for a filing with no city or state (data/slurp.py
// stops on one until LOCATION_OVERRIDE gives the narrative's place). One
// definition for the incident browser's cell, its Location sort and the
// Geography table, so a location-less filing never shows as a bare ", ".
function incidentLocation(r) {
  return r.city && r.state ? (r.city + ", " + r.state) : "Unknown";
}

const SORT_COLUMNS = [
  {key: "helmer",  val: r => r.helmer},
  {key: "date",     val: r => monthKeyFromIncidentLabel(r.date)},
  {key: "location", val: incidentLocation},
  {key: "crashWith",val: r => r.crashWith},
  {key: "speed",    val: r => r.speed !== null ? r.speed : -1},
  {key: "fault",    val: r => { const f = faultFrac(r.reportId); return f !== null ? f : -1; }},
  {key: "severity", val: r => SEVERITY_RANK[r.severity] ?? -1},
  {key: "narrative", val: r => r.narrative || ""},
];
const SORT_COLUMN_KEYS = SORT_COLUMNS.map(col => col.key);
const URL_STATE_KEYS = {
  filter: "f",
  sort: "s",
  asc: "a",
  helmers: "c",
  metrics: "m",
  dateRange: "d",
  collapsed: "x",
  cumulative: "v", // per-helmer VMT charts in cumulative mode (absent = monthly)
  growth: "g",     // growth-extrapolator metric when not the default "fleet"
};
const URL_STATE_REQUIRED = ["f", "s", "a", "c", "m"];
const URL_STATE_SORT_NONE = "-";

function enabledKeyString(enabledByKey, orderedKeys) {
  return orderedKeys.filter(key => enabledByKey[key]).join(".");
}

// A dotted key list (c=, x=) as an enabled-by-key map. `check` is told
// whether the list is readable (no key twice, every key in orderedKeys) and
// rejects it when it is not.
function parseEnabledKeyString(raw, orderedKeys, check) {
  const keys = raw === "" ? [] : raw.split(".");
  const unique = new Set(keys);
  check(unique.size === keys.length && keys.every(key => orderedKeys.includes(key)));
  return Object.fromEntries(orderedKeys.map(key => [key, unique.has(key)]));
}

// d= is the window's first and last month, dotted like the lists in c= and
// x= (d=2025-07.2025-12), and is omitted for the default window. Until
// 2026-10-03 it held indices into the month series, whose first month moved
// twice (2025-06 -> 2022-11 on 2026-03-16, -> 2021-07 on 2026-06-17), so an
// old link such as d=1-6 silently opened a different window. That index form
// is now rejected, like any other value this page cannot read.
const DATE_RANGE_URL_RE = /^(\d{4}-\d{2})\.(\d{4}-\d{2})$/;

function encodeUiStateQuery() {
  const params = new URLSearchParams();
  params.set(URL_STATE_KEYS.filter, activeFilter);
  params.set(URL_STATE_KEYS.sort, sortCol === null ? URL_STATE_SORT_NONE : sortCol);
  params.set(URL_STATE_KEYS.asc, sortAsc ? "1" : "0");
  params.set(URL_STATE_KEYS.helmers, enabledKeyString(monthHelmerEnabled, ALL_HELMERS));
  params.set(URL_STATE_KEYS.metrics, selectedMetricKey);
  const months = vmtMonthList();
  const latest = months[months.length - 1];
  const first = monthRangeStart === -1 ? DEFAULT_START_MONTH : months[monthRangeStart];
  const last = monthRangeEnd === Infinity ? latest : months[monthRangeEnd];
  assert(months.includes(first) && months.indexOf(first) <= months.indexOf(last),
    "date range outside the VMT month series", {monthRangeStart, monthRangeEnd, months: months.length});
  if (first !== DEFAULT_START_MONTH || last !== latest) {
    params.set(URL_STATE_KEYS.dateRange, `${first}.${last}`);
  }
  const collapsed = enabledKeyString(sectionCollapsed, SECTION_IDS);
  if (collapsed !== "") params.set(URL_STATE_KEYS.collapsed, collapsed);
  // Two render-affecting toggles that a shared link used to drop (2026-09-04):
  // encoded only when non-default, so default links keep their old shape.
  if (vmtCumulative) params.set(URL_STATE_KEYS.cumulative, "1");
  if (selectedGrowthMetric !== "fleet") params.set(URL_STATE_KEYS.growth, selectedGrowthMetric);
  return params.toString();
}

// A link whose own URL state this page cannot read. `rejected` lists the
// offending parameters, each as [key, value] as the link gave it, or [key]
// for a required key the link left out; `unknownKeys` lists the foreign keys
// stripped alongside. loadUiStateFromLocation names both in the banner.
class UrlStateError extends Error {
  constructor(msg, rejected, unknownKeys) {
    super(`${msg} ${JSON.stringify({rejected, unknownKeys})}`);
    this.rejected = rejected;
    this.unknownKeys = unknownKeys;
  }
}

function rejectUrlState(msg, rejected, unknownKeys) {
  throw new UrlStateError(msg, rejected, unknownKeys);
}

// Reads the page's own keys strictly. Keys the page does not own are not
// state (a Facebook fbclid took the whole page down on 2026-09-07): they are
// stripped here and returned so the caller can report them. All or nothing:
// every owned key is read before any state is assigned, so a rejected link
// (a UrlStateError) leaves the state as it was.
// The query goes to URLSearchParams as given: it drops one leading "?"
// itself, so a doubled "??f=..." keeps its stray "?" in the first key ("?f",
// a foreign key, leaving f missing). Until 2026-10-04 this function dropped a
// "?" first, and such a link silently opened as if it had one (audit #75).
function applyUiStateQuery(queryString) {
  const params = new URLSearchParams(queryString);
  const expectedKeys = Object.values(URL_STATE_KEYS);
  const expectedSet = new Set(expectedKeys);
  const unknownKeys = [...new Set(params.keys())].filter(key => !expectedSet.has(key));
  unknownKeys.forEach(key => params.delete(key));
  if ([...params.keys()].length === 0) return unknownKeys;
  // A rejection names the offending parameter(s) as the link gave them.
  const given = key => params.getAll(key).map(value => [key, value]);
  const check = (ok, msg, rejected) => ok || rejectUrlState(msg, rejected, unknownKeys);

  for (const key of new Set(params.keys())) {
    check(params.getAll(key).length === 1, "Duplicate URL state key", given(key));
  }
  const missing = URL_STATE_REQUIRED.filter(key => !params.has(key));
  check(missing.length === 0, "Missing URL state key", missing.map(key => [key]));

  const filterVal = params.get(URL_STATE_KEYS.filter);
  check(["All", ...ADS_HELMERS].includes(filterVal), "Invalid filter URL state",
    given(URL_STATE_KEYS.filter));

  const sortVal = params.get(URL_STATE_KEYS.sort);
  const nextSortCol = sortVal === URL_STATE_SORT_NONE ? null : sortVal;
  check(nextSortCol === null || SORT_COLUMN_KEYS.includes(nextSortCol), "Invalid sort URL state",
    given(URL_STATE_KEYS.sort));

  const ascVal = params.get(URL_STATE_KEYS.asc);
  check(ascVal === "0" || ascVal === "1", "Invalid sort direction URL state",
    given(URL_STATE_KEYS.asc));

  const nextHelmers = parseEnabledKeyString(params.get(URL_STATE_KEYS.helmers), ALL_HELMERS,
    ok => check(ok, "Invalid helmers URL state", given(URL_STATE_KEYS.helmers)));

  const metricsVal = params.get(URL_STATE_KEYS.metrics);
  // One metric key. The multi-metric "a.b" form was retired with the radio
  // buttons (54ebcb8); its fallback silently reduced such a URL to the first
  // key in METRIC_KEYS order and rewrote the address bar, the last DWIM path
  // in this parser (removed 2026-09-26).
  check(METRIC_KEYS.includes(metricsVal), "Invalid metrics URL state",
    given(URL_STATE_KEYS.metrics));

  // The optional keys: absent leaves the current value.
  let nextRange = [monthRangeStart, monthRangeEnd];
  if (params.has(URL_STATE_KEYS.dateRange)) {
    const hit = DATE_RANGE_URL_RE.exec(params.get(URL_STATE_KEYS.dateRange));
    check(hit !== null, "Invalid date range URL state format", given(URL_STATE_KEYS.dateRange));
    const months = vmtMonthList();
    nextRange = [months.indexOf(hit[1]), months.indexOf(hit[2])];
    check(nextRange[0] >= 0 && nextRange[1] >= nextRange[0],
      "Invalid date range URL state months (two months of the series, first <= last)",
      given(URL_STATE_KEYS.dateRange));
  }
  let nextCumulative = vmtCumulative;
  if (params.has(URL_STATE_KEYS.cumulative)) {
    check(params.get(URL_STATE_KEYS.cumulative) === "1", "Invalid cumulative-VMT URL state",
      given(URL_STATE_KEYS.cumulative));
    nextCumulative = true;
  }
  let nextGrowth = selectedGrowthMetric;
  if (params.has(URL_STATE_KEYS.growth)) {
    nextGrowth = params.get(URL_STATE_KEYS.growth);
    check(GROWTH_METRIC_KEYS.includes(nextGrowth), "Unknown growth-metric URL state",
      given(URL_STATE_KEYS.growth));
  }
  let nextCollapsed = sectionCollapsed;
  if (params.has(URL_STATE_KEYS.collapsed)) {
    nextCollapsed = {
      ...sectionCollapsed,
      ...parseEnabledKeyString(params.get(URL_STATE_KEYS.collapsed), SECTION_IDS,
        ok => check(ok, "Invalid collapsed-sections URL state", given(URL_STATE_KEYS.collapsed))),
    };
  }

  activeFilter = filterVal;
  sortCol = nextSortCol;
  sortAsc = ascVal === "1";
  monthHelmerEnabled = {...monthHelmerEnabled, ...nextHelmers};
  selectedMetricKey = metricsVal;
  [monthRangeStart, monthRangeEnd] = nextRange;
  vmtCumulative = nextCumulative;
  selectedGrowthMetric = nextGrowth;
  sectionCollapsed = nextCollapsed;
  return unknownKeys;
}

function canSyncUrlState() {
  return typeof window === "object" &&
    window !== null &&
    window.location !== undefined &&
    typeof window.location.search === "string" &&
    typeof window.location.pathname === "string" &&
    typeof window.location.hash === "string" &&
    window.history !== undefined &&
    typeof window.history.replaceState === "function" &&
    typeof URLSearchParams === "function";
}

// How a URL parameter's name or value reads in the banner: as given, except
// that the empty string shows as '' (a key-less "=x" used to leave a blank
// between the dashes).
function urlBannerToken(text) {
  return text === "" ? "''" : text;
}

function loadUiStateFromLocation() {
  if (!canSyncUrlState()) return;
  // A link whose own parameters this page cannot read (an old or hand-edited
  // one: c=Humans..., a partial ?m=injury, an index-form d=1-6) gets the
  // default view, the rejected parameters named in the banner, and the
  // address bar rewritten from state, the path foreign keys already take.
  // Until 2026-10-03 the parser's throw stopped init and left a half-drawn
  // page with no visible error. This runs once, at init, while the state
  // holds its defaults, and the parser assigns nothing when it rejects. Any
  // other exception is a bug and propagates.
  let unknownKeys = [];
  let rejected = [];
  try {
    unknownKeys = applyUiStateQuery(window.location.search);
  } catch (err) {
    if (!(err instanceof UrlStateError)) throw err;
    ({unknownKeys, rejected} = err);
  }
  const banner = byId("url-banner");
  // The banner tells the reader that the link carried URL parameters this
  // page does not recognize (listed by name), that they were ignored and removed
  // from the address bar, and that the page itself is unaffected.
  banner.querySelector(".banner-text").textContent =
    `Unknown URL parameter(s) -- ${unknownKeys.map(urlBannerToken).join(", ")} -- stripped.` + 
    (unknownKeys.includes('fbclid') ? " Facebook is the worst." : "");
  banner.querySelector(".banner-text").hidden = unknownKeys.length === 0;
  // Banner sentence must convey: some of
  // this page's own parameters in the link were missing or could not be read;
  // they are listed (a bare name is a required parameter the link left out,
  // name=value a value the page cannot read); the page is showing its default
  // view instead, and the address bar now carries that default view.
  banner.querySelector(".banner-rejected").textContent =
    `Some of this page's URL parameters (${rejected.map(param => param.map(urlBannerToken).join("=")).join(", ")}) are missing / messed up so we're showing the default view.`;
  banner.querySelector(".banner-rejected").hidden = rejected.length === 0;
  banner.hidden = unknownKeys.length + rejected.length === 0;
  byId("url-banner-dismiss").addEventListener("click", hideUrlBanner);
  // The strip: the address bar is rewritten from state, which never carries
  // foreign keys.
  syncUrlState();
}

// The page's asserts fail loudly by throwing (AGENTS.md's anti-magic and
// anti-robustness rules); an uncaught
// error or promise rejection, at init or in a later redraw, shows in the
// page's banner with its message (the window "error" and
// "unhandledrejection" handlers init sets up first). Until 2026-10-31 such a
// throw left a silently half-drawn page: a deploy pairing this crashla.js
// with the previous release's data/vmt.js stopped init at
// "GHOST_VMT_CSV_TEXT is not defined" with no chart, card or incident row
// drawn and nothing to say that anything had failed (2026-10-30 audit,
// critic-1). The latest error replaces the one shown.
const PAGE_ERROR_LEAD = `Something is broken on this page. Error:`;
function showPageError(message) {
  const banner = byId("url-banner");
  const line = banner.querySelector(".banner-error");
  line.textContent = `${PAGE_ERROR_LEAD} ${message}`;
  line.hidden = false;
  banner.hidden = false;
  byId("url-banner-dismiss").addEventListener("click", hideUrlBanner);
}

// The banner's button hides it. Both code paths that show the banner arm it
// (loadUiStateFromLocation at init, and showPageError, which init can reach
// before that: until 2026-11-01 a deploy skew that stopped init early showed
// a banner its button could not dismiss); a named listener added twice
// registers once.
function hideUrlBanner() {
  byId("url-banner").hidden = true;
}

function syncUrlState() {
  if (!canSyncUrlState()) return;
  // The fragment rides along: a #sec-... link keeps naming its section, and
  // the browser's own scroll to it at load then lands there. Dropping it
  // (until 2026-10-03) left Chromium and WebKit at the top of the page.
  window.history.replaceState(null, "",
    `${window.location.pathname}?${encodeUiStateQuery()}${window.location.hash}`);
}

function applyCollapsedState() {
  for (const id of SECTION_IDS) {
    const sec = byId("sec-" + id);
    if (sec) {
      sec.classList.toggle("collapsed", sectionCollapsed[id]);
      sec.querySelector(".sec-toggle").setAttribute("aria-expanded", String(!sectionCollapsed[id]));
    }
  }
}

function initCollapsibles() {
  for (const id of SECTION_IDS) {
    const sec = byId("sec-" + id);
    if (sec === null) continue;
    const head = sec.querySelector(".sec-head");
    const toggle = () => {
      sectionCollapsed[id] = !sectionCollapsed[id];
      applyCollapsedState();
      syncUrlState();
    };
    head.addEventListener("click", toggle);
    // The heading's text span becomes a role="button" in the Tab order here,
    // where it is wired, so without JavaScript the headings are plain (until
    // 2026-10-04 index.html made the spans nine inert "buttons" there, two
    // of them empty; audit #66). Enter and Space toggle it as a click does.
    // Until 2026-10-03 a collapsed section could not be opened without a
    // pointer. A held key toggles it once: its repeats (e.repeat) are
    // ignored, though still kept from scrolling the page. Until 2026-10-31
    // every repeat toggled it, ~30 a second, so a held key flickered the
    // section open and shut, and in WebKit a key held ~4 s took
    // history.replaceState past 100 calls in 10 s, which threw and left the
    // address bar behind the section (2026-10-30 audit, ui-render-3).
    const label = head.querySelector(".sec-toggle");
    label.setAttribute("role", "button");
    label.tabIndex = 0;
    head.addEventListener("keydown", e => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      if (e.repeat) return;
      toggle();
    });
  }
  applyCollapsedState();
}

const HEADER_LABELS = ["Company", "Date", "Location", "Crash with", "Speed (mph)", "Fault", "Severity", "Narrative"];
// renderHeaders loops HEADER_LABELS and indexes SORT_COLUMNS[i] in lockstep, so a
// divergence must fail loud at load, not silently misalign a header with its sort.
assert(HEADER_LABELS.length === SORT_COLUMNS.length,
  "HEADER_LABELS and SORT_COLUMNS must stay parallel",
  {labels: HEADER_LABELS.length, columns: SORT_COLUMNS.length});
// Label: it introduces the row's fault
// judgment (the judged fault fraction, the reasoning behind it, and the
// contact areas) shown under an expanded incident narrative.
const NARRATIVE_FAULT_LABEL = "Fault fraction:";
// The incident browser shows the second AV of a crash one report files for
// two of a company's AVs (data/slurp.py SECOND_INVOLVEMENTS; decision #47,
// 2026-10-04: each AV involved counts) as a row of its own, with the report's
// narrative after this label, so the row does not read as a duplicate filing.
const SECOND_INVOLVEMENT_LABEL = "[Second AV in this report]";
// A preprint is a crash report as its company has published it, for a report
// NHTSA's files do not hold yet (data/slurp.py PREPRINT_LIST: Tesla's own
// list of the crashes it has reported; a record carries `preprint: true`
// until the NHTSA release that publishes its report). The incident browser
// leads such a row's narrative with this label and sets the row apart
// (style.css tr.preprint).
// label must say that this incident is not in NHTSA's published data
// yet and comes from the company's own list of the crashes it has reported
// to NHTSA.
const PREPRINT_LABEL = "[Via Tesla, not yet in NHTSA's data]";
// A pending incident (pendingIncidents: data/incidents.js's
// PENDING_INCIDENT_DATA, each record marked `pending: true` as it is loaded,
// loadIncidents) is in NHTSA's file, or on its company's list, but its month
// is not fully reported yet for its line, so no figure counts it. The
// incident browser lists it after the window's counted rows, in the windows
// that show its month (windowPendingIncidents), leads its narrative with
// this label and grays its row (style.css tr.pending): shown and marked, not
// held back (the human, 2026-11-21).
// label must say that this crash is in NHTSA's file but its month is not
// fully reported yet, so no figure above (no count, rate or chart) counts
// it. The words are the human's (2026-11-21).
const PENDING_LABEL = "[Not counted until the month is complete]";
// A narrative copy is a report filed with another report's narrative, word
// for word (data/slurp.py NARRATIVE_COPIES; its record carries `narrativeOf`,
// the other report's ID): its coded fields, and so every cell of its row but
// the narrative, are its own crash's, and the narrative tells the other
// report's crash. The incident browser shows the narrative as filed, after
// this label, so that it is not read as an account of the row's crash; the
// fault raters rate such a report on its coded fields alone (data/faultrate.py
// NO_NARRATIVE). Since 2026-12-18 (the human's "ok" to a label on the
// narrative of Waymo's 30270-17432, filed with 30270-17431's).
// label must say that the narrative shown is the one filed with this
// report but tells a different crash, another report's, so the rest of the
// row (place, crash partner, speed, fault) is this crash's and the narrative
// is not. The words are the human's (2026-12-18).
const NARRATIVE_COPY_LABEL = "[NB: Error in NHTSA data; following is the wrong narrative]";
// A crash whose severity police gave: its report is filed with the severity
// Unknown, its narrative says that someone was taken to a hospital but not how
// badly they were hurt, and police said (data/slurp.py POLICE_SEVERITY; its
// record, and a second AV's of the same crash, carries `policeSeverity:
// true`). The narrative shown says "unknown injuries" or nothing, so the row's
// severity needs its source beside it. Since 2026-12-25; the assumptions
// entries incidents-police-severity and incidents-police-tempe have the rule
// and the sources.
// label must say that NHTSA's record gives this crash's injury severity as
// Unknown, and that the severity shown in the row comes from what police
// said. The human approved these words (2026-12-25).
const POLICE_SEVERITY_LABEL = "[Severity via police, unknown in NHTSA's data]";
// The incident browser's record marks: a field whose presence sets a
// record's row apart, the label the row's narrative then leads with, and the
// class the row then takes (none for a second AV, a narrative copy or a
// severity from police, whose label is enough). The pending mark is first, so
// a pending row's narrative leads with it whatever else the record is.
const RECORD_MARKS = [
  {field: "pending", label: PENDING_LABEL, rowClass: "pending"},
  {field: "secondOf", label: SECOND_INVOLVEMENT_LABEL, rowClass: ""},
  {field: "preprint", label: PREPRINT_LABEL, rowClass: "preprint"},
  {field: "narrativeOf", label: NARRATIVE_COPY_LABEL, rowClass: ""},
  {field: "policeSeverity", label: POLICE_SEVERITY_LABEL, rowClass: ""},
];
function narrativeToggleName(reportId) {
  return `Narrative of report ${reportId}`;
}

function buildBrowser() {
  const {start, end} = seriesMonthBounds(activeSeries);
  const rows = activeIncidents();
  const counts = countByHelmer(rows);
  byId("incident-browser-heading").textContent =
    `Incident browser using data from ${start} to ${end}`;
  const filterDiv = byId("filters");
  filterDiv.replaceChildren();
  const allHelmers = ["All", ...ADS_HELMERS];
  for (const label of allHelmers) {
    const btn = document.createElement("button");
    const n = label === "All" ? rows.length : (counts[label] || 0);
    const isActive = label === activeFilter;
    btn.textContent = `${label} (${fmtCount(n)})`;
    btn.className = isActive ? "active" : "";
    // The active filter is announced, not only drawn inverted.
    btn.setAttribute("aria-pressed", String(isActive));
    btn.setAttribute("data-focus-key", "filter-" + label);
    // The filter a click operates takes focus first (see rerenderKeepingFocus):
    // a filter can hide the row whose narrative holds focus, which would leave
    // no replacement to hand that focus to.
    btn.addEventListener("click", () => {
      btn.focus({preventScroll: true});
      activeFilter = label;
      rerenderKeepingFocus(buildBrowser);
      syncUrlState();
    });
    filterDiv.appendChild(btn);
  }
  renderHeaders();
  renderTable();
}

// A sortable header's text is a <button type="button"> in its th (the ARIA
// sortable-table pattern): a screen reader says it is a button, and the
// button turns Enter and Space into a click by itself. Until 2026-10-04 the
// th was the Tab stop, a column header with no control role (audit #19).
// aria-sort stays on the th, and so does the click listener, so a click
// anywhere in the cell sorts, as before.
function renderHeaders() {
  const thead = byId("incidents-head");
  const tr = document.createElement("tr");
  for (let i = 0; i < HEADER_LABELS.length; i++) {
    const th = document.createElement("th");
    const col = SORT_COLUMNS[i];
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = HEADER_LABELS[i];
    button.setAttribute("data-focus-key", "sort-" + col.key);
    th.appendChild(button);
    if (sortCol === col.key) {
      th.setAttribute("aria-sort", sortAsc ? "ascending" : "descending");
    }
    const sortBy = () => {
      button.focus({preventScroll: true}); // the operated control takes focus (see rerenderKeepingFocus)
      if (sortCol === col.key) {
        sortAsc = !sortAsc;
      } else {
        sortCol = col.key;
        sortAsc = true;
      }
      rerenderKeepingFocus(() => { renderHeaders(); renderTable(); });
      syncUrlState();
    };
    th.addEventListener("click", sortBy);
    tr.appendChild(th);
  }
  thead.replaceChildren(tr);
}

function renderTable() {
  const tbody = byId("incidents-body");
  // The window's counted incidents, which the count line counts, then the
  // pending incidents of the months the window shows, which it does not
  // (windowPendingIncidents; their rows are marked, RECORD_MARKS): one list,
  // under the company filter and the sort alike.
  const shown = rows => activeFilter === "All" ? [...rows] : rows.filter(r => r.helmer === activeFilter);
  const counted = shown(activeIncidents());
  const filtered = [...counted, ...shown(windowPendingIncidents(activeSeries.months))];

  if (sortCol !== null) {
    const colDef = SORT_COLUMNS.find(c => c.key === sortCol);
    if (colDef) {
      filtered.sort((a, b) => {
        const va = colDef.val(a);
        const vb = colDef.val(b);
        let cmp = 0;
        if (typeof va === "number" && typeof vb === "number") {
          cmp = va - vb;
        } else {
          cmp = String(va).localeCompare(String(vb));
        }
        return sortAsc ? cmp : -cmp;
      });
    }
  }

  byId("incident-count").textContent = splur(counted.length, "incident");

  tbody.innerHTML = "";
  for (const r of filtered) {
    const tr = document.createElement("tr");
    const isCbi = r.narrativeCbi === "Y";
    const filedText = isCbi
      ? "[\"Confidential Business Information\"]"
      : (r.narrative || "");
    // A marked record's row (RECORD_MARKS: a second AV, a preprint, a
    // narrative copy, a severity from police) leads its narrative with each
    // mark's label and takes each mark's class.
    const marks = RECORD_MARKS.filter(mark => r[mark.field] !== undefined);
    const narrativeText = [...marks.map(mark => mark.label), filedText].join(" ");
    tr.className = marks.map(mark => mark.rowClass).join(" ").trim();
    const narrativeClass = isCbi ? "narrative-cell cbi" : "narrative-cell";

    const fault = faultFrac(r.reportId);
    const faultHtml = fault !== null
      ? `<span class="fault-bar" style="width:${Math.round(fault * 40)}px;background:${faultColor(fault)}"></span>${fault.toFixed(2)}`
      : "—";
    const faultTip = faultTooltip(r);
    const fp = faultParts(r);

    // The narrative is the row's disclosure button, inside its cell
    // (role="button" on the <td> itself would take the cell out of the table's
    // structure): opening it shows the whole narrative and, under it, the
    // fault reasoning, which until 2026-10-03 only a pointer could reach (the
    // cell's tooltip). The button has a short name of its own and the
    // narrative as its description; named by the whole narrative (median 948
    // characters), every Tab read one out as a label (until 2026-10-04,
    // audit #62). The fault cell, not a Tab stop, is described by the same
    // "Fault fraction:" line (hidden until the narrative opens; a description
    // may point at hidden text): until 2026-10-04 it held a visually hidden
    // second copy of its tip, which every rebuild of the table laid out
    // (14-27% of a sort's or a filter's time; audit #26). In that line the
    // reasoning, an agent's words, renders as AI text, and in the tooltip,
    // plain text, it opens with AI_TEXT_PREFIX, as it does here (2026-11-03).
    // A row's ids and its focus key come from its
    // report id, unique among the incidents (buildFaultDataFromIncidents
    // asserts it).
    const rid = escAttr(r.reportId);
    tr.innerHTML = `
      <td>${escHtml(r.helmer)}</td>
      <td class="date-cell">${escHtml(r.date)}</td>
      <td>${escHtml(incidentLocation(r))}</td>
      <td>${escHtml(r.crashWith)}</td>
      <td>${r.speed !== null ? escHtml(String(r.speed)) : '<span aria-hidden="true">?</span>'}</td>
      <td class="fault-cell" data-tip="${escAttr(faultTip)}" aria-describedby="narr-fault-${rid}">${faultHtml}</td>
      <td>${escHtml(shortenSeverity(r.severity))}</td>
      <td class="${narrativeClass}"><span class="narrative-toggle" role="button" tabindex="0" aria-expanded="false" aria-label="${escAttr(narrativeToggleName(r.reportId))}" aria-describedby="narr-text-${rid}" data-focus-key="narrative-${rid}"><span id="narr-text-${rid}">${escHtml(narrativeText)}</span></span><span class="narrative-fault" id="narr-fault-${rid}">${NARRATIVE_FAULT_LABEL} ${escHtml(fp.lead)}<span class="ai-text">${escHtml(fp.ai)}</span>${escHtml(fp.contact)}</span></td>
    `;
    // Click, Enter or Space expands/collapses the narrative.
    const narrativeTd = tr.querySelector(".narrative-cell");
    assert(narrativeTd !== null, "Missing narrative cell");
    const narrativeToggle = tr.querySelector(".narrative-toggle");
    const flipNarrative = () => narrativeToggle.setAttribute("aria-expanded",
      String(narrativeTd.classList.toggle("expanded")));
    // A click that ends a text selection inside the narrative selects; it
    // does not toggle. A drag across an expanded narrative, to copy it, ends
    // in a click on the cell, and until 2026-10-04 that collapsed it (audit
    // #60). A plain click collapses the selection on its mousedown, so it
    // still toggles; Enter and Space always do.
    narrativeTd.addEventListener("click", () => {
      const selection = window.getSelection();
      if (!selection.isCollapsed && selection.containsNode(narrativeTd, true)) return;
      flipNarrative();
    });
    narrativeTd.addEventListener("keydown", e => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      flipNarrative();
    });
    tbody.appendChild(tr);
  }
}

function shortenSeverity(s) {
  const rules = [
    ["Property", "Property only"],
    ["No Injur", "No injury"],
    // The hosp-qualified variant first, keyed on its full string, then the
    // bare word, which takes its rank-mates (the same SEVERITY_INFO flags):
    // "Minor W/O Hospitalization" and the older encoding's bare "Minor"
    // share one label, as do the two Moderates. Until 2026-10-31 the
    // W/O variants had rules of their own and the bare words fell through
    // to their raw strings, so a sort by severity alternated "Minor",
    // "Minor injury", "Minor", ... (2026-10-30 audit, critic-3).
    ["Minor W/ Hospitalization", "Minor injury (hosp.)"],
    ["Minor", "Minor injury"],
    ["Moderate W/ Hospitalization", "Moderate injury (hosp.)"],
    ["Moderate", "Moderate injury"],
    // Conveys: a serious (KABCO A) injury with hospital transport, 
    // distinguished from bare "Serious".
    // Keyed on the full string, not a "Serious W/" prefix, so the dictionary-
    // defined "Serious W/O Hospitalization" sibling can't inherit "(hosp.)".
    ["Serious W/ Hospitalization", "Serious injury (hosp.)"],
    ["Serious", "Serious"],
    ["Fatal", "Fatal"],
  ];
  const hit = (s || "") && rules.find(([needle]) => s.includes(needle));
  return hit ? hit[1] : (s || "?");
}

function escHtml(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

function escAttr(s) {
  return escHtml(s).replace(/"/g, "&quot;");
}

// What a tooltip says must reach readers without a pointer (until 2026-10-03
// only hover and tap showed it). Every [data-tip] element is a Tab stop whose
// tooltip shows on focus as on hover (initTooltips), and gives its tip to
// assistive technology in its accessible name (tipTargetAttrs, written right
// after its data-tip): an SVG mark has no text of its own, so its name is its
// tip (on a chart several companies share, after its company's label:
// seriesMarkName); an HTML target is an image named by the text it shows and
// its tip (htmlTipAttrs), its decoration (the cards' "[?]") aria-hidden. The
// incident table's fault cells are not Tab stops: each is described by its
// row's "Fault fraction:" line, which the opened narrative shows. Until
// 2026-10-04 an HTML target held its tip as visually hidden text instead: a
// generic element with no name to a screen reader (audit #63), copied along
// with the text (#61), and in the 1,228 fault cells laid out on every rebuild
// of the table (#26).
function tipTargetAttrs(name) {
  return ` tabindex="0" aria-label="${escAttr(name)}"`;
}
// An HTML tooltip target's attributes: its tip, its Tab stop, and the image
// role, which lets it carry a name (a generic span or div may not). `name` is
// the text it shows followed by its tip, or the tip alone where all it shows
// is decoration.
function htmlTipAttrs(name, tip) {
  return ` data-tip="${escAttr(tip)}" role="img"${tipTargetAttrs(name)}`;
}

// A metric's count note (METRIC_DEFS countNote: the fatality metric's
// fractional count) where its count prints: a further line of a chart
// mark's tooltip (countNoteLine), or the tooltip of the count's text in a
// card or a table cell (countHtml). A metric without one prints its count as
// before (the one branch each).
function countNoteLine(metric) {
  return metric.countNote === undefined ? "" : `\n${metric.countNote}`;
}
function countHtml(metric, text) {
  return metric.countNote === undefined ? text
    : `<span${htmlTipAttrs(`${text} ${metric.countNote}`, metric.countNote)}>${text}</span>`;
}

// --- Sanity Checks ---

// Waymo's own published per-million-mile incident rates (waymo.com/safety/impact,
// Dec 16 2026 release; 339.1M rider-only mi through Sep 2026), used only for the
// Waymo published-rate cross-check sanity diagnostic. These are WAYMO's rates,
// not the human benchmark (that lives in METRIC_DEFS' humanMPI). Unrounded,
// from the hub's CSV3 All Locations rows (0.634036 / 0.294900 / 0.011796 in
// the Dec-16 release, eleven areas; 0.67446 / 0.29484 / 0.011057 thru Jun
// 2026 in both the Sep-24 file and its Oct-2 correction), to
// four significant figures; until 2026-10-03 they were the page's 2-dp 0.67 /
// 0.29 / 0.01, and dividing by the rounded 0.01 showed serious-injury+ at 3.6x
// where the unrounded rate gives 3.3x (audit #8). airbag is "any vehicle" —
// comparable to our airbagAny now that the archive SV|CP drop is fixed
// (_normalize_archive_row). Keep in sync.
const WAYMO_PUBLISHED_IPMM = { injury: 0.6340, airbag: 0.2949, ssi: 0.01180 };

// Passenger-presence inference from the SGO "Were All Passengers Belted?" field
// (stored as `belted`). TWO distinct encodings mean no passenger; PAX_PRESENT
// means a passenger was aboard. Classified EXPLICITLY so a new/variant value
// fails passenger-classification.qual instead of silently defaulting to "with
// passenger" — the bug that miscounted 485 no-passenger incidents ("No
// Passengers in Vehicle" vs "Subject Vehicle - No Passenger In Vehicle").
const PAX_NONE = new Set([
  "No Passengers in Vehicle",
  "Subject Vehicle - No Passenger In Vehicle",
]);
const PAX_PRESENT = new Set([
  "Subject Vehicle - All Belted",
  "Subject Vehicle - Not Belted - see Narrative",
  "Yes",
  "No, see Narrative",
  // Not an NHTSA value: data/slurp.py's PASSENGER_OVERRIDE stores it for a
  // report whose narrative states a passenger without saying whether they were
  // belted: two Tesla reports (Tesla files its in-car safety monitor as a
  // passenger, so its own "belted" value cannot tell a rider from the monitor)
  // and Zoox 30610-15826, filed with no passenger though its narrative says
  // "An occupied Zoox autonomous vehicle".
  "Subject Vehicle - Passenger In Vehicle, Belt Use Not Stated",
]);
const PAX_UNKNOWN = new Set(["Unknown", ""]);
// Whether anybody at all was in the robotaxi, for the share of a line's miles
// taken to be empty (emptyShare): a passenger, or Tesla's safety monitor, who
// is in the car on every Tesla trip off the no-monitor line (each Tesla report
// is reviewed onto it or not, data/slurp.py) and can be hurt as a passenger
// can. The Passenger presence table counts passengers alone. A report that
// says neither is in neither.
function monitorAboard(inc) {
  return inc.helmer === "Tesla" && !inc.series.includes("TeslaNoMonitor");
}
function somebodyAboard(inc) {
  return monitorAboard(inc) || PAX_PRESENT.has(inc.belted);
}
function nobodyAboard(inc) {
  return !monitorAboard(inc) && PAX_NONE.has(inc.belted);
}

// The SGO pre-crash movement codes of a stationary AV. "Parked" is a code only
// Waymo files (mostly curbside pickups and drop-offs); counting "Stopped"
// alone left Waymo's 120 default-window Parked incidents out of the
// Reporting threshold table's "AV stopped" column, which read 47% beside a
// 58% "Speed = 0 mph" share until 2026-10-03 (audit #90).
const SV_STATIONARY = new Set(["Stopped", "Parked"]);
// The pre-crash movement values that state no movement: a blank (a preprint:
// Tesla's list has no movement field, data/slurp.py LIST_ABSENT_COLUMNS) and
// NHTSA's own "Unknown" (one Waymo report today, 30270-7938). The Reporting
// threshold table counts them in a column of their own, right after "AV
// stopped" (since 2026-11-21: audit A6 of 2026-11-20, the human's choice of a
// separate count). Until then they counted as not stopped without a word:
// Tesla's row read "AV stopped: 17 (37%)" of 46 incidents, eight of them
// preprints, three of whose narratives say the car was stopped. NHTSA's row
// replaces a preprint at the release that publishes its report, movement
// included, so those leave the column by themselves.
const SV_MOVEMENT_UNKNOWN = new Set(["", "Unknown"]);
// What the Third Amended SGO's carve-out (the Reporting threshold section's
// note, below) can take from the at-fault metrics: what Waymo's crashes of
// the kind it exempts carried before the month it took effect (`before`),
// under the fault values the page has used since 2026-11-17
// (data/faultrate.py's blind raters). The kind, as the incident fields pick
// it out: the AV stopped or parked (SV_STATIONARY) at 0 mph, a motor vehicle
// as the crash partner that was itself neither stopped nor parked, nobody
// injured. Those 535 crashes average `faultPct` percent fault (8.8%), and
// they carried `massPct` percent of Waymo's at-fault mass in the twelve
// months before the carve-out (35.35 of 110.40, June 2024 to May 2025; 33.75
// of 103.65 from July 2024). With the AV stopped, not parked, it is 418
// crashes, 9.7% and 26%. Under the method before, the same crashes averaged
// 1% fault, and until 2026-11-21 the note still called the at-fault metrics
// "essentially immune (the exempted crashes are ~99% not the AV's fault)"
// (audit finding A5 of 2026-11-20). The note and the assumptions entry
// reporting-sgo-exemption print these two figures;
// quals/assumptions-list.qual.mjs recounts both from the incidents, so a
// re-rating that moves either turns it red until they are restated here,
// with the date in the two texts.
// `perMillion` and `othersPerMillion` (2026-12-24): Waymo's reports of that
// kind, and all its others, per million of its miles in the twelve months
// before the carve-out and in the months `after` gives (452 and 271 reports
// over 69.5M miles; 217 and 207 over 77.7M). The kind fell 57%, the others
// 32%, so the kind fell 37% beyond them (40% through June 2026, 42% through
// October), and the others hold some exempted crashes too (a moving AV
// struck). Until then the note and the entry put the loss at "roughly a
// quarter to a third" of such reports, which is about their share of ALL
// Waymo's reports (audit 2026-12-24).
const SGO_EXEMPT_KIND = {before: "2025-06", after: ["2025-07", "2025-12"], faultPct: 9, massPct: 32,
  perMillion: [6.5, 2.8], othersPerMillion: [3.9, 2.7]};

// The grayed row a company with no incidents in the window keeps in the
// incident-count tables (Passenger presence, Severity breakdown, Reporting
// threshold, Geography), as Poisson dispersion keeps one for a company with
// too few months. Until 2026-10-04 such a company had no row (at 2026-08,
// Tesla and Zoox, though both have miles there), and a window with no
// incidents left four header-only tables (audit #48). <columns> is the
// table's column count; the reason spans all but the company's.
// The reason in such a grayed row: this company has no incidents in
// the selected date window, so this table has nothing to count for it.
const NO_INCIDENTS_NOTE = "No incidents in this window.";
function noIncidentsRow(helmer, columns) {
  return `<tr class="insufficient">
      <td>${escHtml(helmer)}</td>
      <td colspan="${columns - 1}">${escHtml(NO_INCIDENTS_NOTE)}</td>
    </tr>`;
}

// The dispersion test needs at least this many of a helmer's months.
const DISPERSION_MIN_MONTHS = 3;
// The reason in a grayed Poisson-dispersion row: the window
// holds only n of this company's months (n, shown, is 0, 1 or 2), and the
// dispersion test needs at least DISPERSION_MIN_MONTHS (three).
function dispersionFewMonthsNote(n) {
  return `Months in the window: ${n}. Dispersion test needs at least ${DISPERSION_MIN_MONTHS} months.`;
}
// The Poisson-dispersion table's assessments of a line's months
// (dispersionVerdict). Named here so the quals read the words from the app
// (2026-10-29).
const DISPERSION_VERDICT = {
  fewIncidents: "too few incidents to tell",
  under: "underdispersed",
  poisson: "consistent with Poisson",
  mild: "mildly overdispersed",
  over: "overdispersed",
};
// The assessment's limits, named for the assumptions list (2026-11-20): the
// fewest incidents the test tells anything from, the tail of the chi-squared
// distribution under which the test rejects the Poisson model on either
// side, and the dispersion index under which a rejection on the high side is
// called mild.
const DISPERSION_LIMITS = {minIncidents: 20, alpha: 0.05, mild: 5};
// The assessment of a line's months from their incident count, Pearson's
// statistic X² and its degrees of freedom (the months less one): the test the
// section names. Under the Poisson model X² is chi-squared with df degrees
// of freedom, whose lower tail is the regularized incomplete gamma function
// P(df/2, X²/2). Overdispersed when the upper tail is under alpha, "mildly"
// while the index X²/df is under DISPERSION_LIMITS.mild (a word about size,
// kept from the old labels); underdispersed when the lower tail is under
// alpha; consistent with Poisson otherwise (the two tails sum to 1, so at
// most one is under alpha). Until 2026-11-21 the assessment went by the
// index alone, under 0.5, under 2, under 5, and 5 or more, whatever the
// number of months: on that day's data, of the 2,684 window-lines with 3
// months and 20 incidents or more, 111 contradicted the test (55 read
// "consistent" at an upper tail under 5%, as Waymo did over the 22 months
// from October 2023, at 0.0068; 43 read "underdispersed" and 13 "mildly
// overdispersed" at tails over 5%; the audit, on the data before the
// pending-month rule, counted 113 of 2,686: audit A10 of 2026-11-20, the
// human's "ok" to labeling by the test itself).
function dispersionVerdict(totalK, chiSq, df) {
  assert(totalK >= 0 && chiSq >= 0 && Number.isInteger(df) && df >= 1, "dispersionVerdict: invalid input", {totalK, chiSq, df});
  const lowerTail = gammainc(df / 2, chiSq / 2);
  return totalK < DISPERSION_LIMITS.minIncidents ? DISPERSION_VERDICT.fewIncidents
    : 1 - lowerTail < DISPERSION_LIMITS.alpha ? (chiSq / df < DISPERSION_LIMITS.mild ? DISPERSION_VERDICT.mild : DISPERSION_VERDICT.over)
    : lowerTail < DISPERSION_LIMITS.alpha ? DISPERSION_VERDICT.under
    : DISPERSION_VERDICT.poisson;
}

// --- Assumptions ----------------------------------------------------------
// The page's list of what its figures take as given rather than measure (the
// human, 2026-11-20: "can we get all such assumptions clearly listed in one
// place on the page?"): the section #sec-assumptions, between the summary
// cards' section and the sanity section, one table per group
// (ASSUMPTION_GROUPS), drawn once at init (renderAssumptions; nothing in it
// depends on the window, the companies checked or the metric). An entry of
// ASSUMPTIONS:
//   id         a stable key (kebab-case), the row's id (assumption-<id>) and
//              the key quals/assumptions-list.qual.mjs checks it by;
//   group      an ASSUMPTION_GROUPS id;
//   values     the literal figures its text shows that the page holds nowhere
//              else, each checked against its source by the qual (a Python
//              builder's constant, a qual's, a relation on data/vmt.csv), or,
//              where nothing machine-readable holds it, on the qual's list of
//              figures with no machine source;
//   text       a function of the values giving the row's text (green AI
//              text, English: the human's rule of 2026-11-03), which may hold
//              links of the form rationales use (rationaleHtml draws them);
//              every other figure it shows is read live from this file's
//              constants or the VMT rows (vmtRowAt), so it follows them;
//   where      [file, names] pairs: where the value is set (the names a
//              file's constants, functions or headings, or for data/vmt.csv a
//              line and its months), drawn as plain text: they are names of
//              files, constants and data/README.md's sections, which a reader
//              looks up, not copy (the Latin-microcopy rule does not reach
//              them, so they are neither AI text nor Latin);
//   covers     (mileage entries) {line: [first month, last month]}: the
//              data/vmt.csv months whose estimate the entry describes;
//   bands      (human-benchmark entries) [metric key, cohort] pairs of
//              METRIC_DEFS' human bands it describes;
//   forecasts  (growth entries) [table, helmer] pairs.
// The qual requires every data/vmt.csv line-month to be covered, every human
// band and forecast described, and every module-level constant of the Python
// builders and the model quals named in some entry's where or classified as
// no assumption, so a release's new month, a new band or a new constant turns
// it red until this list says how it is set (data/README.md, Each NHTSA
// release).

// The VMT row of a line (ADS_SERIES) and month: an analysis row (vmtRows) or
// a pending or ghost month's (ghostVmtRows), asserted to exist.
function vmtRowAt(line, month) {
  const row = [...vmtRows, ...ghostVmtRows].find(r => r.helmer === line && r.month === month);
  assert(row !== undefined, "the assumptions list reads a VMT row that does not exist", {line, month});
  return row;
}
// A line's months in the VMT rows, pending and ghost months included, in
// order.
function vmtLineMonths(line) {
  return [...vmtRows, ...ghostVmtRows].filter(r => r.helmer === line).map(r => r.month).sort();
}
// A line's months that are in the rates (its analysis rows'), in order.
function vmtCountedMonths(line) {
  return vmtRows.filter(r => r.helmer === line).map(r => r.month).sort();
}
// Figures as the assumptions list prints them: a date ("Oct 18, 2026"), a
// month ("June 2026"), an authored figure to its own precision, at most four
// significant figures ("6.65M", "4M", "2.508M", "6B"), and a share to a tenth
// of a percent ("26.9%", "52%").
const ASSUMPTION_DAY = new Intl.DateTimeFormat(NUMBER_LOCALE, {month: "short", day: "numeric", year: "numeric", timeZone: "UTC"});
const ASSUMPTION_MONTH = new Intl.DateTimeFormat(NUMBER_LOCALE, {month: "long", year: "numeric", timeZone: "UTC"});
const ASSUMPTION_FIGURE = new Intl.NumberFormat(NUMBER_LOCALE, {notation: "compact", maximumSignificantDigits: 4});
const fmtDay = iso => ASSUMPTION_DAY.format(Date.parse(iso));
const fmtMonth = iso => ASSUMPTION_MONTH.format(Date.parse(iso + "-01"));
const fmtFigure = v => ASSUMPTION_FIGURE.format(v);
const fmtPct1 = share => `${Math.round(share * 1000) / 10}%`;

const ASSUMPTION_GROUPS = [
  {id: "tesla", title: "Tesla's miles"},
  {id: "waymo", title: "Waymo's miles"},
  {id: "zoox", title: "Zoox's miles"},
  // "How completely crashes are reported"
  {id: "reporting", title: "Fraction of crashes reported"},
  // "Which crashes count, and fault"
  {id: "incidents", title: "Which crashes count; fault assignment"},
  // "The statistical model"
  {id: "model", title: "Statistical model"},
  {id: "humans", title: "Human benchmarks"},
  // "Growth and forecasts"
  {id: "growth", title: "Forecasts"},
];
const ASSUMPTION_COLUMNS = [
  "Assumption",
  // column header meaning "Where it is set"
  "Where it's specified",
];
// The section has no intro (since 2026-11-21: the human emptied it, "goes
// without saying, I think"; until then a green paragraph above the tables,
// ASSUMPTIONS_INTRO, read "Each row names something the figures on this page
// take as given rather than measure: its value, what it affects, and whether
// the page's ranges and 95% CIs allow for it."). renderAssumptions draws the
// group tables alone, so no empty paragraph is left in the intro's place.

const ASSUMPTIONS = [
  // --- Tesla's miles --------------------------------------------------------
  {id: "tesla-deck-reading", group: "tesla", values: {callDay: "2025-10-22", spoken: 250000, chart: 224000},
    text: v => `From July 2025 through June 2026 Tesla's miles are its own 'Cumulative Paid Robotaxi Miles' chart, read from the vector paths of its Q4-2025, Q1-2026 and Q2-2026 update decks (${fmtWhole(vmtRowAt("Tesla", "2026-06").vmtCume)} miles by June 30, 2026), and taken as every mile of its Texas robotaxi service, empty driving included, with or without a safety monitor aboard. Tesla has not said what 'paid' counts: the chart has no footnote in any of the three decks (filed with its 8-Ks of [Jan 28, 2026](https://www.sec.gov/Archives/edgar/data/1318605/000162828026003837/exhibit991.htm), [Apr 22, 2026](https://www.sec.gov/Archives/edgar/data/1318605/000162828026026551/exhibit991.htm) and [Jul 22, 2026](https://www.sec.gov/Archives/edgar/data/1318605/000162828026049213/exhibit991.htm)), whose text says only that 'paid Robotaxi miles nearly doubled sequentially' in Q1 2026, and none of its earnings calls from October 2025 to October 2026 defines it. The reading is the one the other companies' miles take: Waymo's rider-only miles are its driving 'with no human behind the wheel' ([Waymo, 2023](https://assets.ctfassets.net/e6t5diu0txbw/3K0JwPci0fGL8j6IDu9Mo3/03a4741f5cb81c4957ef5f106a663b3e/Safety_Performance_of_Waymo_RO_at_1M_miles.pdf)), its cars 'not always occupied by a human (e.g., before or in between picking up passengers)' ([Kusano et al., 2023](https://arxiv.org/abs/2312.12675)), and the crashes NHTSA collects from every company include those with nobody aboard. One figure points the other way: Tesla's 'more than a quarter million miles' for the Austin fleet, on its call of ${fmtDay(v.callDay)}, is about ${Math.round(100 * (v.spoken / v.chart - 1))}% above the chart that day (about ${fmtWhole(v.chart)}), as it would be if 'paid' left empty driving out; the chart's range (below) still reaches it. Every all-modes Tesla rate through June 2026 rests on this reading (the Tesla (no safety monitor) line's rest on Tesla's safety page instead, below); if 'paid' means only miles with a rider aboard, the true total and Tesla's miles per incident are higher.`,
    covers: {Tesla: ["2025-07", "2026-06"]},
    where: [["data/vmt.csv", "tesla 2025-07 – 2026-06"], ["quals/tesla-vmt-provenance.qual.mjs", "PINS"]]},
  {id: "tesla-deck-ranges", group: "tesla", values: {cumLo: 0.97, cumHi: 1.15, monLo: 0.85, monHi: 1.25},
    text: v => `From September 2025 those months' ranges are judgment: a month-end total ${v.cumLo} to ${v.cumHi} times the chart's reading, and a month ${v.monLo} to ${v.monHi} times its miles, inside the difference of its month-end ranges. Under the rider-aboard reading, the ${Math.round(100 * (1 - TESLA_RIDE_BASIS.riderShare[1]))}% to ${Math.round(100 * (1 - TESLA_RIDE_BASIS.riderShare[0]))}% share of empty driving that Tesla's ride counts assume (below) would put the total ${(1 / TESLA_RIDE_BASIS.riderShare[1]).toFixed(2)} to ${(1 / TESLA_RIDE_BASIS.riderShare[0]).toFixed(2)} times the chart, above the ranges' top.`,
    where: [["data/vmt.csv", "tesla 2025-09 – 2026-06"], ["crashla.js", "TESLA_RIDE_BASIS"]]},
  {id: "tesla-launch-months", group: "tesla", values: {augLo: 18481, augHi: 19697},
    text: v => {
      const [jun, jul, aug] = ["2025-06", "2025-07", "2025-08"].map(month => vmtRowAt("Tesla", month));
      return `For June to August 2025 the three decks' readings disagree: July's month-end total is the one reading at or above Elluswamy's 'more than seven thousand miles' on the Jul 23, 2025 call, ${fmtWhole(jul.vmtCume)}; June's is Robotaxi Tracker's estimate ([https://robotaxitracker.com](https://robotaxitracker.com)), ${fmtWhole(jun.vmtCume)}, its range (${fmtWhole(jun.kyoomMin)} to ${fmtWhole(jun.kyoomMax)}) holding all three readings; August's is about ${fmtWhole(aug.vmtCume)}, a little above all three (${fmtWhole(v.augLo)} to ${fmtWhole(v.augHi)}). They enter every Tesla window that starts before September 2025, and August's month-end range also bounds every window that starts in September 2025.`;
    },
    covers: {Tesla: ["2025-06", "2025-08"]},
    where: [["data/vmt.csv", "tesla 2025-06 – 2025-08"], ["quals/tesla-vmt-provenance.qual.mjs", "DECK_READINGS, CALL_FLOOR_JUL_2025"]]},
  {id: "tesla-bay-area", group: "tesla", values: {},
    text: () => `Tesla's Bay Area service, which has a person in the driver's seat, is taken to be outside the chart: Tesla tracks it as a separate series, and the chart's ${fmtWhole(vmtRowAt("Tesla", "2025-08").vmtBest)} miles in August 2025 are too few to hold it. Its miles are left out of every Tesla rate, and so are its crashes, which Tesla files, when NHTSA's rules call for a report, in NHTSA's driver-assistance file, which the page does not count; no range carries this.`,
    where: [["data/vmt.csv", "tesla 2025-09 – 2026-06"], ["data/slurp.py", "NON_ADS_FILE_REVIEW_TYPES"]]},
  {id: "tesla-drivers-seat", group: "tesla", values: {},
    text: () => `From September 2025 to June 2026 the chart's miles may include trips with a safety monitor in the driver's seat (Tesla said so of highway trips in September 2025, and a rider reported routine ones in Austin in January 2026). A crash on such a trip, if it ran as FSD (Supervised), would be filed, if at all, in that driver-assistance file, and only when a Level 2 trigger such as a hospital transport or an airbag deployment applies, while its miles stay in Tesla's rates: a bias in Tesla's favor of unknown size that no range carries.`,
    where: [["data/vmt.csv", "tesla 2025-09 – 2026-06"]]},
  {id: "tesla-no-monitor-scope", group: "tesla", values: {allModesFrom: "2026-07"},
    text: v => `Tesla's no-monitor miles are taken as Tesla defines them on its Robotaxi Safety Report page: driving with no safety monitor in the car, remote help or takeover included. Tesla does not say whether repositioning, employee rides or Cybercab testing are in them. They are the whole denominator of the Tesla (no safety monitor) line, which starts in ${fmtMonth(vmtLineMonths("TeslaNoMonitor")[0])}, and most of Tesla's all-modes miles from ${fmtMonth(v.allModesFrom)}; no range carries the question.`,
    where: [["data/vmt.csv", "teslanomonitor"], ["data/README.md", "Tesla's no-monitor line"]]},
  {id: "tesla-no-monitor-band", group: "tesla", values: {pct: 3},
    text: v => `For January to September 2026 a month's no-monitor miles are the safety page's city totals at its end, read between the page's weekly figures as if each week's miles were spread evenly over its days. Its range runs ${v.pct}% beyond the lower and the higher of the page's and the update deck's readings (its low edge at least half the page's figure), a judgment for that reading. The Tesla (no safety monitor) line's rates for those months rest on it.`,
    covers: {TeslaNoMonitor: ["2026-01", "2026-09"]},
    where: [["data/vmt.csv", "teslanomonitor 2026-01 – 2026-09"], ["quals/tesla-unsupervised-floor.qual.mjs", "NO_MONITOR"]]},
  {id: "tesla-monitor-aboard", group: "tesla", values: {held: 33000, shareTop: 1.27},
    text: v => {
      const deck = vmtRowAt("Tesla", "2026-06").vmtBest, page = vmtRowAt("TeslaNoMonitor", "2026-06").vmtBest;
      return `From July 2026 Tesla's all-modes line adds the miles driven with a safety monitor aboard. These have not been measured since June 2026 and are held at June's remainder, ${fmtWhole(deck - page)} (the deck's ${fmtWhole(deck)} less the page's ${fmtWhole(page)}), rounded to ${fmtWhole(v.held)} a month. Their own range runs from none to a monitor-aboard share of June's ${Math.round(100 * (deck - page) / deck)}% (all-modes miles ${v.shareTop} times the no-monitor miles), and the line's range combines it with the no-monitor line's range as independent errors, in quadrature on a log scale, at both edges, the two errors having separate causes; every all-modes rate from July 2026 rests on it.`;
    },
    covers: {Tesla: ["2026-07", "2026-12"]},
    where: [["quals/tesla-every-mode.mjs", "MONITOR_ABOARD, MONITOR_ABOARD_CAP, everyMode"], ["data/vmt.csv", "tesla 2026-07 – 2026-12"]]},
  // Since 2026-12-04 the miles after the last day Tesla's safety page has
  // measured are those Tesla's own live counter added between its two bases,
  // split by day (the human: "ok, let's trust tesla's counter"; of the split,
  // "but 2 sounds more principled, incorporating all available evidence to
  // get the best possible estimates", then "ok" to the form built):
  // tesla-counter, tesla-counter-scope and tesla-counter-split, with the
  // four camera entries, which now describe Austin's days alone, and
  // tesla-oct-nov-ranges, the months' ranges. tesla-counter-scope is the one
  // entry on what the counter counts, no-monitor miles or every mode's (the
  // human, 2026-12-04: "can you add internal notes about this uncertainty
  // and add an assumption to the public list of assumptions, and make sure
  // the error bars are wide enough to cover both possibilities?"). Until
  // 2026-12-04 the camera entries described the whole estimate: Robotaxi
  // Tracker's Austin camera counts calibrated on Tesla's miles in every city
  // (258,938 miles per unit of weekly mean rate), each day past the page's
  // last times that ratio.
  {id: "tesla-counter", group: "tesla", values: {pageThrough: "2026-10-18", readOn: "2026-12-21", from: 3112541, to: 10159095, toDay: "2026-12-02", toHour: 13},
    text: v => {
      const days = (Date.parse(v.toDay) - Date.parse(v.pageThrough)) / 86400000 - 1;
      return `Past the last day Tesla's safety page has measured (${fmtDay(v.pageThrough)}; unchanged when read on ${fmtDay(v.readOn)}), both Tesla lines' miles rest on Tesla's live counter of 'Miles Driven Autonomously'. The counter's base, a constant of the script on Tesla's Robotaxi page and its [safety page](https://www.tesla.com/robotaxi/safety), moved from ${fmtWhole(v.from)} miles at the end of ${fmtDay(v.pageThrough)}, the safety page's no-monitor total, to ${fmtWhole(v.to)} at ${v.toHour}:00 Austin time on ${fmtDay(v.toDay)}: ${fmtWhole(v.to - v.from)} miles in ${days} days and ${v.toHour} hours of Austin's calendar. The counter is trusted as Tesla's own figure, though Tesla does not say whether the new base is a count or an estimate: that page says the counter 'estimates miles driven at the fleet's current pace'. No range carries an error in the base itself; what the base counts is the next entry's question. Tesla's rates count the counter's miles in full through ${fmtMonth(vmtCountedMonths("Tesla").at(-1))}, and the months after it show only on the charts.`;
    },
    covers: {Tesla: ["2026-10", "2026-11"], TeslaNoMonitor: ["2026-10", "2026-11"]},
    where: [["quals/tesla-camera-miles.qual.mjs", "COUNTER, MEASURED"], ["data/vmt.csv", "teslanomonitor 2026-10 – 2026-11"], ["data/README.md", "Ghost months"]]},
  {id: "tesla-counter-scope", group: "tesla", values: {from: "2026-10-19", to: "2026-12-02", base: 10159095, counted: 7046554, aboard: 2375432, left: 4671122, oldTotal: 10050000, pct: 1.1, months: ["2026-10", "2026-11"], otherMiles: [2228000, 3415000], gap: 0.066},
    text: v => {
      const rows = v.months.map(month => vmtRowAt("TeslaNoMonitor", month));
      const months = v.months.map((month, i) => `${fmtMonth(month)} ${fmtWhole(rows[i].vmtBest)} no-monitor miles against about ${fmtWhole(v.otherMiles[i])}`);
      const floors = rows.map(row => fmtWhole(row.vmtMin));
      return `Tesla's counter base of ${fmtDay(v.to)}, ${fmtWhole(v.base)}, is read as miles with no safety monitor aboard, which makes the no-monitor miles of ${fmtDay(v.from)} to ${fmtDay(v.to)} the whole rise between the counter's two bases, ${fmtWhole(v.counted)}. The base may instead count every mode since the June 2025 launch, which makes them that rise less every monitor-aboard mile of the all-modes line through that date (${fmtWhole(v.aboard)}, measured through June 2026 and assumed after it, above): ${fmtWhole(v.left)}. Split by day the same way (below), the two readings give ${months.join(" and ")}. The central keeps the no-monitor reading because Tesla's safety page shows the counter under the label it gives its no-monitor total and says its report leaves out 'the miles driven with a safety monitor in the vehicle'. The other reading is not ruled out: Tesla's posts say 'Over 10 million autonomous miles' and 'our entire fleet has driven over 10 million autonomous miles', and under the camera estimate this replaced the all-modes line came to about ${fmtFigure(v.oldTotal)} miles that day, within ${v.pct}% of the base. So each of those months' floors on the no-monitor line (${floors.join(" and ")}) is its miles under the other reading less the ${v.gap} on a log scale that every edge takes for the gap between Tesla's safety page and its deck (below), lower in every one of them than the low edge the split's own range gives, and both Tesla lines' ranges for those months reach down past that reading: the ranges carry the question, and the central does not. The allowance also holds that reading if the other cities' miles came late in November, as the pace the counter runs at would then imply. It settles when Tesla's safety page adds weeks or its next deck charts those months' miles.`;
    },
    where: [["quals/tesla-camera-miles.qual.mjs", "COUNTER, ABOARD, OTHER_READING, LATE_RISE, PAGE_DECK_GAP"], ["quals/tesla-every-mode.mjs", "MONITOR_ABOARD"], ["data/vmt.csv", "teslanomonitor 2026-10 – 2026-11"], ["data/README.md", "Ghost months"]]},
  {id: "tesla-counter-split", group: "tesla", values: {austin: 3495000, others: 3551000, start: 17128, end: 142339, endPace: 242000, pace: TESLA_COUNTER_PACE, paceLo: 0.75, paceHi: 1.25},
    text: v => `The counter does not say on which days those miles were driven, so they are split by day. Austin's days come from traffic-camera counts (below), about ${fmtWhole(v.austin)} of the miles. The other cities take the rest, about ${fmtWhole(v.others)}, as a daily pace rising in a straight line from ${fmtWhole(v.start)} miles a day, their average in the last week Tesla's page measured, to the one end value that makes the days sum to the counter's miles, ${fmtWhole(v.end)}. That line is an assumed shape: no source gives the other cities' miles after that week, and Tesla opened cities and began Cybercab rides in Dallas on particular days of November. Its one check is the pace the counter itself runs at from its new base, ${fmtWhole(v.pace)} miles a day: the split ends at about ${fmtWhole(v.endPace)}, and a qual stops if that leaves ${v.paceLo} to ${v.paceHi} times the counter's pace. The split sets how the counter's miles fall among the months: ${fmtWhole(vmtRowAt("TeslaNoMonitor", "2026-10").vmtBest)} no-monitor miles for October 2026, the miles Tesla's page measured included, and ${fmtWhole(vmtRowAt("TeslaNoMonitor", "2026-11").vmtBest)} for November, the rest falling in December. The months' ranges move only Austin's part (below); no range carries another shape for the other cities' pace.`,
    where: [["quals/tesla-camera-miles.qual.mjs", "TESLA_WEEKS, OTHERS_START, PACE_RANGE"], ["data/README.md", "Ghost months"]]},
  {id: "tesla-camera-ratio", group: "tesla", values: {K: 198367, n: 4, calFrom: "2026-09-21", calTo: "2026-10-18", within: 12},
    text: v => `Austin's days come from Robotaxi Tracker's Camera watch ([https://robotaxitracker.com/cameras](https://robotaxitracker.com/cameras)), Cybercabs per 1,000 vehicles seen on Austin's public traffic cameras. Each day gets ${fmtWhole(v.K)} miles per unit of its Monday-to-Sunday week's mean rate, over 7: the geometric mean of the ratio of Tesla's weekly Austin miles, from its safety page, to that rate over the ${v.n} weeks both cover (${fmtDay(v.calFrom)} to ${fmtDay(v.calTo)}), each week within ${v.within}% of it. Austin's miles rest on that ratio holding after those weeks, which it would not if Cybercabs' share of Tesla's Austin miles or the other traffic those cameras see changed. Since the other cities take the rest of the counter's miles, an error in it moves miles between Austin and the other cities, and so between months, not the total.`,
    where: [["quals/tesla-camera-miles.qual.mjs", "AUSTIN_WEEKS, CAMERA_WEEKS"], ["data/slurp.py", "CAMERA_TABLE, camera_week_means"], ["data/README.md", "Ghost months"]]},
  {id: "tesla-camera-calibration", group: "tesla", values: {lo: 0.75, hi: 1.33, n: 4},
    text: v => `Each of Austin's days has a range that starts at ${v.lo.toFixed(2)} to ${v.hi.toFixed(2)} times its miles, the 95% prediction interval for one new week from those ${v.n} weeks' scatter, and Austin's days are taken at their low edges together and at their high edges together, as if every day's error ran the same way.`,
    where: [["quals/tesla-camera-miles.qual.mjs", "T975"]]},
  {id: "tesla-camera-drift", group: "tesla", values: {z: 1.96, drift: 0.07, mid: "2026-10-05", fDay: "2026-10-19", lDay: "2026-12-02", fLo: 0.74, fHi: 1.35, lLo: 0.71, lHi: 1.41, noLo: 0.5, noHi: 2},
    text: v => `Each such day's range then widens for drift since those weeks, in Robotaxi Tracker's Cybercab detector, its cameras or the ratio itself: ${v.z} × ${v.drift} on a log scale times the square root of the day's distance in months from the weeks' middle (the start of ${fmtDay(v.mid)}), combined with the first part as independent errors. That gives ${v.fLo.toFixed(2)} to ${v.fHi.toFixed(2)} times on ${fmtDay(v.fDay)} and ${v.lLo.toFixed(2)} to ${v.lHi.toFixed(2)} times on ${fmtDay(v.lDay)}. The ${v.drift} is the drift allowance of Zoox's ranges (below), an assumed number with no data behind it. Any day of the split after the last complete camera week uses that week's pace, with a range of ${v.noLo} to ${v.noHi} times its miles.`,
    where: [["quals/tesla-camera-miles.qual.mjs", "DRIFT, Z975, MONTH_DAYS, NO_DATA"]]},
  // Until 2026-12-15 this entry held the Dec 2 update's pace for the rest of
  // December (values covered, pace TESLA_COUNTER_PACE, factor).
  {id: "tesla-counter-projection", group: "tesla", values: {covered: 369504, baseDay: "2026-12-02", basePace: TESLA_COUNTER_PACE,
    readMiles: Math.round(TESLA_COUNTER_LATEST.miles), read: 7418257, readDay: "2026-12-23", readHour: 11, restDays: 8, restHours: 13,
    pace: TESLA_COUNTER_LATEST.pace, factor: 2},
    text: v => `The split of the miles between Tesla's first two counter updates assigns ${fmtWhole(v.covered)} no-monitor miles to December through 13:00 Austin time on ${fmtDay(v.baseDay)}. [Tesla's counter](https://www.tesla.com/robotaxi/safety) has since come from hourly readings that each state a pace, and the Wayback Machine's capture of the newest puts it at ${fmtWhole(v.readMiles)} miles at ${v.readHour}:00 Austin time on ${fmtDay(v.readDay)}, ${fmtWhole(v.read)} more than at that update, all counted in December. For the remaining ${v.restDays} days and ${v.restHours} hours, the central holds the ${fmtWhole(v.pace)} miles a day that reading states, the average of the seven days before it and ${Math.round(100 * (v.pace / v.basePace - 1))}% above the ${fmtWhole(v.basePace)} a day stated at the ${fmtDay(v.baseDay)} update, so it assumes no growth or fall after that week. Those days' pace could range from ${1 / v.factor} to ${v.factor} times it, a width set by judgment.`,
    covers: {Tesla: ["2026-12", "2026-12"], TeslaNoMonitor: ["2026-12", "2026-12"]},
    where: [["quals/tesla-camera-miles.qual.mjs", "COUNTER, READINGS, PACE_FACTOR"], ["crashla.js", "TESLA_COUNTER_LATEST"], ["data/vmt.csv", "teslanomonitor 2026-12 – 2026-12"], ["data/README.md", "Ghost months"]]},
  {id: "tesla-oct-nov-ranges", group: "tesla", values: {gap: 0.066, months: {"2026-10": [2304000, 2600000], "2026-11": [5285000, 5531000]}},
    text: v => {
      const months = Object.entries(v.months).map(([month, [lo, hi]]) => `for ${fmtMonth(month)}, about ${fmtWhole(lo)} to ${fmtWhole(hi)} across the three splits and a top of ${fmtWhole(vmtRowAt("TeslaNoMonitor", month).vmtMax)} with the gap`);
      return `A month's no-monitor range comes from two more splits, Austin's days at their low edges together and at their high edges together, the other cities taking the rest of the counter's miles each time: what Austin loses the other cities gain, so a month moves less than Austin does. Each edge then widens by ${v.gap} on a log scale (about ${(100 * (Math.exp(v.gap) - 1)).toFixed(1)}%), combined as an independent error, for the gap between Tesla's safety page and its deck: 1.96 times the root mean square of their monthly gap over April to September 2026. That gives, ${months.join("; ")}. The months' floors lie under these ranges' low edges: they come from the other reading of what the counter counts (above). The all-modes line's range follows from the no-monitor line's (above).`;
    },
    where: [["quals/tesla-camera-miles.qual.mjs", "SPLITS, PAGE_DECK_GAP"], ["data/README.md", "Ghost months"]]},

  // --- Waymo's miles --------------------------------------------------------
  {id: "waymo-definition", group: "waymo", values: {oldFrom: "2022-12", oldTo: "2025-03", depFrom: "2023-08"},
    text: v => `Waymo's published 'rider-only miles' are taken as every US mile its cars drove with no human driver, empty driving included and none abroad (Waymo does not say); every Waymo rate rests on this, and no range carries it. CPUC's older pilot figures, ${fmtMonth(v.oldFrom)} to ${fmtMonth(v.oldTo)}, which count miles 'during passenger service', are read as the pilot program's driverless miles, empty driving included, the scope of the field that follows them; from ${fmtMonth(v.depFrom)} they are added to CPUC's deployment miles, and before then they stand alone. California miles that CPUC misses fall into the rest of the US estimate, so this moves only how the miles between two published totals split among the months.`,
    where: [["data/README.md", "Waymo anchors"], ["data/waymo-ca-sources.json", "field"]]},
  {id: "waymo-hub-anchors", group: "waymo", values: {eBest: 8144000, eLo: 6414000, eHi: 9882000, sepE: 5726787, sepLo: 3790000, sepHi: 8890000, decAtlanta: 3500000, decE: 3700000},
    text: v => `From March 2025 each Waymo lifetime anchor is its Safety Impact hub's 'All Locations' total (at September 2026 the sum of its county figures, about 4,000 miles more), taken as exact, plus E: an estimate of the miles in places the hub did not yet count at that date. In March 2025 E was the miles the hub listed apart for Mountain View and Atlanta. From June to December 2025 it was mostly Atlanta (about ${fmtFigure(v.decAtlanta)} of December 2025's ${fmtFigure(v.decE)}, sized as the hub's March 2026 Atlanta total less a guessed first-quarter increment), and also held Santa Clara until the hub counted it and, from late 2025, the newer metros. At the March and June 2026 anchors E is Miami, Dallas, Houston, San Antonio, Orlando and Nashville, which the hub counts from its release of December 16, 2026 (below): ${fmtFigure(v.eBest)} at June's (${fmtFigure(v.eLo)} to ${fmtFigure(v.eHi)}). At the September 2026 anchor, the hub's total through September, E is Denver, Las Vegas and Tampa, which it still does not count, plus California's miles on CPUC's basis beyond those of the hub's four California counties (below): ${fmtFigure(v.sepE)} (${fmtFigure(v.sepLo)} to ${fmtFigure(v.sepHi)}). E's range is the anchor's whole range, and Waymo's rates from 2025 on rest on it.`,
    where: [["data/waymo_vmt.py", "KNOTS"], ["data/README.md", "Waymo anchors"], ["quals/waymo-vmt-model.qual.mjs", "HUB"]]},
  {id: "waymo-e-size", group: "waymo", values: {lifetime: 16485662, reports: 83, q1: 14, h1: 41, rate: 5.03},
    text: v => `The six metros the hub first counted in its release of December 16, 2026 (Miami, Dallas, Houston, San Antonio, Orlando and Nashville) have the lifetime miles it gives them through September 2026, ${fmtFigure(v.lifetime)}, shared out among 2026's first three quarters by their in-scope crash reports (${v.reports} in all, ${v.q1} through March and ${v.h1} through June), at ${v.rate} reports per million miles in each, and within a quarter by the earlier months' shape (below); each anchor's E range is its share's 95% Wilson interval. Denver, Las Vegas and Tampa take the same miles per report, their range the exact Poisson intervals of their reports and of the six metros'. San Diego's miles are in CPUC's statewide filing, and its reports are left out. So for those metros Waymo's crash rate is the same in each of those quarters by assumption: their miles are shared out by the very reports they divide.`,
    where: [["data/README.md", "Waymo anchors"], ["quals/waymo-vmt-model.qual.mjs", "SIX_LIFETIME, REPORTS"]]},
  {id: "waymo-pre-series", group: "waymo", values: {c: 205000, lo: 150000, hi: 260000},
    text: v => `Every Waymo lifetime figure is taken to include the same miles driven before July 2021, where the series starts: ${fmtWhole(v.c)} (${fmtWhole(v.lo)} to ${fmtWhole(v.hi)}), from Waymo's yearly totals, with January to June 2021 between its late-2020 daily rate and half of 2021's miles. That shared ${fmtWhole(PRE_SERIES_OFFSET.Waymo.range)}-mile range is in every month-end range from ${fmtMonth(PRE_SERIES_OFFSET.Waymo.from)}, and part of it in the earlier ones, and cancels in windows starting after ${fmtMonth(PRE_SERIES_OFFSET.Waymo.from)}.`,
    where: [["data/waymo_vmt.py", "OFFSET"], ["crashla.js", "PRE_SERIES_OFFSET"]]},
  {id: "waymo-early-figures", group: "waymo", values: {o714: 7150000, floor: 14800000, floorMonth: "2024-03", jLo: 0.5, jHi: 2},
    text: v => `Waymo's figures before 2025 are read at their printed precision, with a judgment where one is loose: Swiss Re's count 'to 8/1/2023' may include August 1, 'over 7.14 million' (October 2023) means under ${fmtFigure(v.o714)}, 'Over ${fmtFigure(v.floor)}' (${fmtMonth(v.floorMonth)}) is a floor on all of Waymo's miles, and January 22 to 31, 2023, after the first million, are allowed ${v.jLo} to ${v.jHi} times January's earlier daily rate. Only windows reaching back before 2025 rest on them.`,
    where: [["data/waymo_vmt.py", "KNOTS, FLOORS"]]},
  {id: "waymo-allocation", group: "waymo", values: {alloc: 0.2, caFrom: "2022-12"},
    text: v => `Between Waymo's published totals through March 2026, California's months from ${fmtMonth(v.caFrom)} are CPUC's measured miles and the rest is spread by daily rates drawn as straight lines between the intervals' midpoints, each interval's total kept. Only that rest carries a range: ${v.alloc.toFixed(2)} on a log scale times √((n − 1)/2) for an interval of n months up to six (${v.alloc.toFixed(2)} for three), and half to twice for 2022's twelve months. That width is a prior checked by hiding California's measured months, not on national data.`,
    covers: {Waymo: ["2021-07", "2026-03"]},
    where: [["data/waymo_vmt.py", "ALLOC, CALIBRATED_MONTHS, LONG_INTERVAL_WIDTH"]]},
  {id: "waymo-california-ratio", group: "waymo", values: {q2: 1.0576, q1: 1.04, q3: 0.9265, rows: 36582376, filed: 34590033, hub: 32047324, ca: 3},
    text: v => `From July 2026 Waymo's California miles are CPUC's filed miles times ${v.q2}, the ratio of the hub's four California counties to CPUC's statewide total in the second quarter of 2026 (from April to June it only splits that measured quarter by CPUC's months; the first quarter's ratio was ${v.q1.toFixed(3)}). In the third quarter the hub's four counties came to only ${v.q3} of CPUC's statewide miles. The rows keep CPUC's basis, the count of every driverless mile under California's permits, which is what the crash counts hold, and still raise it by the second quarter's ratio, for miles CPUC may miss: ${fmtFigure(v.rows)} for the quarter, where CPUC's own count is ${fmtFigure(v.filed)} and the hub's counties had ${fmtFigure(v.hub)}. Both lie below the range on purpose. If either is the right count, Waymo's miles run high and its rates look better than they are. The September 2026 anchor carries the difference from the hub in E (above). The second quarter's ratio is carried through September 2026, and the months after start from September's miles, which hold it (below). Its share of the range is ${v.ca}% either way from April to September 2026.`,
    where: [["quals/waymo-vmt-model.qual.mjs", "q2Ratio, CA_BAND, CA_HUB_Q3"], ["data/README.md", "Waymo anchors"]]},
  {id: "waymo-county-extrapolation", group: "waymo", values: {pct: 10},
    text: v => `For April to June 2026 the hub's measured second-quarter miles for Phoenix, Austin and Atlanta are split into months by the earlier months' shape, and for July to September its measured third-quarter miles likewise (since the hub's release of December 16, 2026; until then they were extrapolated from the second quarter's rates within 25% either way), each month within ${v.pct}% either way. The six newer metros' quarterly shares are split the same way. That split is judgment, and a month's range adds its parts' edges as if their errors ran the same way.`,
    covers: {Waymo: ["2026-04", "2026-09"]},
    where: [["data/vmt.csv", "waymo 2026-04 – 2026-09"], ["quals/waymo-vmt-model.qual.mjs", "MEASURED_SPLIT, HUB_Q3, SHAPE"]]},
  {id: "waymo-weather", group: "waymo", values: {sep: 100000, oct: 170000, nov: 965000, denver: 28000, losAngeles: 131000, bayShare: 29.1, laShare: 26.8},
    text: v => `Weather pauses come off Waymo's estimate for October to December 2026. October's, about ${fmtWhole(v.oct)} miles, is judged from Robotaxi Tracker's app-availability data ([https://robotaxitracker.com/wait-times](https://robotaxitracker.com/wait-times)), where every pickup point in a city was unavailable. September's row is the hub's measured quarter, which already holds its pauses, so its judged ${fmtWhole(v.sep)} is only added back to the pace the later months start from. A pause whose place and hours are known costs that place's share of Waymo's US miles, as this page counts them, at the daily pace of its days: ${fmtWhole(v.nov)} miles for two Bay Area pauses of November, about 83 hours at ${v.bayShare}% (the Bay Area's part of the hub's third-quarter miles in California, times California's part of the US total); ${fmtWhole(v.losAngeles)} for Los Angeles on Dec 1, at ${v.laShare}%, its 12 hours assumed between two looks at the app a day apart; and ${fmtWhole(v.denver)} for Denver's four snow days, its share of the newer metros' miles taken from its share of their crash reports. San Diego's pause has no known length and no deduction. The months' ranges give these conversions no allowance of their own.`,
    where: [["data/vmt.csv", "waymo 2026-10 – 2026-12"], ["quals/waymo-vmt-model.qual.mjs", "PAUSES, TIMED_PAUSES, HUB_Q3_PLACES, SEPTEMBER_NEWER"]]},
  {id: "waymo-projection", group: "waymo", values: {post: "2026-12-22", through: "2026-12-21", lifetime: 420000000, weekly: 7000000, start: 814950, end: 1017523, week: 7.08, higher: 11},
    text: v => {
      const last = vmtLineMonths("Waymo").at(-1);
      const low = MILES_FORECAST.find(f => f.helmer === "Waymo").components[0].parts[0].lo;
      return `No source splits Waymo's miles after September 2026 by month. Its [year-end post](https://waymo.com/blog/2026/12/2026-year-in-review/) of ${fmtDay(v.post)} gives two floors: a lifetime total of 'over ${fmtWhole(v.lifetime / 1e6)} million fully autonomous miles' and a pace of 'more than ${fmtWhole(v.weekly / 1e6)} million miles every week'. October to December follow the least steady growth that meets both: miles a day rise in a straight line from September's daily rate before its weather deduction, ${fmtWhole(v.start)}, to ${fmtWhole(v.end)} on ${fmtDay(v.through)}, the last whole day before the post, less those pauses, and hold there to the month's end. On that line the lifetime total reaches ${fmtWhole(v.lifetime / 1e6)} million on that day and the week to it runs at ${v.week} million miles, so Waymo's two figures agree with each other and with September's total. Growth may have come in steps instead, and since both figures are floors the true miles are likelier above the estimate than below it. The lifetime figure is taken to count the same miles as this page's total, the California miles beyond the hub's counties included (above); if it leaves those out, as the hub does, these months' miles ran about ${v.higher}% higher, inside their ranges (below). Nothing separate is taken off for Waymo's halt of freeway driving from November 11, 2026, since both figures came after it. Waymo's rates run through ${fmtMonth(vmtCountedMonths("Waymo").at(-1))}; the months after it show only on the charts, and the last, ${fmtMonth(last)}, held flat, sets the low edge of Waymo's miles forecast (${fmtFigure(low)}, below).`;
    },
    covers: {Waymo: ["2026-10", "2026-12"]},
    where: [["data/vmt.csv", "waymo 2026-10 – 2026-12"], ["data/README.md", "Ghost months"], ["quals/waymo-vmt-model.qual.mjs", "STATED, PAUSES"]]},
  {id: "waymo-ghost-range", group: "waymo", values: {shape: 0.2, caFrom: "2024-01", inside: 86, tested: 90, sinceLo: 72008341, sinceHi: 81522125, top: 8000000},
    text: v => {
      const row = vmtRowAt("Waymo", "2026-10");
      const edge = side => (row[side] / row.vmtBest).toFixed(3);
      return `Each of those months ranges from ${edge("vmtMin")} to ${edge("vmtMax")} times its estimate, two parts combined as independent errors. One is how far a month can lie from the line, ${v.shape.toFixed(2)} either way on a log scale, the allowance the months through March 2026 have (above): rebuilding California's measured months the same way, three at a time from their total and the month before them, from ${fmtMonth(v.caFrom)} on, put ${v.inside} of ${v.tested} within it, the misses all around June 2025's shutdown. The other is the total from October 1 through ${fmtDay("2026-12-21")}, ${fmtFigure(v.sinceLo)} to ${fmtFigure(v.sinceHi)} miles: from the lifetime floor less September's total at its high edge, to a last week just under ${fmtWhole(v.top / 1e6)} million.`;
    },
    where: [["data/README.md", "Ghost months"], ["quals/waymo-vmt-model.qual.mjs", "STATED, MONTH_SHAPE"]]},

  // --- Zoox's miles ---------------------------------------------------------
  {id: "zoox-statements", group: "zoox", values: {s0: [1250000, 1350000], s1: [1880000, 2000000], s2: [3000000, 3200000]},
    text: v => `Zoox's four mileage statements are read as ranges: its millionth mile, 'just last week' in Fortune's report of what its CTO said on Monday, Dec 8, 2025, as December 1 to 7; 'approximately 1.3 million' at Dec 31, 2025 as ${fmtFigure(v.s0[0])} to ${fmtFigure(v.s0[1])}; 'nearly two million' (Mar 24, 2026) as ${fmtFigure(v.s1[0])} to ${fmtFigure(v.s1[1])}; 'more than 3 million' (Aug 5, 2026) as ${fmtFigure(v.s2[0])} to ${fmtFigure(v.s2[1])}, though the month-end ranges take only its floor. Each is taken as all-time driverless miles in every city, without safety-driver testing; every Zoox rate from June 2025 rests on them.`,
    where: [["quals/zoox-vmt-model.qual.mjs", "S0, S1, S2, CROSS"], ["data/README.md", "Zoox anchors"]]},
  {id: "zoox-path", group: "zoox", values: {rateLo: 5635, rateHi: 7049},
    text: v => `Zoox's miles outside California, mostly Las Vegas, follow the smoothest path those statements allow: the least month-to-month change in their daily rate from May 2025. It runs along two of the statements' edges, the most miles allowed through Nov 30, 2025 (the millionth mile not before Dec 1) and the fewest through Dec 31, 2025 (1.25 million), so June to November 2025's miles sit at the high end of what the statements allow and December 2025's at the low end. The rate held after December (below) is at neither end: the statements allow any flat rate from ${fmtWhole(v.rateLo)} to ${fmtWhole(v.rateHi)} miles a driving day. The ranges allow the rest.`,
    where: [["quals/zoox-vmt-model.qual.mjs", "BINDING, CONSTRAINTS"]]},
  {id: "zoox-flat-rate", group: "zoox", values: {rate: 6500.65, pause: 5, cap: 100, nhtsaCars: 600},
    text: v => `From December 2025 that path holds Las Vegas at ${v.rate.toLocaleString(NUMBER_LOCALE, {minimumFractionDigits: 2})} miles a driving day through ${fmtMonth(vmtLineMonths("Zoox").at(-1))}, with no growth, since no later statement requires a change; a passenger outage on January 22 to 26, 2026 counts as ${v.pause} days without driving there. The end of Las Vegas's ${v.cap}-car cap (Sep 25, 2026) and the ${v.nhtsaCars} cars NHTSA now allows at once are not modeled.`,
    where: [["quals/zoox-vmt-model.qual.mjs", "LV_PAUSE"], ["data/vmt.csv", "zoox 2025-12 – 2026-12"]]},
  {id: "zoox-early-las-vegas", group: "zoox", values: {},
    text: () => `For May 2024 to May 2025 Zoox's Las Vegas miles are taken as equal to its California driverless miles in the CA DMV's reports, with half to twice that in the range. For June to December 2025 a month's range is its California miles plus half to twice its Las Vegas share, cut to what the statements allow. No Las Vegas mileage exists to check either.`,
    covers: {Zoox: ["2024-05", "2025-12"]},
    where: [["data/vmt.csv", "zoox 2024-05 – 2025-12"], ["quals/zoox-vmt-model.qual.mjs", "LV_MAY_RATE"]]},
  {id: "zoox-pre-series", group: "zoox", values: {pre: 40080, ca: 20174, lv: 19906},
    text: v => `The series starts in ${fmtMonth(vmtLineMonths("Zoox")[0])}, with Zoox's first counted crash. The ${fmtWhole(v.pre)} driverless miles before it (California's ${fmtWhole(v.ca)} from February 2023 plus ${fmtWhole(v.lv)} assumed for Las Vegas, equal to California's June 2023 to April 2024, at half to twice) come off every statement, and their shared ${fmtWhole(PRE_SERIES_OFFSET.Zoox.range)}-mile range cancels in windows starting after ${fmtMonth(PRE_SERIES_OFFSET.Zoox.from)}.`,
    where: [["quals/zoox-vmt-model.qual.mjs", "PRE, PRE_C"], ["crashla.js", "PRE_SERIES_OFFSET"]]},
  {id: "zoox-december-california", group: "zoox", values: {dec: 48480, decLo: 36482, decHi: 60803, share: 0.6},
    text: v => `December 2025's California miles, ${fmtWhole(v.dec)}, assume November's ratio of DMV to CPUC miles held in December, within ${fmtWhole(v.decLo)}, CPUC's own December figure, to ${fmtWhole(v.decHi)}, the reading in which CPUC's figure is ${Math.round(100 * v.share)}% of the DMV's. With the path pinned at 1.25 million on Dec 31, an error here passes, the other way, into Las Vegas's daily rate and so into every 2026 month, and no range carries that.`,
    where: [["quals/zoox-vmt-model.qual.mjs", "CA_2025, CA_2025_LO, CA_2025_HI"]]},
  {id: "zoox-dmv-factor", group: "zoox", values: {f: 1.19, lo: 1.05, hi: 1.33, lastCpuc: "2026-09", g: 5.1},
    text: v => `From January 2026 Zoox's California miles are CPUC's driverless pilot miles times ${v.f}, for the miles the DMV counts and CPUC does not: the middle of ${v.lo} to ${v.hi}, ${v.hi} being November 2025's measured ratio, with no 2026 ratio measured. After CPUC's last month (${fmtMonth(v.lastCpuc)}) they grow ${v.g}% a month, a prior. Only September 2026's range carries the factor's spread.`,
    where: [["quals/zoox-vmt-model.qual.mjs", "DMV_FACTOR, dmvFactorRange, GROWTH"]]},
  {id: "zoox-range-formula", group: "zoox", values: {r: 0.065, d: 0.07, n: 0.09},
    text: v => `For January to August 2026 a month's range is e^(±1.96σ) times its miles, with σ = √(${v.r}² + ${v.d}² × h + ${v.n}²): the statements' rounding, drift in the rate per square root of a month (h months from the middle of the stretch between the statements around the month) and month-to-month noise. All three numbers are priors with no data behind them, since read as ranges the statements allow one flat rate.`,
    covers: {Zoox: ["2026-01", "2026-08"]},
    where: [["quals/zoox-vmt-model.qual.mjs", "sigmaOf, Q1, W2"], ["data/README.md", "Ghost months"]]},
  {id: "zoox-no-data", group: "zoox", values: {lo: 1.05, hi: 1.33, noLo: 0.5, noHi: 2},
    text: v => `September 2026's range is CPUC's filed California miles times ${v.lo} to ${v.hi} plus half to twice the rest. October and November, which nothing measures, take ${v.noLo} to ${v.noHi} times their whole estimate, the range this page gives months with no data, which may be too narrow at the top now that Las Vegas's vehicle cap has ended. December takes the same range. Zoox reported expanded San Francisco service on Dec 1 without reporting miles. Zoox's rates run through ${fmtMonth(vmtCountedMonths("Zoox").at(-1))}; the months after it show only on the charts.`,
    covers: {Zoox: ["2026-09", "2026-12"]},
    where: [["quals/zoox-vmt-model.qual.mjs", "NO_DATA, LAST_STATEMENT_MONTH, RESTATED_THROUGH"]]},
  {id: "zoox-carry", group: "zoox", values: {lo: 0.7, hi: 1.3},
    text: v => `The March 2026 statement is carried to the end of March, its low edge from its date at ${v.lo} times the path's daily miles and its high edge from a week before it at ${v.hi} times; the August statement is carried back to the end of July as a floor only, August 1 to 5 taken off at up to ${v.hi} times. A judgment that sets how far the end-March 2026 range and the end-July floor reach.`,
    where: [["data/README.md", "Zoox anchors"], ["quals/zoox-vmt-model.qual.mjs", "CARRY, JULY_FLOOR"]]},

  // --- How completely crashes are reported -----------------------------------
  // Since 2026-11-21 a month counts only when its reports are taken as all in
  // (reporting-month-rule and its two premises, reporting-five-day and
  // reporting-earlier-months) or a company's own dated list covers it. Four
  // entries described a list's row, the one kind of row that counts a share
  // of its miles (reporting-tesla-list, reporting-tesla-list-complete,
  // reporting-thinning, reporting-range-product); they went at the
  // Dec-15-2026 release, which left no row on a list's coverage, as the first
  // two's asserts asked (git history holds their text for a list that covers
  // a row again). Until 2026-11-21 the group opened with four entries on the
  // estimated shares of NHTSA's newest month (reporting-receipt-share,
  // -receipt-top, -incident-share, -pooled), which went with the estimate.
  {id: "reporting-month-rule", group: "reporting", values: {},
    text: () => {
      const month = NHTSA_DATA_THROUGH_DATE.slice(0, 7);
      const pending = ghostVmtRows.filter(r => r.month <= month).map(r => `${helmerLabel(r.helmer)} ${fmtMonth(r.month)}`);
      return `A company's month enters this page's figures only when NHTSA's file is taken to hold all of its crash reports, or the company's own dated list of its crashes covers it. Any other month is pending: its miles and its crashes are in no count, rate or verdict, and no share of it is estimated. NHTSA's newest release holds the reports it received by ${fmtDay(NHTSA_DATA_THROUGH_DATE)}, so its newest month (${fmtMonth(month)}) is only partly reported; its file is taken as complete for every earlier month, less a company's late months (below). Pending now: ${pending.join(", ") || "none"}.`;
    },
    where: [["data/slurp.py", "month_sources, record_counted, COMPLETE_COVERAGE"], ["crashla.js", "checkGhostVmtRows, checkPendingIncidents"]]},
  {id: "reporting-five-day", group: "reporting", values: {from: "2025-12", late: ["2026-03"]},
    text: v => `A crash with a death, a hospital transport, an airbag deployment, a struck pedestrian, cyclist or motorcyclist, or a tow-away must be reported within five days of the company learning of it, and a month's five-day reports are taken to be all in NHTSA's file by the release after the month's first. Among the months from ${fmtMonth(v.from)} on whose later releases are saved, that failed only for ${v.late.map(fmtMonth).join(", ")}, whose second release was cut short; a month can so be counted short for one release, and no range carries this. The five-day metrics (${METRIC_DEFS.filter(m => m.fiveDay === true).map(m => m.cardLabel).join(", ")}) rest on it in every month, though some airbag crashes have in fact been first filed in Monthly reports (below).`,
    where: [["crashla.js", "METRIC_DEFS"], ["data/slurp.py", "REPORT_TRACK"]]},
  {id: "reporting-earlier-months", group: "reporting", values: {month: "2026-08", late: 23, of: 43},
    text: v => `A month's Monthly reports, due on the 15th of the next month, are taken to be in NHTSA's file by that same release, unless half or more of a company's Monthly reports for its latest checked month came a release late: that company's months just before the newest are then pending too (none now). Yet ${v.late} of Waymo's ${v.of} ${fmtMonth(v.month)} Monthly-track reports came a release late, so a month can be counted short for one release; no range carries this.`,
    where: [["data/slurp.py", "MONTHLY_ARRIVAL_LAG, MONTHLY_ARRIVAL_OBSERVATIONS, MONTHLY_ARRIVAL_MONTHS_EXCLUDED, check_monthly_arrivals"]]},
  {id: "reporting-sgo-exemption", group: "reporting", values: {},
    text: () => `Since June 16, 2025 NHTSA has not required a report of a minor crash in which another vehicle struck the AV (under $1,000 of damage, nobody taken to a hospital, no airbag or other trigger). The page does not add such crashes back. Per million miles, Waymo's reports of a stopped or parked AV struck by a moving vehicle with nobody injured fell from ${SGO_EXEMPT_KIND.perMillion[0]} in the twelve months before to ${SGO_EXEMPT_KIND.perMillion[1]} in ${SGO_EXEMPT_KIND.after.map(fmtMonth).join(" to ")}, and its other reports from ${SGO_EXEMPT_KIND.othersPerMillion[0]} to ${SGO_EXEMPT_KIND.othersPerMillion[1]}, so more than a third of that kind look to be missing beyond the general fall. The human benchmarks include such crashes, so the all-incident and nonstationary comparisons lean toward the AVs: had that kind fallen only as much as the others, Waymo's miles per incident of any kind would be about a quarter lower. The at-fault metrics lose less but are not immune, and nothing adds that back either: as rated since November 2026, Waymo's crashes of that kind before ${fmtMonth(SGO_EXEMPT_KIND.before)} average ${SGO_EXEMPT_KIND.faultPct}% fault and carried ${SGO_EXEMPT_KIND.massPct}% of its at-fault mass in the twelve months before the exemption, so the at-fault counts run low too, by a share that is not known and that no range carries.`,
    where: [["crashla.js", "METRIC_DEFS, SGO_EXEMPT_KIND"]]},
  {id: "reporting-unfiled", group: "reporting", values: {audit: "AQ25002", opened: "2025-08-19"},
    text: v => `Companies are taken to file every crash NHTSA requires; only when reports arrive is measured, and a crash never filed has no allowance anywhere. On ${fmtDay(v.opened)} NHTSA opened [an audit of Tesla's crash reporting](https://static.nhtsa.gov/odi/inv/2025/INOA-${v.audit}-18184.pdf), over reports filed months after their crashes, to find among other things whether any crash is still unreported.`,
    where: [["data/slurp.py", "MONTHLY_ARRIVAL_OBSERVATIONS"]]},

  // --- Which crashes count, and fault ---------------------------------------
  {id: "incidents-operator-scope", group: "incidents", values: {n: 3},
    text: v => `A crash counts when the car was in a mode whose miles are in its company's denominator: for Tesla with or without a safety monitor aboard or a remote operator, and for Waymo and Zoox only with no safety driver aboard, remote help included. ${v.n} Waymo reports' operator codes are corrected from their narratives, in one of them, whose narrative names no driver, because Waymo's own list of driverless crashes also holds it.`,
    where: [["data/slurp.py", "PUBLIC_SERVICE_OPERATOR_TYPES, EXCLUDED_OPERATOR_TYPES, OPERATOR_TYPE_OVERRIDE, SAFETY_DRIVER_EXEMPT_ENTITIES"]]},
  {id: "incidents-remote-driving", group: "incidents", values: {n: 6, remote: 3, manual: 1},
    text: v => `The ${v.n} Tesla crashes in which a remote operator, not the software, was driving count on no line. The miles such operators drive stay in Tesla's denominators, taken as negligible since remote takeovers are low-speed recoveries. Reports that mention a remote operator or carry its operator code (${v.remote}), or mention manual driving (${v.manual}), count: on review the software was driving at contact.`,
    where: [["data/slurp.py", "TELEOP_DRIVEN_REPORTS, REMOTE_LANGUAGE_ADS_DRIVEN, SAFETY_DRIVER_LANGUAGE_ADS_DRIVEN"]]},
  {id: "incidents-no-monitor-list", group: "incidents", values: {teleop: 3, additions: 14},
    text: v => `A Tesla crash counts on the Tesla (no safety monitor) line exactly when a remote operator was not driving (${v.teleop} on Tesla's list were, and count on no line) and either Tesla's own list of no-monitor crashes holds it or it is newer than that list and its narrative names no safety monitor (${v.additions} so far, each reviewed at the release that brings it until a list holds it; in a month the list covers, such a crash is pending until NHTSA's file is complete for the month). That second rule takes a narrative to name the monitor whenever one was aboard, as every in-scope Tesla narrative of 2026 that Tesla's list can check does. Reports whose narratives put a monitor aboard count only on the all-modes line.`,
    where: [["data/slurp.py", "TESLA_NO_MONITOR_REPORTS, TESLA_NO_MONITOR_ADDITIONS, TESLA_MONITOR_ABOARD_REPORTS, SAFETY_MONITOR_PATTERN, TESLA_NO_MONITOR_FROM"]]},
  {id: "incidents-other-files", group: "incidents", values: {n: 1, own: 10, from: "2025-09", to: "2026-09", cities: ["Austin", "Dallas", "Tampa"], transports: 4, airbags: 4},
    text: v => {
      const own = incidents.filter(r => r.helmer === "Tesla");
      const transports = own.filter(r => HOSPITALIZATION_SEVERITIES.has(r.severity)).length, airbags = own.filter(r => r.airbagAny).length;
      return `Only NHTSA's files for automated driving systems are counted, plus ${splur(v.n, "report")} found misfiled in its other files and the crashes on Tesla's own list that NHTSA has not yet published (below). A report in those other files with the operator type Consumer or In-Vehicle (Commercial / Test) is taken without review as a person's driving, and one of any other type is reviewed. Among the first are ${v.own} reports from Tesla's own fleet in the driver-assistance file, of crashes from ${fmtMonth(v.from)} to ${fmtMonth(v.to)} in ${v.cities.slice(0, -1).join(", ")} and ${v.cities.at(-1)} after its robotaxis had started there. Their narratives are redacted, so none can be ruled out as a robotaxi trip; ${v.transports} had a hospital transport and ${v.airbags} an airbag deployment. Counting them all would take Tesla's hospitalization+ count from ${transports} to ${transports + v.transports} and its airbag count from ${airbags} to ${airbags + v.airbags}, so leaving them out can only favor Tesla, as can leaving out an alleged fatality in Austin in July 2026 coded Consumer in the OTHER file.`;
    },
    where: [["data/slurp.py", "MISFILED_ADS_REPORTS, NON_ADS_FILE_REVIEW_TYPES, NON_ADS_FILE_EXCLUDED"]]},
  {id: "incidents-preprints", group: "incidents", values: {through: "2026-10-18", operator: "None", type: "Preprint", version: "1",
    blank: ["Incident Time (24:00)", "SV Pre-Crash Movement", "CP Pre-Crash Movement", "Were All Passengers Belted?", "Report Submission Date", "Narrative - CBI?"], published: 32},
    text: v => {
      const preprints = incidents.filter(r => r.preprint === true).length;
      return `Crashes on Tesla's own list of the no-monitor crashes it has reported (through ${fmtDay(v.through)}) that no NHTSA file holds yet count too, marked in the incident browser: ${fmtCount(preprints)} now. Each takes the list's fields as filed and leaves blank what the list does not give (${v.blank.map(c => `'${c}'`).join(", ")}); its operator type is '${v.operator}', from the list's own definition (no safety monitor in the vehicle), and its report type '${v.type}', version ${v.version}, which no count of NHTSA's arrivals reads. Each is checked and rated from the list's narrative, the list taken for what NHTSA will publish: each of the ${fmtCount(v.published)} crashes on it that NHTSA has published matches one of NHTSA's filings on every coded field and, word for word or nearly, in its narrative. NHTSA's row replaces a preprint when NHTSA publishes the report, and is rated afresh.`;
    },
    where: [["data/slurp.py", "PREPRINT_LIST, list_row, preprint_rows, PREPRINT_OPERATOR_TYPE, PREPRINT_REPORT_TYPE, PREPRINT_REPORT_VERSION, LIST_ABSENT_COLUMNS"], ["quals/preprints.qual.mjs", ""]]},
  {id: "incidents-second-cars", group: "incidents", values: {},
    text: () => {
      const second = incidents.filter(r => r.secondOf !== undefined);
      return `When one report covers two of the same company's cars, the second counts as an incident of its own and carries the crash's outcome (${second.length} such cars so far: ${Object.entries(countByHelmer(second)).map(([helmer, n]) => `${helmerLabel(helmer)} ${n}`).join(", ")}), as the human benchmarks count crashed vehicles.`;
    },
    where: [["data/slurp.py", "SECOND_INVOLVEMENTS"]]},
  {id: "incidents-latest-filing", group: "incidents", values: {},
    text: () => `A report's latest version is taken as the true one, with a few reviewed exceptions: a crash split in two, and a re-filing that replaces another report.`,
    where: [["data/slurp.py", "SPLIT_SAME_INCIDENT_REPORTS, SUPERSEDED_REPORTS"]]},
  {id: "incidents-narrative-copies", group: "incidents", values: {},
    text: () => {
      const copies = [...incidents, ...pendingIncidents].filter(r => r.narrativeOf !== undefined);
      return `A report filed with another report's narrative, word for word, is taken to describe the crash its coded fields give (time, place, crash partner, movements, speed, contact areas), and the narrative to be the other report's, whose own fields it fits (${splur(copies.length, "such report")} so far). The incident browser marks the narrative, and the fault raters rate the report on its coded fields alone, with no account of the crash, until a corrected filing arrives.`;
    },
    where: [["data/slurp.py", "NARRATIVE_COPIES"], ["data/faultrate.py", "NO_NARRATIVE"]]},
  {id: "incidents-stationary", group: "incidents", values: {},
    text: () => {
      const parking = Object.keys(ROADWAY_CLASS).filter(road => ROADWAY_CLASS[road] === "parking").map(road => `'${road}'`);
      const unknown = incidents.filter(r => r.road === "Unknown").length;
      return `An incident is stationary only when the AV's reported speed at contact is exactly 0 mph, and a missing speed counts as moving. A moving incident is on a road unless its filed road type is a parking facility (${parking.join(" or ")}), by one reviewed table of the road types; a road type filed as 'Unknown' (${splur(unknown, "incident")}) counts as a road, the reading that can only lower an AV's miles per incident. The nonstationary metrics rest on both.`;
    },
    where: [["crashla.js", "speedBinForIncident, monthSeriesData"], ["data/slurp.py", "ROADWAY_CLASS"]]},
  {id: "incidents-contact-areas", group: "incidents", values: {agree: 75},
    text: v => `NHTSA's current file is taken to publish its front and rear contact-area columns under rotated labels, which the page moves back. The run stops unless narratives agree with the moved labels in at least ${v.agree}% of tested cases, and NHTSA has not confirmed the rotation. Contact areas enter the cases the fault raters read.`,
    where: [["data/slurp.py", "CURRENT_FILE_CONTACT_LABEL, CONTACT_AREA_MIN_AGREEMENT"]]},
  {id: "incidents-severity", group: "incidents", values: {},
    text: () => {
      assert(SEVERITY_INFO["Serious"].hosp === true && SEVERITY_INFO["Minor W/ Hospitalization"].hosp === true &&
        SEVERITY_INFO["Moderate W/ Hospitalization"].hosp === true && SEVERITY_INFO["Minor"].injury === true &&
        SEVERITY_INFO["Moderate"].injury === true && SEVERITY_INFO["Minor"].hosp === undefined && SEVERITY_INFO["Moderate"].hosp === undefined,
        "the assumptions list's severity entry says 'W/ Hospitalization' and a bare 'Serious' are a hospital transport and a bare 'Minor' or 'Moderate' an injury without one; SEVERITY_INFO must say so too");
      return `Injury, hospitalization+, serious injury+ and fatality count the severity each filing alleges for anyone in the crash: 'W/ Hospitalization' and a bare 'Serious' are read as a hospital transport, and the older bare 'Minor' and 'Moderate' as none. Where a filing's severity is Unknown or its narrative flatly contradicts it, a reviewed value from the narrative replaces it. An Unknown with a stated transport becomes Minor W/ Hospitalization unless police said how bad the injury was (below). A hospital transport the narrative states counts whatever its cause (in one crash the other driver, in a medical emergency, was taken away by ambulance), as the human benchmark counts anyone transported.`;
    },
    where: [["crashla.js", "SEVERITY_INFO"], ["data/slurp.py", "SEVERITY_OVERRIDE"]]},
  // Since 2026-12-25: until then the entry above told the Tempe crash as the
  // one severity from outside NHTSA's data, an exception to the page's own
  // rule. The rule here and the crash that rests on it in the entry after.
  {id: "incidents-police-severity", group: "incidents", values: {searched: 17, others: 22, hurt: 12},
    text: v => {
      const settled = [...incidents, ...pendingIncidents].filter(r => r.policeSeverity === true && r.secondOf === undefined).length;
      return `Where a filing gives the severity as Unknown and its narrative says that someone was taken to a hospital, or away by ambulance, but not how badly they were hurt, what police said about the crash decides. That holds for every company, and for police words passed on by the press or by the company itself. Police words never replace a severity a filing gives. A company's own crash list does not count as police: in Waymo's, 'not serious' can also mean 'not known' (below). If police call an injury serious, severe, critical or life-threatening, the crash is stored as Serious W/ Hospitalization. If nothing found settles it ('non-life-threatening' does not), it stays Minor W/ Hospitalization, which is the page's guess and not a finding. ${v.searched} reports are of this kind, and each was looked up with two web searches unless the first one settled it. Police words settled ${settled}: a Waymo crash in Tempe (below), and a Zoox crash in Las Vegas in September 2026, [a minor injury](https://www.fox5vegas.com/2026/09/25/police-respond-crash-involving-zoox-vehicle-near-las-vegas-strip/), as the page would have guessed. News reaches some crashes and not others. Police words can only confirm the guess or raise it, and a serious injury the news missed counts as minor, which favors the AVs. The incident browser marks the crashes that police settled, not the ${v.searched - settled} left at the guess. The other ${v.others} reports filed Unknown, ${v.hurt} of them with an injury alleged, state no such transport and were not looked up.`;
    },
    where: [["data/slurp.py", "POLICE_SEVERITY, POLICE_SILENT"]]},
  // Waymo's multiple without the crash is worked out from the default window's
  // own estimate, on the same miles with its cars taken off the count.
  {id: "incidents-police-tempe", group: "incidents", values: {},
    text: () => {
      const months = fullMonthSeries.months, human = METRIC_BY_KEY.seriousInjury.humanMPI.HumansAV;
      const est = windowSummaryRows(sliceSeries(fullMonthSeries, months.indexOf(DEFAULT_START_MONTH), months.length - 1))
        .find(row => row.helmer === "Waymo").mpiEstimates.seriousInjury;
      const cars = incidents.filter(r => r.helmer === "Waymo" && r.policeSeverity === true && SERIOUS_INJURY_SEVERITIES.has(r.severity) &&
        monthKeyFromIncidentLabel(r.date) >= DEFAULT_START_MONTH).length;
      const without = multiplierInterval(estimateMpiWindow(est.k - cars, est.fracs, est.vmtMin, est.vmtBest, est.vmtMax), human);
      return `One crash counts as serious on the word of police alone (above). In Tempe in January 2026 a car ran a red light, hit a second car and was deflected into two stopped Waymos. Waymo's filing gives the severity as Unknown. [FOX 10](https://www.fox10phoenix.com/news/2-waymos-involved-multi-vehicle-collision-tempe-suspected-dui-driver-arrested-police), citing Tempe police, said the second car's driver was 'hospitalized with life-threatening injuries'. [Waymo's release notes](https://storage.googleapis.com/waymo-uploads/files/documents/safety/safety-impact-data/Waymo_Safety_Impact_Data_Hub_Release_Notes_20261216.pdf) describe a 'General Offense Report', which is a police document but not the police crash report, that calls a driver's injuries life-threatening. [ABC15](https://www.abc15.com/news/region-southeast-valley/tempe/multi-vehicle-crash-involving-waymo-cars-shuts-down-baseline-road-in-tempe), also citing Tempe police, said the three people taken to a hospital were 'in stable condition'. Waymo does not count the crash as serious while no police crash report is available, and gives its rate with the crash as well as without. The page counts it for both Waymos. Without this crash Waymo's serious injury+ multiple since ${fmtMonth(DEFAULT_START_MONTH)} would be ${fmtRatio(without.median)}x (95% interval ${fmtRatio(without.lo)}x to ${fmtRatio(without.hi)}x), not ${fmtRatio(multiplierInterval(est, human).median)}x. The page has stored it as serious since September 2026; the rule above dates from December, when these reports were known. A severity in a new filing, or the police crash report, would replace what police said.`;
    },
    where: [["data/slurp.py", "POLICE_SEVERITY"], ["crashla.js", "multiplierInterval"]]},
  {id: "incidents-airbag", group: "incidents", values: {through: "2026-09", differ: 9, shows: 7, pctLo: 4, pctHi: 7},
    text: v => `An airbag deployment in any vehicle in the crash counts, and a deployment the filing leaves unknown counts as none. A few deployments that a narrative states and the filing's fields do not are added. NHTSA's field and the report's own narrative are the sources for every company, so Waymo's own published crash list is not used. Through ${fmtMonth(v.through)} it differs from the page on ${v.differ} reports: ${v.shows} have a deployment there that neither the filing nor its narrative mentions, and in the other ${v.differ - v.shows} Waymo's car was parked or untouched, which that list leaves out (below). Using it would lower Waymo's miles per airbag crash by ${v.pctLo}% to ${v.pctHi}%.`,
    where: [["data/slurp.py", "AIRBAG_OVERRIDE"]]},
  {id: "incidents-fatal-fraction", group: "incidents", values: {narrative: 6, outside: 7},
    text: v => `Each fatal crash counts as 1 divided by the number of vehicles involved, whoever was at fault, and the model treats that fraction as a count of incidents. The number of vehicles is the one the report's own narrative gives, a floor where the narrative says 'at least': for Waymo's fatal crash of January 2025 in San Francisco the narrative gives ${v.narrative} vehicles and outside reports (firefighters, by local news) ${v.outside}, so it counts as 1/${v.narrative} of a death where 1/${v.outside} may be right. No count is taken from outside NHTSA's data: outside reporting reaches some crashes and companies more than others, and a count used only where it exists could bias the comparison. A severity from police (above) has the same weakness, but there NHTSA's record gives nothing and the page would have to guess; here it gives a number, if sometimes only a floor.`,
    where: [["crashla.js", "monthSeriesData, FRACTIONAL_DEATH_NOTE"], ["data/slurp.py", "VEHICLES_INVOLVED"]]},
  {id: "incidents-passengers", group: "incidents", values: {},
    text: () => `Tesla's safety monitor is not a passenger in the passenger table, and is somebody aboard in the estimates of a multiple if human cars were empty as often (below). A Tesla narrative silent on who was aboard counts as unknown.`,
    where: [["data/slurp.py", "PASSENGER_OVERRIDE"], ["crashla.js", "PAX_PRESENT, monitorAboard"]]},
  {id: "fault-criterion", group: "incidents", values: {},
    text: () => `An incident's fault value is the chance that an expert human driver in the AV's place would have avoided the crash, not legal fault, judged from the company's own report in steps of ${1 / FAULT_GRID}: a stopped AV hit with no time or room to react is 0, and an easy-to-see stationary object driven into is 1. The at-fault metrics rest on it.`,
    where: [["data/fault-criterion.md", ""], ["crashla.js", "FAULT_GRID"]]},
  {id: "fault-raters", group: "incidents", values: {raters: 3, model: "claude-opus-5-5", effort: "medium"},
    text: v => `Each value is the median of ${v.raters} independent ratings by ${v.model} at ${v.effort} effort, each rater given one report, with the company's name masked, and the rating criterion above (data/fault-criterion.md) as its instructions, and nothing else. A narrative's other words can still give the company away ('safety monitor' in some of Tesla's). Nobody adjusts a value afterward, and the raters' spread is in no range or 95% CI.`,
    where: [["data/faultrate.py", "MODEL, EFFORT, RATERS, MASK_NAME"]]},

  // --- The statistical model ------------------------------------------------
  {id: "model-constant-rate", group: "model", values: {},
    text: () => `Within the selected window each line's incidents of a metric are a Poisson count at one constant rate per mile, pooling every month, city and software version in it (the MPI-over-time chart fits each month alone). A rate that changed is averaged by mileage, and no 95% CI widens for it.`,
    where: [["crashla.js", "estimateMpiWindow"]]},
  {id: "model-prior", group: "model", values: {},
    text: () => {
      const a = mixtureComponents(0, null)[0].a, tail = (1 - CI_MASS_DEFAULT_PCT / 100) / 2;
      const times = p => 1 / gammaquant(a, 1, p);
      return `The rate's prior is the Jeffreys prior, so with no incidents the ${CI_MASS_DEFAULT_PCT}% CI runs from ${times(1 - tail).toPrecision(3)} to ${fmtWhole(times(tail))} times the miles, and the printed figure, the median, is ${times(0.5).toFixed(2)} times, before the range of the miles themselves widens the one and shifts the other a little. With few incidents the prior decides much of the result, and no other prior is shown.`;
    },
    where: [["crashla.js", "mixtureComponents"]]},
  {id: "model-miles-prior", group: "model", values: {},
    text: () => `Every miles range is read as a 95% range with its central value the most likely, and the 5% of the weight outside it is split between the sides by their widths, so even an edge that is a hard floor is crossed with some weight. The incident count is taken to say nothing about the miles.`,
    where: [["crashla.js", "splitPriorSigmas"]]},
  {id: "model-window-range", group: "model", values: {},
    text: () => `A window's miles range is the overlap of its months' ranges added up and the difference of the month-end ranges at its two ends (the larger of their lows and the smaller of their highs, which may come from different ones), read as a 95% range. Adding the months' edges treats every month's error as running the same way, and the month-end ranges on the charts add up the same way.`,
    where: [["crashla.js", "windowVmtBand"]]},
  {id: "model-fault-mixture", group: "model", values: {},
    text: () => `Each incident's fault value is used as an independent probability that the AV was at fault, so the at-fault count's spread comes only from those values. An error shared by the ratings is not carried, except in the fault-flip table, which moves every value toward 1 by one shared fraction.`,
    where: [["crashla.js", "poissonBinomialWeights, faultFlipMultiplier"]]},
  {id: "model-benchmark-readings", group: "model", values: {},
    text: () => `A human benchmark range is read three ways. In the sensitivity table it is hard limits ('robustly safer' needs the AV's whole 95% CI above the range's top); in the cards' multipliers and the distribution chart it is a 95% range drawn independently of the line, its geometric middle the likeliest value (for at-fault no source gives a middle, so that one is judgment); and in the MPI-over-time chart's fan it is one flat band at every level. So a card can color a multiplier green where the table calls the comparison ambiguous.`,
    where: [["crashla.js", "helmerHumanStress, multiplierInterval"]]},
  {id: "model-dispersion", group: "model", values: {},
    text: () => `The Poisson dispersion table calls fewer than ${DISPERSION_LIMITS.minIncidents} incidents too few to tell, and gives a line with fewer than three months in the window no verdict. Otherwise it reads Pearson's chi-squared statistic against its distribution with one degree of freedom fewer than the line's months: overdispersed when a statistic that large has a chance under ${100 * DISPERSION_LIMITS.alpha}% if the incidents are Poisson, underdispersed when one that small does, and consistent with Poisson otherwise; an overdispersed line is called mildly so while its index, the statistic over its degrees of freedom, is under ${DISPERSION_LIMITS.mild}. Those limits are judgment and feed no other figure. The test takes each month's miles as exact, so an error in how a line's miles are split among its months also reads as dispersion.`,
    where: [["crashla.js", "DISPERSION_LIMITS, dispersionVerdict"]]},

  // --- Human benchmarks -----------------------------------------------------
  {id: "humans-all-incidents", group: "humans", values: {adjusted: 9.67, police: 4.68, withLots: 5.13},
    text: v => {
      const h = METRIC_BY_KEY.all.humanMPI;
      return `Humans (AV cities) all incidents runs from ${fmtFigure(h.HumansAV.lo)} to ${fmtFigure(h.HumansAV.hi)} miles per crashed vehicle, by Kusano et al. 2024's rates for passenger cars on surface streets in the counties of Phoenix, San Francisco and Los Angeles in 2022, weighted by where Waymo had driven (three quarters Phoenix). The low edge is their rate raised for crashes without a police report (${v.adjusted} crashed vehicles per million miles). The high edge is their police-reported rate (${v.police}) with crashes in parking lots added (${v.withLots}; the entry on parking lots, below, says how). Both are taken to stand for every line's cities in 2025 and 2026. Humans (US average) runs the same way, from CRSS 2024's police-reported national rate roughly doubled for crashes without a police report by Blincoe et al.'s shares (${fmtFigure(h.HumansUS.lo)}) to that rate with crashes in parking lots added (${fmtFigure(h.HumansUS.hi)}).`;
    },
    bands: [["all", "HumansAV"], ["all", "HumansUS"]],
    where: [["crashla.js", "METRIC_DEFS"], ["quals/human-benchmark-provenance.qual.mjs", "ROAD_CRASHES, KUSANO_ADJUSTED, UNREPORTED, LOT_SURVEY"]]},
  {id: "humans-stopped", group: "humans", values: {av: 14.6, us: 12.9},
    text: v => `The nonstationary bands are the all-incidents ones without the vehicles stopped in the roadway at impact, to match the AV side's dropping of its 0 mph incidents. The shares are national ones (CRSS 2024): ${v.av}% of urban passenger vehicles off the interstates for AV cities, ${v.us}% of all vehicles for the US average. Vehicles coded as slowing or starting before the crash, some of them at 0 mph at impact, stay in, so the share is a floor, which favors the AVs. CRSS covers roads only, and the same share is taken for crashes in parking lots.`,
    bands: [["nonstationary", "HumansAV"], ["nonstationary", "HumansUS"]],
    where: [["crashla.js", "METRIC_DEFS"], ["quals/human-benchmark-provenance.qual.mjs", "CRSS2024"]]},
  {id: "humans-parking-lots", group: "humans", values: {damage: 17.6, damageCi: [15.1, 20.1], injury: 3.8, injuryCi: [1.7, 6], addDamage: 14, addInjury: 3},
    text: v => {
      const inLot = r => ROADWAY_CLASS[r.road] === "parking";
      const mass = rows => rows.reduce((s, r) => s + r.fault.faultfrac, 0);
      const shares = ADS_HELMERS.map(helmer => {
        const own = incidents.filter(r => r.helmer === helmer), lot = own.filter(inLot);
        return `${fmtWhole(lot.length)} of ${helmer}'s ${fmtWhole(own.length)} incidents and ${Math.round(100 * mass(lot) / mass(own))}% of its at-fault count`;
      });
      const hurt = incidents.filter(r => INJURY_SEVERITIES.has(r.severity));
      return `The AV counts keep crashes in parking lots, and so do the human all-incidents, nonstationary and at-fault ranges. How often people crash there comes from NHTSA's [telephone survey](https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812183) of crashes from December 2008 to May 2010, reported to police or not: ${v.damage}% of damage-only crashes (95% range ${v.damageCi[0]}% to ${v.damageCi[1]}%) and ${v.injury}% of crashes that hurt a driver or passenger (${v.injuryCi[0]}% to ${v.injuryCi[1]}%). The all-incidents and nonstationary high edges come from police data on roads, so they add crashes in parking lots, at the survey's ratio to road crashes among those police were told of (${v.addDamage}% for damage-only crashes, ${v.addInjury}% for injury crashes). The low edges held them already: their share of crashes without a police report rests on insurance claims and on this survey, which take in a crash anywhere ([Blincoe et al. 2015](https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812013); the 2023 edition, which took over those shares and raised the injury one, says its crashes leave parking lots out but describes no step that removes them). Nonstationary non-parking-lot has them taken out of its low edge; its high edge never had any. On the AV side, ${shares.slice(0, -1).join("; ")}; and ${shares.at(-1)} were in a parking lot or garage. Two leans are in no range. The companies must report any contact that does damage (but for minor crashes in which another vehicle hits the AV, exempt since June 2025, above), where people may not think to tell a survey or an insurer about a scraped curb, which would lean against the AVs. And the police-based human rates are over miles on public roads, where the AVs' miles include those inside parking lots, for which no figure was found, which leans toward them. Nor does a range carry the survey's age or sampling error. The injury ranges add nothing for parking lots: ${fmtWhole(hurt.filter(inLot).length)} of the companies' ${fmtWhole(hurt.length)} injury crashes were there.`;
    },
    bands: [["roadwayNonstationary", "HumansAV"], ["roadwayNonstationary", "HumansUS"]],
    where: [["data/slurp.py", "ROADWAY_CLASS"], ["crashla.js", "METRIC_DEFS, monthSeriesData"], ["quals/human-benchmark-provenance.qual.mjs", "LOT_SURVEY"]]},
  // Added 2026-12-24 with the entry above: what the human rates leave out
  // and the AV counts keep.
  {id: "humans-in-transport", group: "humans", values: {through: "2026-09", shared: 2262, out: 119, otherLo: 1, otherHi: 3},
    text: v => `The police-reported human crash rates count a vehicle only while it is 'traveling (moving or stopped) in the roadway' (in the parking-lot crashes added to them, only with someone inside it), so not while it stands parked and empty, and only if it struck something or was struck. The low edges are looser: they are raised by insurance claims, which a parked car that is hit brings too. The AV counts also keep crashes in which the AV was parked or untouched, which NHTSA's data does not clearly mark. [Kusano et al., 2024](https://arxiv.org/abs/2312.12675), the study behind the all-incidents rates, left them out of its own AV counts, since they 'would inflate the ADS crash count relative to the benchmark'. Waymo's own crash list marks them: ${fmtWhole(v.out)} of the ${fmtWhole(v.shared)} Waymo reports it shares with the page through ${fmtMonth(v.through)}, which hold ${v.otherLo}% to ${v.otherHi}% of Waymo's injury, hospitalization+, airbag and at-fault counts. So the comparisons other than fatality lean a little against the AVs: all incidents by up to about ${Math.round(100 * v.out / v.shared)}%, and the nonstationary ones, which drop every AV standing still, hardly at all.`,
    where: [["crashla.js", "METRIC_DEFS, monthSeriesData"]]},
  {id: "humans-at-fault", group: "humans", values: {claims: 2.955, below: 93.1, waymoClaims: 0.204, usClaims: 2.318, per100: 2.5, milesPerCar: 10787, withDoors: 0.426},
    text: v => {
      const h = METRIC_BY_KEY.atfault.humanMPI;
      const waymo = incidents.filter(r => r.helmer === "Waymo").reduce((s, r) => s + r.fault.faultfrac, 0) / vmtRows.filter(r => r.helmer === "Waymo").reduce((s, r) => s + r.vmtBest / 1e6, 0);
      return `The human at-fault bands' low edge takes every crash at the any-damage level to be the driver's fault (a share of 1, judgment, the edge kindest to the AVs). Their high edge is how often insurers paid, or set money aside, for damage a driver did to other people's property in a crash in 2024, parking lots included: ${v.claims} claims per million miles for cars garaged in five of Waymo's metros, worked out from [Swiss Re's study](https://www.swissre.com/dam/jcr:4383f392-74c4-4aea-930e-2b452fb5ccfd/Waymo%20Driver_Brochure.pdf), which puts Waymo's rate, ${v.waymoClaims}, ${v.below}% below it; and ${v.usClaims} nationally ([${v.per100.toFixed(2)} paid claims per 100 insured cars](https://www.iii.org/table-chart/private-passenger-auto-insurance-losses-2015-2024-1), without Massachusetts, Michigan and New Jersey, at the [${fmtWhole(v.milesPerCar)} miles an average light vehicle drove](https://www.fhwa.dot.gov/policyinformation/statistics/2024/vm1.cfm)). That gives Humans (AV cities) ${fmtFigure(h.HumansAV.lo)} to ${fmtFigure(h.HumansAV.hi)} and Humans (US average) ${fmtFigure(h.HumansUS.lo)} to ${fmtFigure(h.HumansUS.hi)}. Read the claims rate as a minimum for how often people are at fault: it misses the crashes nobody claimed for and those that damaged only the driver's own car, though an insurer now and then pays where its driver was not at fault. Swiss Re has worked with Waymo on this research for five years. The page's fault values count far more of Waymo's crashes than insurers do, ${waymo.toFixed(2)} per million miles against those ${v.waymoClaims} (${v.withDoors} with the claims from riders opening doors, which the study sets apart for Waymo and could not for people), so at that edge the comparison leans against the AVs.`;
    },
    bands: [["atfault", "HumansAV"], ["atfault", "HumansUS"]],
    where: [["crashla.js", "METRIC_DEFS"], ["quals/human-benchmark-provenance.qual.mjs", "SWISS_RE, US_CLAIMS"]]},
  {id: "humans-at-fault-injury", group: "humans", values: {p: 94, half: 50},
    text: v => {
      const h = METRIC_BY_KEY.atfaultInjury.humanMPI;
      return `The at-fault injury bands divide the injury bands by ${v.p}% at one edge (NHTSA's share of crashes whose critical reason was the driver, taken as the most an expert could avoid, though NHTSA says it is neither cause nor fault) and by ${v.half}% at the other: Humans (AV cities) ${fmtFigure(h.HumansAV.lo)} to ${fmtFigure(h.HumansAV.hi)}, Humans (US average) ${fmtFigure(h.HumansUS.lo)} to ${fmtFigure(h.HumansUS.hi)}.`;
    },
    bands: [["atfaultInjury", "HumansAV"], ["atfaultInjury", "HumansUS"]],
    where: [["crashla.js", "METRIC_DEFS"]]},
  {id: "humans-hub-areas", group: "humans", values: {through: "2026-09", police: 4, open: 8},
    text: v => {
      const band = key => METRIC_BY_KEY[key].humanMPI.HumansAV;
      const serious = incidents.filter(r => r.helmer === "Waymo" && SERIOUS_INJURY_SEVERITIES.has(r.severity) && monthKeyFromIncidentLabel(r.date) <= v.through).length;
      return `Humans (AV cities) injury (${fmtFigure(band("injury").lo)} to ${fmtFigure(band("injury").hi)}), airbag (${fmtFigure(band("airbag").lo)} to ${fmtFigure(band("airbag").hi)}) and serious injury+ (${fmtFigure(band("seriousInjury").lo)} to ${fmtFigure(band("seriousInjury").hi)}) span the highest and lowest human rates Waymo's Safety Impact hub gives for its eleven areas, from 2022 crashes weighted to where Waymo drove through September 2026. The injury band carries the hub's correction for injury crashes never reported to police (after Blincoe et al. 2023), the airbag band none. The serious injury+ range counts injuries that police coded as serious, where the AV side counts what the companies' filings allege or, where a filing leaves it unknown, what police said (above). Through ${fmtMonth(v.through)} the page counts ${serious} for Waymo (a crash that hit two Waymos counts twice), and Waymo's own list, coded from police reports, has ${v.police}, or ${v.open} with the crashes still waiting for one. So that comparison leans against the AVs. The ranges are taken to stand for Tesla's and Zoox's cities too.`;
    },
    bands: [["injury", "HumansAV"], ["airbag", "HumansAV"], ["seriousInjury", "HumansAV"]],
    where: [["crashla.js", "METRIC_DEFS"], ["quals/human-benchmark-provenance.qual.mjs", "SRC"]]},
  {id: "humans-hospitalization", group: "humans", values: {rInj: 0.543, rAb: 0.657, usHosp: 31.9, unknown: 3.5},
    text: v => {
      const h = METRIC_BY_KEY.hospitalization.humanMPI.HumansAV;
      return `Humans (AV cities) hospitalization+ (${fmtFigure(h.lo)} to ${fmtFigure(h.hi)}) applies CRSS 2024's ratios, for urban non-interstate passenger vehicles nationally, of hospital-transport crashes to injury crashes (${v.rInj}) and to airbag crashes (${v.rAb}) to the hub's eleven areas. That assumes the national ratios hold in each area, and that an SGO 'W/ Hospitalization' matches a CRSS transport. The ratios are applied to the hub's observed, police-reported rates with no allowance for crashes never reported to police (the US band adds the ${v.usHosp}% of injury-crash vehicles that go unreported), and CRSS's unknown transport codes count as none (about ${v.unknown}% more if imputed): both make humans look safer.`;
    },
    bands: [["hospitalization", "HumansAV"]],
    where: [["crashla.js", "METRIC_DEFS"], ["quals/human-benchmark-provenance.qual.mjs", "CRSS2024"]]},
  {id: "humans-us-severe", group: "humans", values: {inj: 28, hosp: 31.9},
    text: v => {
      const band = key => METRIC_BY_KEY[key].humanMPI.HumansUS;
      return `Humans (US average) injury (${fmtFigure(band("injury").lo)} to ${fmtFigure(band("injury").hi)}) and hospitalization+ (${fmtFigure(band("hospitalization").lo)} to ${fmtFigure(band("hospitalization").hi)}) raise CRSS's police-reported national rates by Blincoe et al.'s shares of unreported crashes (${v.inj}%, the middle of their 24% and 32%, and ${v.hosp}%, an upper bound for crashes that severe). Its airbag (${fmtFigure(band("airbag").lo)} to ${fmtFigure(band("airbag").hi)}) and serious injury+ (${fmtFigure(band("seriousInjury").lo)} to ${fmtFigure(band("seriousInjury").hi)}) bands sit between the national injury and fatality rates where those metrics sit between them in AV cities, a model with no data behind it; CRSS's direct national rates fall inside both.`;
    },
    bands: [["injury", "HumansUS"], ["hospitalization", "HumansUS"], ["airbag", "HumansUS"], ["seriousInjury", "HumansUS"]],
    where: [["crashla.js", "METRIC_DEFS"], ["quals/human-benchmark-provenance.qual.mjs", "BLINCOE2023_INJURY_UNREPORTED"]]},
  {id: "humans-fatality", group: "humans", values: {peak: 1.2, floor: 0.95, r24: 1.01, pct: 8},
    text: v => {
      const h = METRIC_BY_KEY.fatality.humanMPI.HumansAV;
      return `Humans (AV cities) fatality, ${fmtFigure(h.lo)} to ${fmtFigure(h.hi)} miles per death, is IIHS's urban rate, banded from 2021's ${v.peak.toFixed(2)} deaths per 100 million miles to a judged ${v.floor.toFixed(2)}, below 2024's ${v.r24.toFixed(2)}. It counts deaths where the AV side's fractional count sums to fatal crashes, about ${v.pct}% fewer, so the comparison leans that much toward the AVs.`;
    },
    bands: [["fatality", "HumansAV"]],
    where: [["crashla.js", "METRIC_DEFS"]]},
  {id: "humans-fatality-other", group: "humans", values: {},
    text: () => {
      const h = METRIC_BY_KEY.fatality.humanMPI;
      return `Humans (US average) fatality spans FARS 2024's deaths and fatal crashes per mile (${fmtFigure(h.HumansUS.lo)} to ${fmtFigure(h.HumansUS.hi)}).`;
    },
    bands: [["fatality", "HumansUS"]],
    where: [["crashla.js", "METRIC_DEFS"]]},
  {id: "humans-rideshare-fatal-basis", group: "humans", values: {uberLater: 0.87},
    text: v => {
      const h = METRIC_BY_KEY.fatality.humanMPI.HumansRideshare, rates = RIDESHARE_FATALITY_RATES, fars = FARS_2024_FATAL_CRASHES;
      return `Humans (Uber/Lyft) fatality (${fmtFigure(h.lo)} to ${fmtFigure(h.hi)}) starts from Uber's and Lyft's own reported death rates per 100 million miles: Uber's ${rates.uber.toFixed(2)} for 2019 and 2020, and ${rates.lyft.toFixed(2)}, Lyft's for 2021 and 2022 averaged by miles. Uber's for those two years, ${v.uberLater}, lies between them; on those years alone the band would run from ${fmtFigure(h.lo)} to ${fmtFigure(rideshareFatalMpi(v.uberLater))}. Those rates charge every death in a crash that involved a platform car to the platform in full, where the AV side splits each fatal crash among the vehicles in it, so the band divides them by ${(fars.vehicles / fars.crashes).toFixed(2)}, the national number of vehicles per fatal crash (FARS 2024: ${fmtWhole(fars.vehicles)} vehicles in ${fmtWhole(fars.crashes)} fatal crashes). Uber and Lyft publish no such figure for their own fatal crashes; city driving has more single-vehicle crashes that kill a pedestrian, which would make the true factor smaller, so the band may sit too far toward safe. Like the AV-cities band, it counts deaths where the AV side's count sums to fatal crashes, the same small lean toward the AVs.`;
    },
    bands: [["fatality", "HumansRideshare"]],
    where: [["crashla.js", "RIDESHARE_FATALITY_RATES, FARS_2024_FATAL_CRASHES, rideshareFatalMpi"], ["quals/human-benchmark-provenance.qual.mjs", "RIDESHARE_REPORTS, FARS2024_FATAL"]]},
  {id: "humans-rideshare-lean", group: "humans", values: {},
    text: () => `Every other Humans (Uber/Lyft) band is the AV-cities band leaned from ${RIDESHARE_WORST} times worse to ${RIDESHARE_BEST} times safer (sober professional drivers against heavy urban driving and app distraction). That is a judgment: the rideshare crash rates the linked papers cite are all less safe than these bands' least safe edges. These bands are drawn dashed.`,
    bands: METRIC_DEFS.filter(m => m.humanMPI.HumansRideshare.derived === true).map(m => [m.key, "HumansRideshare"]),
    where: [["crashla.js", "RIDESHARE_WORST, RIDESHARE_BEST"]]},
  {id: "humans-constant", group: "humans", values: {fall: 16},
    text: v => `Human rates are held constant over every month, though the crash data behind them span 2005 to 2024 (NHTSA's critical-reason share, from 2005 to 2007 crashes; its telephone survey's parking-lot shares, from 2008 to 2010; Blincoe et al.'s 24%, from 2010; Kusano et al.'s and the hub's rates, from 2022; CRSS, FARS, IIHS and the insurance claims through 2024), and IIHS's urban death rate alone fell ${v.fall}% from 2021 to 2024.`,
    where: [["crashla.js", "METRIC_DEFS"]]},
  {id: "humans-comparator", group: "humans", values: {austinSep: 72.5},
    text: v => `Cards and the sensitivity table compare every line with Humans (AV cities) only. For injury, at-fault injury, hospitalization+, airbag and serious injury+ that range spans the eleven areas Waymo's hub benchmarks, which hold Tesla's Austin, Dallas, Houston, San Antonio, Miami and Orlando but not Fort Worth or Tampa; for all incidents and nonstationary it comes from Kusano et al. 2024's rates for Phoenix, San Francisco and Los Angeles, none of them in Tesla's miles here; for at-fault from those and from insurance claims on cars garaged there and in Austin and Atlanta; and for fatality from IIHS's urban rate for the whole US. Zoox drives mostly in Las Vegas, which is none of those areas; most of Tesla's miles are Austin's (every Tesla mile through March 2026, and ${v.austinSep}% of September 2026's no-monitor miles). What match there is is by area, and for the hub's rates by where in each area Waymo drives; nothing matches the hours, weather or speeds the AVs drive in, and robotaxis pause in some of the worst weather, which favors them.`,
    where: [["crashla.js", "helmerHumanStress, multiplierInterval"]]},
  // Added 2026-12-24, from checking the page against Philip Koopman's essay
  // (README.md's task): of the limits he lists, the two the list lacked. Since
  // 2026-12-25 it describes the estimate under the cards' multiples; until then
  // it gave Koopman's "up to a factor of 3", a bound for people inside the car
  // alone. The figures cover every counted Waymo crash but where the text gives
  // months.
  {id: "humans-occupancy", group: "humans", values: {from: "2025-06", to: "2026-09", emptyMiles: 44.6, overAll: 20.8, overNewer: 18.4},
    text: v => {
      const waymo = incidents.filter(r => r.helmer === "Waymo").map(r => ({...r, month: monthKeyFromIncidentLabel(r.date)}));
      const split = crashes => [somebodyAboard, nobodyAboard].map(is => crashes.filter(is));
      const hurt = crashes => crashes.filter(r => INJURY_SEVERITIES.has(r.severity)).length;
      const emptyOf = ([aboard, empty]) => empty.length / (aboard.length + empty.length);
      const [aboard, empty] = split(waymo), alleged = crashes => fmtPct1(hurt(crashes) / crashes.length);
      const filed = split(waymo.filter(r => r.state === "CA" && r.month >= v.from && r.month <= v.to));
      const spared = Object.values(INSIDE_ONLY).filter(s => s.hi > 0), pct = x => `${Math.round(100 * x)}%`;
      // The injury multiple over the miles and crashes with a passenger aboard
      // alone: miles per such crash over the human range's geometric middle.
      const recent = split(waymo.filter(r => r.month >= DEFAULT_START_MONTH)), human = METRIC_BY_KEY.injury.humanMPI.HumansAV;
      const miles = vmtRows.filter(r => r.helmer === "Waymo" && r.month >= DEFAULT_START_MONTH).reduce((sum, r) => sum + r.vmtBest, 0);
      const occupied = miles * (1 - emptyOf(recent)) / hurt(recent[0]) / Math.sqrt(human.lo * human.hi);
      return `The injury, at-fault injury, hospitalization+, serious injury+ and fatality comparisons make no allowance for who is in the car. A robotaxi has no driver to hurt and drives many of its miles empty, so at the same crash rate it hurts fewer people than a car with a driver: a gain whatever its cause, but no sign of better driving. Under each of those multiples the cards estimate what it would be if human cars were empty as often, and the sensitivity table marks a verdict that would change. The share of a robotaxi's miles with nobody aboard is taken from its own crashes in the window, with that share's 95% interval (Tesla's safety monitor counts as somebody). Where both are known they agree: ${v.emptyMiles}% of the California miles Waymo filed for ${fmtMonth(v.from)} to ${fmtMonth(v.to)} had no rider, and ${fmtPct1(emptyOf(filed))} of its crash reports there. An empty human car is taken to crash as often, and to be spared only the crashes in which everyone harmed was in it: ${pct(Math.min(...spared.map(s => s.lo)))} to ${pct(Math.max(...spared.map(s => s.hi)))} of them, by metric and area, from CRSS 2024 and, for deaths, FARS 2024. The estimate may not take out the whole effect. Someone alleged an injury in ${alleged(aboard)} of Waymo's ${fmtWhole(aboard.length)} crashes with a passenger aboard and in ${alleged(empty)} of its ${fmtWhole(empty.length)} with none, a wider gap than those shares give, perhaps because a company hears of its own riders' minor injuries and not of everyone else's. Over only the miles and crashes with a passenger aboard, Waymo's injury multiple since ${fmtMonth(DEFAULT_START_MONTH)} would be about ${occupied.toFixed(1)}x. For serious injury+ a larger lean runs the other way (above). Philip Koopman [describes the effect](https://avsafety.substack.com/p/a-guide-to-the-limitations-of-robotaxi) and notes that an empty car may also deploy fewer airbags in the same crash; the airbag comparison gets no estimate. Nor is there an allowance for robotaxis being newer than the average car, with newer crash protection and automatic braking: in [Swiss Re's study of liability claims](https://waymo.com/blog/2026/12/swissre220milestudy/), Waymo's lead in bodily-injury claims is ${v.overAll} times over all insured cars and ${v.overNewer} times over those of model year 2020 or later. Both favor the AVs, and no human range carries either.`;
    },
    where: [["crashla.js", "bandIfEmpty, INSIDE_ONLY, somebodyAboard, nobodyAboard"], ["quals/human-benchmark-provenance.qual.mjs", "OWN_PEOPLE_ONLY, CRASH_MIX, OWN_DEAD_ONLY"]]},
  {id: "humans-surface-streets", group: "humans", values: {},
    text: () => `Most AV-cities bands are surface-street rates while the AV counts include some freeway driving (Waymo's from late 2025, Tesla's highway rides from September 2025); the difference, which favors the AVs since freeways have fewer crashes a mile, is taken as immaterial.`,
    where: [["crashla.js", "METRIC_DEFS"]]},

  // --- Growth and forecasts -------------------------------------------------
  {id: "growth-date", group: "growth", values: {},
    text: () => `Every forecast is for ${fmtDay(GROWTH_FORECAST_DATE)}: the fleet on that day, and rides and miles through the day before. Each band was authored by judgment for that one horizon, so its width does not grow with the time ahead.`,
    where: [["crashla.js", "GROWTH_FORECAST_DATE"]]},
  {id: "growth-band-reading", group: "growth", values: {},
    text: () => `A forecast band's central value is its most likely value, and its edges hold 90% between them, the 10% outside split between the sides by their widths.`,
    where: [["crashla.js", "splitLogNormalSigmas"]]},
  {id: "growth-tesla-scenarios", group: "growth", values: {},
    text: () => {
      const [a, b] = TESLA_ROBOTAXI_SCENARIOS;
      return `Tesla's future is three scenarios: A, a slow robotaxi ramp to ${fmtWhole(a.best)} miles a day on ${fmtDay(GROWTH_FORECAST_DATE)} (${fmtWhole(a.lo)} to ${fmtWhole(a.hi)}); B, an aggressive Cybercab scale-up to ${fmtWhole(b.best)} (${fmtWhole(b.lo)} to ${fmtWhole(b.hi)}); and C, eyes-off driving on customers' cars added to A or B. Each band is judgment.`;
    },
    forecasts: [["FLEET_FORECAST", "Tesla"], ["MILES_FORECAST", "Tesla"], ["RIDES_FORECAST", "Tesla"]],
    where: [["crashla.js", "TESLA_ROBOTAXI_SCENARIOS"]]},
  // Until 2026-12-16 the weights were fit to the market this text names (values
  // price, distinct, waymo and cYes, read from tesla-forecast-inputs.qual.mjs's
  // fit, which went with it).
  {id: "growth-tesla-weights", group: "growth", values: {price: 18.46, lastTrade: "2026-10-23"},
    text: v => {
      const [a, b] = TESLA_ROBOTAXI_SCENARIOS;
      return `Their weights, A ${a.weight}, B ${b.weight} and C ${TESLA_EYES_OFF.weight}, are judgment. Until Dec 16, 2026 they were fit so the forecast matched one thinly traded Manifold market's price (${v.price}%) that Tesla will have more ride-hail cars than Waymo on Dec 31, 2027, but that price dates from its last trade on ${fmtDay(v.lastTrade)}, when Tesla drove about a fifth of its mid-December miles a day, and no weights fit it once A and B were rebuilt on the December pace. The weights' own uncertainty is not carried. The Prediction Markets panel feeds no figure.`;
    },
    where: [["crashla.js", "TESLA_ROBOTAXI_SCENARIOS, TESLA_EYES_OFF"], ["quals/tesla-forecast-inputs.qual.mjs", "C_WEIGHT"]]},
  {id: "growth-eyes-off", group: "growth", values: {},
    text: () => {
      const e = TESLA_EYES_OFF;
      return `Scenario C adds ${fmtWhole(e.cars.best)} customer cars driving eyes-off on ${fmtDay(GROWTH_FORECAST_DATE)} (${fmtWhole(e.cars.lo)} to ${fmtWhole(e.cars.hi)}) at ${e.milesPerCarDay.best} miles a day each (about Tesla's supervised-FSD miles per active car in the third quarter of 2026; ${e.milesPerCarDay.lo} to ${e.milesPerCarDay.hi}), the two moving together. It also adds ${fmtFigure(e.cumulative.best)} eyes-off miles through 2027 (${fmtFigure(e.cumulative.lo)} to ${fmtFigure(e.cumulative.hi)}), with one Tesla-network ride per ${Math.round(1 / e.ridesPerMile)} of them. C is taken to rise and fall with A or B.`;
    },
    where: [["crashla.js", "TESLA_EYES_OFF"]]},
  {id: "growth-car-equivalents", group: "growth", values: {uLo: TESLA_MILES_PER_CAR_DAY_RANGE[0], uHi: TESLA_MILES_PER_CAR_DAY_RANGE[1], juneCars: 30},
    text: v => `Tesla's fleet, past and forecast, counts car-equivalents: its miles a day over ${TESLA_MILES_PER_CAR_DAY} miles a car-day, about June 2026's miles over Tesla's roughly ${v.juneCars} active cars, held for every month and scenario (the past points' ranges allow ${v.uLo} to ${v.uHi}). June 2025 shows the launch fleet instead, ${FLEET_HISTORY.Tesla[0].best} cars.`,
    where: [["crashla.js", "TESLA_MILES_PER_CAR_DAY, TESLA_MILES_PER_CAR_DAY_RANGE, FLEET_HISTORY"]]},
  {id: "growth-tesla-path", group: "growth", values: {},
    text: () => {
      const dayBefore = new Date(Date.parse(TESLA_PATH_START.day) - 86400000).toISOString().slice(0, 10);
      return `Tesla's robotaxi miles change at one constant rate from ${fmtDay(TESLA_PATH_START.day)}, at ${fmtWhole(TESLA_PATH_START.milesPerDay)} miles a day (the pace of Tesla's counter held through ${fmtDay(dayBefore)}, plus that month's daily average of monitor-aboard miles), to each scenario edge's daily miles on ${fmtDay(GROWTH_FORECAST_DATE)}. Scenario A's low edge, ${fmtWhole(TESLA_ROBOTAXI_SCENARIOS[0].lo)} miles a day, lies below that starting rate, so along it Tesla's miles a day fall. The starting month's own range is carried into no forecast.`;
    },
    where: [["crashla.js", "TESLA_PATH_START, teslaCumulativeMiles"]]},
  {id: "growth-tesla-rides", group: "growth", values: {},
    text: () => `Tesla's rides are its miles over ${TESLA_MILES_PER_RIDE.lo} to ${TESLA_MILES_PER_RIDE.hi} miles a ride (${TESLA_MILES_PER_RIDE.best} central): an assumed ${TESLA_RIDE_BASIS.loadedMiles[0]} to ${TESLA_RIDE_BASIS.loadedMiles[1]} mile paid ride over a ${Math.round(100 * TESLA_RIDE_BASIS.riderShare[0])}% to ${Math.round(100 * TESLA_RIDE_BASIS.riderShare[1])}% share of miles with a rider aboard, held from ${fmtMonth(RIDES_HISTORY.Tesla[0].month)} through 2027.`,
    where: [["crashla.js", "TESLA_MILES_PER_RIDE, TESLA_RIDE_BASIS, RIDES_HISTORY"]]},
  {id: "growth-waymo-fleet", group: "growth", values: {plan: 20000},
    text: v => {
      const [base, toPlan] = FLEET_FORECAST.find(f => f.helmer === "Waymo").components;
      const band = c => `${fmtWhole(c.parts[0].best)}, ${fmtWhole(c.parts[0].lo)} to ${fmtWhole(c.parts[0].hi)}`;
      return `Waymo's fleet on ${fmtDay(GROWTH_FORECAST_DATE)} is a judged mix: ${base.weight} on a base path (${band(base)}) and ${toPlan.weight} toward a reported plan of ${fmtWhole(v.plan)} cars by the end of 2027 (${band(toPlan)}).`;
    },
    forecasts: [["FLEET_FORECAST", "Waymo"]],
    where: [["crashla.js", "FLEET_FORECAST"]]},
  {id: "growth-waymo-miles-rides", group: "growth", values: {},
    text: () => {
      const [miles, rides] = [MILES_FORECAST, RIDES_FORECAST].map(table => table.find(f => f.helmer === "Waymo").components[0].parts[0]);
      return `Waymo's miles through 2027 (${fmtFigure(miles.best)}, ${fmtFigure(miles.lo)} to ${fmtFigure(miles.hi)}) and rides (${fmtFigure(rides.best)}, ${fmtFigure(rides.lo)} to ${fmtFigure(rides.hi)}) are authored from an assumed 2027 fleet and use per car, not tied to the fleet forecast. The miles' low edge holds ${fmtMonth(vmtLineMonths("Waymo").at(-1))}'s daily miles flat, so only the band's lower tail lets them shrink.`;
    },
    forecasts: [["MILES_FORECAST", "Waymo"], ["RIDES_FORECAST", "Waymo"]],
    where: [["crashla.js", "MILES_FORECAST, RIDES_FORECAST"]]},
  {id: "growth-zoox", group: "growth", values: {limit: 1000},
    text: v => {
      const [fleet, miles, rides] = [FLEET_FORECAST, MILES_FORECAST, RIDES_FORECAST].map(table => table.find(f => f.helmer === "Zoox").components[0].parts[0]);
      return `Zoox's fleet on ${fmtDay(GROWTH_FORECAST_DATE)} (${fmtWhole(fleet.best)}, ${fmtWhole(fleet.lo)} to ${fmtWhole(fleet.hi)}) and its miles (${fmtFigure(miles.best)}, ${fmtFigure(miles.lo)} to ${fmtFigure(miles.hi)}) and rides (${fmtFigure(rides.best)}, ${fmtFigure(rides.lo)} to ${fmtFigure(rides.hi)}) through 2027 are authored separately by judgment from an assumed 2027 fleet and use. The fleet's top is the ${fmtWhole(v.limit)} cars at once NHTSA's authorization allows on request, and the miles' low edge holds ${fmtMonth(vmtLineMonths("Zoox").at(-1))}'s daily miles flat.`;
    },
    forecasts: [["FLEET_FORECAST", "Zoox"], ["MILES_FORECAST", "Zoox"], ["RIDES_FORECAST", "Zoox"]],
    where: [["crashla.js", "FLEET_FORECAST, MILES_FORECAST, RIDES_FORECAST"]]},
  {id: "growth-history", group: "growth", values: {ridersLo: 1.2, ridersHi: 2, stated: 7000, driving: 5300},
    text: v => `On the growth chart, Waymo's and Zoox's fleet and ride points between and after published figures are hand estimates run on at judged monthly paces, and their ranges are judgment with no stated coverage. December 2026's Waymo fleet is Waymo's own 'over ${fmtWhole(v.stated)} vehicles', which it does not define and which may include cars not yet carrying riders, so its low edge is the roughly ${fmtWhole(v.driving)} cars its stated weekly miles would take at September's miles per car. Zoox's rides also assume ${v.ridersLo.toFixed(1)} to ${v.ridersHi.toFixed(1)} riders a ride.`,
    where: [["crashla.js", "FLEET_HISTORY, RIDES_HISTORY"]]},
  {id: "growth-floor", group: "growth", values: {},
    text: () => `Quals hold the forecasts to a prior that fleets, miles and rides do not shrink: a fleet forecast's 5th percentile may not sit below the newest observed low edge, nor its median below the newest observed value; Tesla's robotaxi miles and fleet medians may not sit below its path's starting pace (above) held flat to the forecast date; and Waymo's rides median may not sit below its newest low edge plus the weekly ride floor Waymo has stated.`,
    where: [["quals/fleet-forecast.qual.mjs", ""], ["quals/tesla-forecast-floor.qual.mjs", ""], ["quals/rides-provenance.qual.mjs", ""]]},
  {id: "growth-trajectory", group: "growth", values: {},
    text: () => `The growth chart joins the last point to each forecast with a straight line on its log scale, which implies steady growth. Its shaded band joins the last point's range to the forecast's 90% range, ranges set at different confidence.`,
    where: [["crashla.js", "renderFleetTimeSeriesChart"]]},
];

// The section's body: the intro, then each group's table, its rows in
// ASSUMPTIONS order: the entry's text as AI text (its links drawn as the VMT
// sources table draws a rationale's, rationaleHtml, after the same checks of
// their form, checkRationaleLinks) and where its value is set.
function renderAssumptions() {
  for (const group of ASSUMPTION_GROUPS) {
    assert(ASSUMPTIONS.some(e => e.group === group.id), "an assumptions group has no entry", {group: group.id});
  }
  const tables = ASSUMPTION_GROUPS.map(group => {
    const rows = ASSUMPTIONS.filter(e => e.group === group.id).map(e => {
      const text = e.text(e.values);
      assert(typeof text === "string" && text !== "", "an assumption's text must be a non-empty string", {id: e.id});
      checkRationaleLinks(text, {assumption: e.id});
      return `<tr id="assumption-${e.id}"><td class="ai-text derivation">${rationaleHtml(text)}</td><td>${escHtml(e.where.map(([file, names]) => `${file} ${names}`.trim()).join("; "))}</td></tr>`;
    });
    return `<h3>${escHtml(group.title)}</h3><div class="table-wrap"><table class="source-table vmt-sources" id="assumptions-${group.id}"><thead><tr><th>${escHtml(ASSUMPTION_COLUMNS[0])}</th><th>${escHtml(ASSUMPTION_COLUMNS[1])}</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  });
  return tables.join("");
}

function buildSanityChecks() {
  const rows = activeIncidents();
  const vmt = activeVmt();
  const series = activeSeries || monthSeriesData();
  // Each section's table has an id (sanity-*), which the quals use to find
  // the section, rather than its heading's words (2026-10-29).
  const sections = [];

  // --- 1. Passenger presence (existing) ---
  // [FIGURE VINTAGE] The "~56% of VMT is revenue (P3) miles" and "44.3%"
  // deadhead figures below are CPUC data through Sep 2025 (deadhead share
  // has been falling: 51.5% in Jan 2024 -> 44.3% in Sep 2025). Refresh from
  // the CPUC quarterly filings (or Driverless Digest's CPUC analyses) when
  // new quarters land.
  const paxTableRows = [];
  for (const helmer of ADS_HELMERS) {
    const helmerRows = rows.filter(r => r.helmer === helmer);
    const n = helmerRows.length;
    if (n === 0) { paxTableRows.push(noIncidentsRow(helmer, 6)); continue; }
    const withPax = helmerRows.filter(r => PAX_PRESENT.has(r.belted)).length;
    const noPax = helmerRows.filter(r => PAX_NONE.has(r.belted)).length;
    const unk = n - withPax - noPax;
    // Range: low assumes all unknowns had no passenger, high assumes all did
    const pctLo = Math.round(100 * withPax / n);
    const pctHi = Math.round(100 * (withPax + unk) / n);
    const pctStr = pctLo === pctHi
      ? `${pctLo}%`
      : `${pctLo}\u2013${pctHi}%`;
    paxTableRows.push(`<tr>
      <td>${escHtml(helmer)}</td>
      <td>${fmtCount(withPax)}</td>
      <td>${fmtCount(noPax)}</td>
      <td>${fmtCount(unk)}</td>
      <td>${fmtCount(n)}</td>
      <td>${pctStr}</td>
    </tr>`);
  }
  sections.push(`
<h3>Passenger presence</h3>
<p>
Note that Waymo's advertised "rider-only miles" includes so-called deadhead miles, where the car is completely empty.
Per CPUC California data, ~56% of rider-only miles have a passenger, the other ~44% being deadhead.
All miles without a human driver count towards Vehicle Miles Traveled (VMT) and thus towards the Miles Per Incident (MPI) denominator.
</p>
<p>
Caveat:
If the passenger-seat safety monitor is able to intervene to prevent incidents, then the true unsupervised miles per incident (MPI) for Tesla would be lower (worse) than what these graphs and data show.
But I now believe that the passenger-seat safety monitors have at least not had the ability to intervene in real time at normal driving speeds.
</p>
    <div class="table-wrap"><table id="sanity-passengers">
      <thead><tr>
        <th>Company</th>
        <th>With passenger</th>
        <th>No passenger</th>
        <th>Unknown</th>
        <th>Total</th>
        <th>% with passenger</th>
      </tr></thead>
      <tbody>${paxTableRows.join("")}</tbody>
    </table></div>`);

  // --- 2. Narrative redaction (CBI) ---
/* 
No redactions currently, so don't need this section; leaving it here commented
out just in case.
  const cbiTableRows = [];
  for (const helmer of ADS_HELMERS) {
    const helmerRows = rows.filter(r => r.helmer === helmer);
    const n = helmerRows.length;
    if (n === 0) continue;
    const cbiCount = helmerRows.filter(r => r.narrativeCbi === "Y").length;
    const pct = Math.round(100 * cbiCount / n);
    cbiTableRows.push(`<tr>
      <td>${escHtml(helmer)}</td>
      <td>${cbiCount}</td>
      <td>${n - cbiCount}</td>
      <td>${n}</td>
      <td>${pct}%</td>
    </tr>`);
  }

  sections.push(`
<h3>Narrative redaction</h3>
<p>
Companies are allowed to redact details of incidents by calling them 
Confidential Business Information (CBI).
</p>
    <table>
      <thead><tr>
        <th>Company</th>
        <th>Redacted (CBI)</th>
        <th>Full narrative</th>
        <th>Total</th>
        <th>% redacted</th>
      </tr></thead>
      <tbody>${cbiTableRows.join("")}</tbody>
    </table>`);
*/

  // --- 3. Severity breakdown ---
  const sevTableRows = [];
  for (const helmer of ADS_HELMERS) {
    const helmerRows = rows.filter(r => r.helmer === helmer);
    const n = helmerRows.length;
    if (n === 0) { sevTableRows.push(noIncidentsRow(helmer, 7)); continue; }
    const propDmg = helmerRows.filter(r =>
      !INJURY_SEVERITIES.has(r.severity) &&
      !UNKNOWN_SEVERITIES.has(r.severity)).length;
    const injOnly = helmerRows.filter(r =>
      INJURY_SEVERITIES.has(r.severity) &&
      !HOSPITALIZATION_SEVERITIES.has(r.severity)).length;
    const hospOnly = helmerRows.filter(r =>
      HOSPITALIZATION_SEVERITIES.has(r.severity) &&
      r.severity !== "Fatality").length;
    const fatal = helmerRows.filter(r => r.severity === "Fatality").length;
    const sevUnk = helmerRows.filter(r =>
      UNKNOWN_SEVERITIES.has(r.severity)).length;
    sevTableRows.push(`<tr>
      <td>${escHtml(helmer)}</td>
      <td>${fmtCount(propDmg)} (${escHtml(fmtShare(propDmg, n))})</td>
      <td>${fmtCount(injOnly)} (${escHtml(fmtShare(injOnly, n))})</td>
      <td>${fmtCount(hospOnly)} (${escHtml(fmtShare(hospOnly, n))})</td>
      <td>${fmtCount(fatal)} (${escHtml(fmtShare(fatal, n))})</td>
      <td>${fmtCount(sevUnk)} (${escHtml(fmtShare(sevUnk, n))})</td>
      <td>${fmtCount(n)}</td>
    </tr>`);
  }
  sections.push(`
<h3>Severity breakdown</h3>
    <div class="table-wrap"><table id="sanity-severity">
      <thead><tr>
        <th>Company</th>
        <th>Property damage only</th>
        <th>Injury (no hosp.)</th>
        <th>Hospitalization</th>
        <th>Fatality</th>
        <th>Unknown</th>
        <th>Total</th>
      </tr></thead>
      <tbody>${sevTableRows.join("")}</tbody>
    </table></div>`);

  // --- 4. VMT uncertainty ---
  // The window band every card and CI uses (monthlySummaryRows: summed month
  // bands intersected with the kyoom difference, plus the data-through
  // month's thinned band). Until 2026-09-26 this table re-summed each month's
  // receipt-scaled 95% edges -- the perfectly-correlated band abandoned on
  // 2026-09-04 -- and so contradicted the cards beside it.
  const vmtUncRows = windowSummaryRows(series)
    .filter(r => ADS_SERIES.includes(r.helmer) && r.vmtBest > 0)
    .map(r => `<tr>
      <td>${escHtml(helmerLabel(r.helmer))}</td>
      <td>${fmtMiles(r.vmtMin)}</td>
      <td>${fmtMiles(r.vmtBest)}</td>
      <td>${fmtMiles(r.vmtMax)}</td>
      <td>${(r.vmtMax / r.vmtMin).toFixed(1)}x</td>
    </tr>`);
  sections.push(`
<h3>VMT uncertainty</h3>
<p>
Below is the total adjusted Vehicle Miles Traveled (VMT) for each company across the NHTSA window, showing low/central/high estimates.
The "range ratio" (max &divide; min) is a measure of uncertainty in the VMT numbers.
For example, if this ratio is 2, it means the Miles Per Incident (MPI) could be off by up to a factor of 2.
</p>
    <div class="table-wrap"><table id="sanity-vmt-uncertainty">
      <thead><tr>
        <th>Company</th>
        <th>VMT low</th>
        <th>VMT central</th>
        <th>VMT high</th>
        <th>Range ratio</th>
      </tr></thead>
      <tbody>${vmtUncRows.join("")}</tbody>
    </table></div>`);

  // --- 5. Poisson dispersion (VMT-normalized) ---
  // Pearson chi-squared dispersion test: X² = Σ(k_i - λ̂·m_i)² / (λ̂·m_i)
  // where λ̂ = Σk_i / Σm_i is the MLE rate and m_i is monthly VMT.
  // Under the Poisson model, X²/(n-1) ≈ 1. A helmer's months are its own VMT
  // months in the window, the months its summary card pools
  // (per-helmer-summary.qual). Until 2026-10-03 only months in which all
  // three ADS helmers had VMT counted (2025-06 on, Tesla's first month), so a
  // long window showed the default window's result and an early or short one
  // an empty table (audit #9). A helmer with too few months keeps a grayed
  // row that says so. Every line with a card gets a row (ADS_SERIES: Tesla's
  // no-monitor line too, counting the incidents whose series lists it).
  const dispRows = [];
  for (const helmer of ADS_SERIES) {
    const helmerVmt = vmt.filter(r => r.helmer === helmer);
    const monthData = [];
    for (const vmtRow of helmerVmt) {
      const count = rows.filter(r =>
        r.series.includes(helmer) &&
        monthKeyFromIncidentLabel(r.date) === vmtRow.month).length;
      // Use effective VMT (calendar coverage * incident reporting completeness)
      // to match the MPI calculation's Poisson rate estimation
      monthData.push({count, vmt: vmtRow.vmtBest * vmtRow.coverage * vmtRow.incCov});
    }
    if (monthData.length < DISPERSION_MIN_MONTHS) {
      dispRows.push(`<tr class="insufficient">
      <td>${escHtml(helmerLabel(helmer))}</td>
      <td colspan="4">${escHtml(dispersionFewMonthsNote(monthData.length))}</td>
    </tr>`);
      continue;
    }
    const totalK = monthData.reduce((s, d) => s + d.count, 0);
    const totalM = monthData.reduce((s, d) => s + d.vmt, 0);
    const lambdaHat = totalK / totalM;
    let chiSq = 0;
    for (const d of monthData) {
      const expected = lambdaHat * d.vmt;
      if (expected > 0) chiSq += (d.count - expected) ** 2 / expected;
    }
    const df = monthData.length - 1;
    const dispIdx = chiSq / df;
    const rates = monthData.map(r =>
      r.vmt > 0 ? (r.count / r.vmt * 1e6).toFixed(1) : "\u2014");
    // With few total incidents the test has no power, and says so; else its
    // assessment is the chi-squared test's (dispersionVerdict).
    const verdict = dispersionVerdict(totalK, chiSq, df);
    dispRows.push(`<tr>
      <td>${escHtml(helmerLabel(helmer))}</td>
      <td>${rates.join(", ")}</td>
      <td>${(lambdaHat * 1e6).toFixed(1)}</td>
      <td>${dispIdx.toFixed(2)}</td>
      <td>${verdict}</td>
    </tr>`);
  }
  // PROPOSED (needs human's word, audit item 11): "confidence" here and in
  // the sensitivity-analysis intro should read "credible" — the intervals
  // are Bayesian credible intervals (Jeffreys prior + VMT prior), as the
  // green model-description sentence below already says. Left untouched:
  // existing human copy, and one-word AI-English swaps are barred by the
  // standing rule-7 directive.
  sections.push(`
<h3>Poisson dispersion</h3>
<p>
For confidence bands we use a statistical model that assumes a Poisson process where incidents occur at a constant rate per mile.
<span class="ai-text">Claude: every displayed credible interval
     is the exact quantile pair of the posterior for the true MPI,
     marginalized over the VMT uncertainty band — the same distribution the
     probability-distribution chart draws. For the at-fault metrics, whose
     incident counts are sums of fault <em>probabilities</em>, the posterior
     additionally mixes over the Poisson-binomial distribution of the true
     at-fault count rather than pretending the summed fractional mass was an
     exact count.</span>

(Also, apologies that this is all miles. That's the data we have and it would be messier to convert it all.)
Here we check that assumption using a Pearson chi-squared dispersion test normalized by monthly VMT.
A dispersion index near 1 supports the Poisson model; values much greater than 1 suggest that either something's awry or the robotaxis are getting better or worse.
Use the date-range slider to look at more specific time windows.
</p>
    <div class="table-wrap"><table id="sanity-dispersion">
      <thead><tr>
        <th>Company</th>
        <th>Monthly rate (per M mi)</th>
        <th>Overall rate</th>
        <th>Dispersion index</th>
        <th>Assessment</th>
      </tr></thead>
      <tbody>${dispRows.join("")}</tbody>
    </table></div>`);

  // --- 6. Reporting threshold asymmetry ---
  const rptRows = [];
  for (const helmer of ADS_HELMERS) {
    const helmerRows = rows.filter(r => r.helmer === helmer);
    const n = helmerRows.length;
    if (n === 0) { rptRows.push(noIncidentsRow(helmer, 6)); continue; }
    const zeroMph = helmerRows.filter(r => r.speed === 0).length;
    const stopped = helmerRows.filter(r => SV_STATIONARY.has(r.svMovement)).length;
    // No stated movement (SV_MOVEMENT_UNKNOWN): counted beside "AV stopped",
    // which keeps its count and its denominator, the row's total.
    const unknownMovement = helmerRows.filter(r => SV_MOVEMENT_UNKNOWN.has(r.svMovement)).length;
    const propDmgOnly = helmerRows.filter(r =>
      !INJURY_SEVERITIES.has(r.severity) &&
      !UNKNOWN_SEVERITIES.has(r.severity)).length;
    rptRows.push(`<tr>
      <td>${escHtml(helmer)}</td>
      <td>${fmtCount(zeroMph)} (${Math.round(100 * zeroMph / n)}%)</td>
      <td>${fmtCount(stopped)} (${Math.round(100 * stopped / n)}%)</td>
      <td>${fmtCount(unknownMovement)} (${escHtml(fmtShare(unknownMovement, n))})</td>
      <td>${fmtCount(propDmgOnly)} (${Math.round(100 * propDmgOnly / n)}%)</td>
      <td>${fmtCount(n)}</td>
    </tr>`);
  }
  sections.push(`
<h3>Reporting threshold disparities</h3>
<p>
It's possible that, as a totally arbitrary example, Waymo is more fastidious in what it reports to NHTSA.
Certainly all these companies are reporting more incidents than human drivers do.
A high fraction of 0-mph incidents suggests a company reports more minor events.
This inflates the company's raw incident count relative to others and relative to the human baseline.
The "nonstationary" MPI metric filters these out.
</p>
<p>
NHTSA's Third Amended SGO 
(effective June 16, 2025, which is the very start of our default date window) 
stopped requiring reports of minor crashes in which <em>another</em> vehicle 
struck the AV: under $1,000 damage, nobody transported to a hospital, no airbag
or other severity trigger.
Single-vehicle contacts and AV-AV incidents stay reportable at any damage 
amount.
</p>
<p class="ai-text">
Claude: 
So the carve-out is asymmetric and deflates post-June-2025 all-incident 
counts in the AV-favorable direction. 
Per million miles, Waymo's reports of a stopped or parked AV struck by a moving
vehicle with nobody injured fell from ${SGO_EXEMPT_KIND.perMillion[0]} in the twelve months before to
${SGO_EXEMPT_KIND.perMillion[1]} in ${SGO_EXEMPT_KIND.after.map(fmtMonth).join(" to ")}, and its other reports from
${SGO_EXEMPT_KIND.othersPerMillion[0]} to ${SGO_EXEMPT_KIND.othersPerMillion[1]}, so more than a third of that kind look to be missing beyond
the general fall, and Waymo now calls the property-damage-vs-human benchmark
comparison impossible.
Within-AV comparisons stay consistent (same rules for all three companies), and
the at-fault metrics are less exposed but not immune: as rated since November
2026, Waymo's crashes of that kind before ${fmtMonth(SGO_EXEMPT_KIND.before)} average
${SGO_EXEMPT_KIND.faultPct}% fault and carried ${SGO_EXEMPT_KIND.massPct}% of its at-fault mass in the twelve months
before the carve-out.
</p>
    <div class="table-wrap"><table id="sanity-threshold">
      <thead><tr>
        <th>Company</th>
        <th>Speed = 0 mph</th>
        <th>AV stopped</th>
        <th>Unknown</th>
        <th>Property damage only</th>
        <th>Total</th>
      </tr></thead>
      <tbody>${rptRows.join("")}</tbody>
    </table></div>`);

  // --- 7. Geographic scope ---
  const geoByHelmer = {};
  for (const helmer of ADS_HELMERS) {
    const helmerRows = rows.filter(r => r.helmer === helmer);
    const cities = {};
    for (const r of helmerRows) {
      const loc = incidentLocation(r);
      cities[loc] = (cities[loc] || 0) + 1;
    }
    const sorted = Object.entries(cities).sort((a, b) => b[1] - a[1]);
    geoByHelmer[helmer] = sorted;
  }
  const geoRows = [];
  for (const helmer of ADS_HELMERS) {
    const locs = geoByHelmer[helmer];
    if (locs.length === 0) { geoRows.push(noIncidentsRow(helmer, 3)); continue; }
    const cityList = locs.map(([loc, cnt]) =>
      `${escHtml(loc)}\u00a0(${fmtCount(cnt)})`).join(", ");
    // "Unknown" stays in the list but not in the city COUNT (the copy says
    // we count cities, and a location-less filing isn't one).
    const cityCount = locs.filter(([loc]) => loc !== "Unknown").length;
    geoRows.push(`<tr>
      <td>${escHtml(helmer)}</td>
      <td>${fmtCount(cityCount)}</td>
      <td>${cityList}</td>
    </tr>`);
  }
  sections.push(`
<h3>Geography</h3>
<p>
Human crash rates vary by city, presumably.
Maybe that affects AVs too?
(So far we're only counting cities in which at least one incident has been reported.)
</p>
    <div class="table-wrap"><table id="sanity-geography">
      <thead><tr>
        <th>Company</th>
        <th># cities</th>
        <th>Cities (incident count)</th>
      </tr></thead>
      <tbody>${geoRows.join("")}</tbody>
    </table></div>`);

  // --- 8. VMT sources ---
  // A window also lists the rationales of the pending and ghost months it
  // shows (windowGhostRows; anti-magic: shown and marked, not left out), after
  // each line's analysis months, each headed by its month and the note its
  // VMT chart's dot ends with. The note is the human's English, or a Latin
  // placeholder for it, so its span is styled as the human's text inside the
  // AI-text cell. Those miles are on the VMT charts but in no rate yet. Each
  // rationale, analysis or ghost, is drawn by rationaleHtml, its links to
  // data/README.md's sections as links (since 2026-11-05).
  const ghostVmt = windowGhostRows(series.months);
  const vmtSrcRows = [];
  for (const helmer of ADS_SERIES) {
    const helmerVmt = vmt.filter(r => r.helmer === helmer).sort((a, b) => a.month.localeCompare(b.month));
    const helmerGhost = ghostVmt.filter(r => r.helmer === helmer);
    // A line with nothing to source in the window has no row (a line whose
    // only months here are pending or ghost ones has one: since 2026-11-21 a
    // window can show a line's faded months and none of its analysis months,
    // the newest month alone for a company with no list).
    if (helmerVmt.length + helmerGhost.length === 0) continue;
    // One entry per distinct rationale (the eras of a helmer's VMT series each
    // carry their own sourcing note), in month order, headed by the first and
    // last month it covers in the window (one month alone when they are the
    // same). Until 2026-10-03 no entry said which months it was for, so
    // Waymo's April, May and June notes, which differ only in their numbers,
    // read as three versions of one (audit #40). A rationale's months must be
    // one run, or its first-last heading would hide a gap.
    const rationales = [...new Set(helmerVmt.map(r => r.rationale))];
    const ratStr = rationales.map(rationale => {
      assert(rationale !== "", "VMT row without a rationale", {helmer});
      const at = helmerVmt.flatMap((r, i) => r.rationale === rationale ? [i] : []);
      assert(at[at.length - 1] - at[0] + 1 === at.length,
        "a VMT rationale covers two separate runs of months", {helmer, months: at.map(i => helmerVmt[i].month)});
      const span = [...new Set([helmerVmt[at[0]].month, helmerVmt[at[at.length - 1]].month])].join(" \u2013 ");
      return `${span}: ${rationaleHtml(rationale)}`;
    }).concat(helmerGhost.map(r =>
      `${r.month} (<span class="vmt-ghost-note">${escHtml(r.note)}</span>): ${rationaleHtml(r.rationale)}`)).join("<br>");
    vmtSrcRows.push(`<tr>
      <td>${escHtml(helmerLabel(helmer))}</td>
      <td class="ai-text">${ratStr}</td>
    </tr>`);
  }
  // Tesla's Jul-Sep 2026 rows rest on Tesla's own no-monitor miles (its
  // robotaxi safety page and Q3-2026 deck) plus June's measured monitor-aboard
  // remainder (2026-10-23); its no-monitor line's rows are those miles alone.
  // Note that AI-generated text is now dotted-underlined, not merely green.
  sections.push(`
<h3>VMT sources</h3>
<p>
Where the Vehicle Miles Traveled (VMT) estimates come from for each company.
These are the denominators in every miles per incident (MPI) calculation, so any errors here matter a lot.
In general we mistrust anything Tesla says except numbers in their official reports to investors which seem to be reliable and would be a big deal (e.g., securities fraud) if they weren't.
</p>
    <div class="table-wrap"><table class="vmt-sources" id="sanity-vmt-sources">
      <thead><tr>
        <th>Company</th>
        <th>Source and methodology (<span class="ai-text">green text = AI-generated</span>)</th>
      </tr></thead>
      <tbody>${vmtSrcRows.join("")}</tbody>
    </table></div>`);

  // --- 9. Incident coverage for partial months ---
  const icRows = [];
  for (const helmer of ADS_HELMERS) {
    const helmerVmt = vmt.filter(r => r.helmer === helmer);
    // No months in the window, no coverage to report: an empty month list
    // passed the "no partial months" test below and claimed full coverage
    // (Tesla and Zoox in 2021) until 2026-10-03 (audit #53).
    if (helmerVmt.length === 0) continue;
    const partial = helmerVmt.filter(r => r.incCov < 1 || r.coverage < 1);
    if (partial.length === 0) {
      icRows.push(`<tr>
        <td>${escHtml(helmer)}</td>
        <td colspan="4">All months have full incident coverage</td>
      </tr>`);
      continue;
    }
    for (const row of partial) {
      icRows.push(`<tr>
        <td>${escHtml(helmer)}</td>
        <td>${escHtml(row.month)}</td>
        <td>${(row.incCov * 100).toFixed(1)}%</td>
        <td>${(row.incCovMin * 100).toFixed(1)}%\u2013${(row.incCovMax * 100).toFixed(1)}%</td>
        <td>${(row.coverage * 100).toFixed(1)}% (${(row.coverageMin * 100).toFixed(1)}%\u2013${(row.coverageMax * 100).toFixed(1)}%)</td>
      </tr>`);
    }
  }
  // The rows of the table whose coverage comes from a company's own list of
  // its crash reports (the rows that are not complete, isCompleteRow): their
  // incidents run through that list's date (data/vmt.js incidents_through).
  const listCovered = vmt.filter(r => ADS_HELMERS.includes(r.helmer) && !isCompleteRow(r))
    .map(r => `${r.helmer} ${r.month} (through ${r.through})`);
  sections.push(`
<h3>Incident coverage for partial months</h3>
<p>
"Calendar coverage" is the fraction of the month in the window (e.g., 15/31 &approx; 48%).
"Incident coverage" estimates what fraction of incidents from that period have actually been reported.
NHTSA has two reporting tracks: 5-Day (must be reported within 5 days) and Monthly (must be reported by the following month).
Claude notes: 
<span class="ai-text">A company's month enters this page's figures only when NHTSA's file is complete for it or the company's own dated list of its crashes covers it; no share of a partly reported month is estimated. NHTSA's file is taken as complete for the months before its data-through month (${escHtml(NHTSA_DATA_THROUGH_DATE.slice(0, 7))}), less any months a company's Monthly reports run late, and those months read 100% here. The data-through month itself, whose reports are still arriving, is pending for a company with no list: its miles and crashes are in no figure (its miles show faded on the VMT charts, and its crashes are listed, marked, in the incident browser). On a list's row the incident-coverage factor thins the miles for Monthly-track metrics only; 5-Day-track metrics (${METRIC_DEFS.filter(m => m.fiveDay).map(m => m.cardLabel.toLowerCase()).join(", ")}) take the calendar coverage alone.</span>
<span class="ai-text">A company's own list of the crashes it has reported to NHTSA covers the month it runs through: that month's row counts the list's crashes over the miles driven through the list's date. Its calendar coverage is the share of the month's miles driven through that date, with no range (the list holds every crash through that date and none after), and its incident coverage is the share of the company's Monthly reports that have reached NHTSA on time, down to that share's 95% lower bound (a list can lack a crash its company files late). A crash of that month that the list lacks is pending too. Rows of this table on a list's coverage: ${escHtml(listCovered.join(", ") || "none")}.</span>
</p>
    <div class="table-wrap"><table id="sanity-coverage">
      <thead><tr>
        <th>Company</th>
        <th>Month</th>
        <th>Incident coverage (best)</th>
        <th>Range</th>
        <th>Calendar coverage</th>
      </tr></thead>
      <tbody>${icRows.join("")}</tbody>
    </table></div>`);

  // --- 9b. Waymo published-rate cross-check ---
  // Coarse cross-check: our full-history Waymo SGO rates vs Waymo's own
  // published rates (WAYMO_PUBLISHED_IPMM). Scopes differ (all-roads SGO
  // self-reported severity vs Waymo's surface-street, location-weighted), so
  // closeness — not equality — is the signal; gross drift flags a counting bug,
  // e.g. the 2026-06 Minor/Serious silent-drop where our injury rate sagged to
  // ~0.40 vs Waymo's 0.71. waymo-reconciliation.qual bounds the ratios.
  const wayAll = incidents.filter(r => r.helmer === "Waymo");
  const wayVmt = vmtRows.filter(r => r.helmer === "Waymo");
  // Each month at its coverage (1 on a complete row, and Waymo's rows are
  // all complete while it has no list of its own; until 2026-11-21 the
  // data-through month counted at an estimated fraction, and until
  // 2026-09-04 at full weight, ~4.5% low). Each
  // row then takes its metric's track, as the cards do: Monthly-track metrics
  // (injury) are further thinned by a row's incident coverage; until
  // 2026-10-03 every row used the five-day denominator (audit #48).
  const wayVmtM = {
    fiveDay: wayVmt.reduce((s, r) => s + r.vmtBest * r.coverage, 0) / 1e6,
    monthly: wayVmt.reduce((s, r) => s + r.vmtBest * r.coverage * r.incCov, 0) / 1e6,
  };
  const wayXChecks = [
    ["Any injury", "injury", wayAll.filter(r => INJURY_SEVERITIES.has(r.severity)).length, WAYMO_PUBLISHED_IPMM.injury],
    ["Airbag deployment", "airbag", wayAll.filter(r => r.airbagAny).length, WAYMO_PUBLISHED_IPMM.airbag],
    ["Serious injury+", "seriousInjury", wayAll.filter(r => SERIOUS_INJURY_SEVERITIES.has(r.severity)).length, WAYMO_PUBLISHED_IPMM.ssi],
  ];
  // Rates to 3 significant figures, enough to reproduce the ratio beside
  // them (at 2 dp the serious-injury+ row read 0.04 vs 0.01 beside 3.6x).
  const wayXRows = wayXChecks.map(([label, metricKey, k, pub]) => {
    const ours = k / wayVmtM[METRIC_BY_KEY[metricKey].fiveDay === true ? "fiveDay" : "monthly"];
    return `<tr><td>${label}</td><td>${ours.toPrecision(3)}</td><td>${pub.toPrecision(3)}</td><td>${(ours / pub).toFixed(1)}x</td></tr>`;
  });
  // The serious-injury+ ratio is
  // far from 1 because the page counts the severity alleged in the SGO
  // filing, while Waymo counts police-report KABCO A+K (from police crash
  // reports it obtains by public-records request); three SGO "Serious"
  // filings (30270-8968, 30270-10112, 30270-15547) are not serious by the
  // police reports, and one (30270-13817) still awaits a police crash report.
  // (Facts: hub CSV2 v1 "Is Suspected Serious Injury+", unchanged in the
  // Oct-2-2026 release; that edition of the release notes, which the hub and
  // this page link, p. 2 on 30270-13817 and p. 9 on relying on the police
  // crash report (pp. 2 and 8 in the Sep-24 edition).
  // The AV SSI+ numerator stays SGO-alleged, the human's open method call,
  // but where the filing says Unknown and police gave the severity, as for
  // that last crash: assumptions entry incidents-police-tempe, 2026-12-25.)
  // DONE (open question 27): "and one (30270-13817) still awaits a police crash report" reads as a fourth SGO "Serious" filing. It isn't one: Waymo filed it with severity "Unknown", and the page counts it as serious from the police General Offense Report quoted in Waymo's release notes (the other driver "was treated at a hospital for injuries described as life threatening"), while Waymo waits for the police crash report. Until 2026-11-03 waymo-reconciliation.qual required the note to name 30270-8968, -10112, -15547 and -13817 in one span; the human's edit that day cut the IDs from the note, and no qual checks its wording.
  const waySsiNote = `The serious-injury+ ratio is far from 1 because, for one thing, the page counts the severity alleged in the SGO filing, while Waymo counts police reports.`;
  sections.push(`
<h3>Waymo cross-check</h3>
<p>
Our full-history Waymo rates (${fmtCount(wayAll.length)} incidents over ${fmtMiles(wayVmtM.fiveDay * 1e6)} miles; SGO self-reported) vs Waymo's own published rates (surface-street only? location-weighted).
A ratio very different from 1 suggests a problem.
</p>
    <div class="table-wrap"><table id="sanity-waymo-check">
      <thead><tr>
        <th>Metric</th>
        <th>Ours (per M mi)</th>
        <th>Waymo published</th>
        <th>Ratio</th>
      </tr></thead>
      <tbody>${wayXRows.join("")}</tbody>
    </table></div>
<p><span>${escHtml(waySsiNote)}</span></p>`);

  // --- 10. Human benchmark derivations ---
  sections.push(renderHumanBenchmarkTable());

  // --- 11. Skeptical stress test of conclusions ---
  sections.push(renderStressTestTable(series));

  byId("sanity-checks").innerHTML = sections.join("");
}

// --- Floating tooltip (works on mobile tap + desktop hover) ---

function initTooltips() {
  const tip = document.createElement("div");
  tip.id = "chart-tip";
  tip.className = "chart-tip";
  document.body.appendChild(tip);

  let pinned = false; // true when user tapped/clicked to pin the tooltip
  let pinnedTarget = null; // the element the pinned tooltip belongs to
  // The target whose tip keyboard focus showed (null once a pointer shows a
  // tip, or focus leaves it): while focus is still on it, that tip follows it
  // when the page or a box scrolls (below). A redraw that removes the focused
  // target (a chart mark a width change redraws) drops focus to <body> with
  // no focusout in Firefox and WebKit, so the follow checks the focus itself:
  // until 2026-10-05 (reviewer) the next scroll moved the tip to the removed
  // target's corner, which reads (0, 0), the viewport's top-left corner.
  let focusTipTarget = null;

  function show(el, evt) {
    const text = el.getAttribute("data-tip");
    if (!text) return;
    focusTipTarget = null;
    tip.textContent = text;
    tip.style.display = "block";
    position(evt);
  }

  function position(evt) {
    // Position near the pointer/touch, clamped to viewport
    const x = evt.clientX || (evt.touches && evt.touches[0].clientX) || 0;
    const y = evt.clientY || (evt.touches && evt.touches[0].clientY) || 0;
    const pad = 12;
    // The tip's size is measured at the viewport's corner: where it stood,
    // near the right edge, the room left narrowed it, and the flip below
    // used that narrower width, so a flipped tip widened over its own target
    // once moved (found 2026-10-04 with audit #18).
    tip.style.left = "0px";
    tip.style.top = "0px";
    const rect = tip.getBoundingClientRect();
    let left = x + pad;
    let top = y + pad;
    if (left + rect.width > window.innerWidth - pad) {
      left = x - rect.width - pad;
    }
    if (top + rect.height > window.innerHeight - pad) {
      top = y - rect.height - pad;
    }
    tip.style.left = Math.max(pad, left) + "px";
    tip.style.top = Math.max(pad, top) + "px";
  }

  function hide() {
    if (!pinned) {
      tip.style.display = "none";
    }
  }

  function findTipTarget(el) {
    // Walk up from event target to find nearest [data-tip]
    while (el && el !== document.body) {
      if (el.getAttribute && el.getAttribute("data-tip")) return el;
      el = el.parentNode;
    }
    return null;
  }

  // Desktop hover
  // Each element gets its own enter and leave. Crossing a child such as a
  // fault swatch stays inside the cell that owns the tooltip.
  document.addEventListener("pointerenter", (evt) => {
    if (!pinned && evt.target.dataset?.tip) show(evt.target, evt);
  }, true);

  document.addEventListener("pointerleave", (evt) => {
    if (evt.target.dataset?.tip) hide();
  }, true);

  document.addEventListener("pointermove", (evt) => {
    if (pinned) return;
    if (tip.style.display === "block") position(evt);
  }, true);

  // Keyboard: a focused target shows its tip at its corner, as hover does,
  // and takes over from a pinned tip; leaving it hides the tip. Until
  // 2026-10-03 only pointer events opened a tooltip. Focus that a press of
  // the pointer gives a target (:focus-visible does not match it) is left to
  // the pointer's own handlers, or the tip would jump to the target's corner
  // between mousedown and click. The corner is read again in the next frame:
  // WebKit fires focusin before it scrolls the target into view (Chromium and
  // Firefox after), so the first tip shown in each region of the page sat
  // where its target had been before the scroll, off-screen (until
  // 2026-10-04, audit #18). And WebKit may scroll the target into view only
  // after that frame: the tip then stayed where the target had been, which
  // happened for 0-1 of 210 targets in about half the WebKit runs of
  // tooltip-focus-position.qual, and for 3-6 in every run once the incident
  // box was laid out only near the screen (style.css .table-scroll, 2026-10-05,
  // audit #25), which gives WebKit more frames to schedule around the scroll.
  // So the tip also follows its target on every scroll while focus keeps it.
  const corner = el => { const r = el.getBoundingClientRect(); return {clientX: r.right, clientY: r.bottom}; };
  document.addEventListener("focusin", (evt) => {
    const target = findTipTarget(evt.target);
    if (!target || !target.matches(":focus-visible")) return;
    pinned = false;
    pinnedTarget = null;
    show(target, corner(target));
    focusTipTarget = target;
    requestAnimationFrame(() => position(corner(target)));
  });
  document.addEventListener("scroll", () => {
    if (focusTipTarget === document.activeElement) position(corner(focusTipTarget));
  }, {capture: true, passive: true});

  document.addEventListener("focusout", (evt) => {
    if (findTipTarget(evt.target)) {
      focusTipTarget = null;
      hide();
    }
  });

  // Escape dismisses the tooltip, whether hovered, focused or pinned, without
  // moving the pointer (WCAG 1.4.13).
  document.addEventListener("keydown", (evt) => {
    if (evt.key !== "Escape") return;
    pinned = false;
    pinnedTarget = null;
    focusTipTarget = null;
    tip.style.display = "none";
  });

  // Click/tap to pin tooltip (mobile-friendly)
  document.addEventListener("click", (evt) => {
    const target = findTipTarget(evt.target);
    if (target) {
      if (pinned && tip.style.display === "block" && target === pinnedTarget) {
        // Tapping the pinned element again dismisses; tapping another
        // data-tip element re-pins on it (one tap per bar on mobile).
        pinned = false;
        pinnedTarget = null;
        focusTipTarget = null;
        tip.style.display = "none";
      } else {
        pinned = true;
        pinnedTarget = target;
        show(target, evt);
      }
    } else {
      // Clicked elsewhere — dismiss pinned tooltip
      pinned = false;
      focusTipTarget = null;
      tip.style.display = "none";
    }
  }, true);

  // WebKit (iPhone Safari) turns a tap into a click only on nodes it deems
  // clickable: ones with their own click/mouse listeners, links, controls.
  // The delegated listener above never saw a tap on a chart dot or a card's
  // "[?]" hint (and the hint's tap was retargeted to the neighbouring source
  // link), so every tooltip target carries a no-op click listener of its own.
  // Renders replace innerHTML, so a MutationObserver re-arms after each one;
  // addEventListener de-duplicates the same listener, so re-arming is a no-op.
  armTipTargets(document);
  new MutationObserver(() => armTipTargets(document)).observe(document.body, { childList: true, subtree: true });
  // The same heuristic swallowed a tap on a paragraph, a table cell or a
  // chart's empty plot, so a pinned tooltip could not be dismissed on an
  // iPhone and stayed on screen while scrolling (until 2026-10-03). A no-op
  // listener on body makes every tap a click the dismissal above sees.
  document.body.addEventListener("click", tipTapNoop);
}

function tipTapNoop() {}
function armTipTargets(root) {
  for (const el of root.querySelectorAll("[data-tip]")) el.addEventListener("click", tipTapNoop);
}

// --- Prediction markets (Polymarket + Manifold) ---

let predmarketsAgeTimer = null;
// What the market panel draws now: its Polymarket and Manifold entries (each
// marked live or not) and the time their odds date from, the age's origin.
// renderPredmarketsPanel records it; a refresh starts from it.
let predmarketsShown = null;
// A market fetch that has not answered in this long fails (AbortSignal.timeout).
const PREDMARKET_FETCH_TIMEOUT_MS = 10000;

function polymarketUrl(slug) {
  return "https://polymarket.com/event/" + slug;
}

const hasMarketLabel = text => typeof text === "string" && text.trim() !== "";

function oddsClass(p) {
  return p >= 0.6 ? "high" : p >= 0.3 ? "mid" : "low";
}

function fmtPct(p) { return Math.round(p * 100) + "%"; }

// A market's volume as a number: a Polymarket sub-market's comes as a
// string ("17475.932927"), an event's and a Manifold market's as a number.
// Anti-Postel: a missing or unparseable one fails the fetch that brought it
// (so the card stays grayed on the odds it had) and the render, as a missing
// probability or price does; until 2026-10-31 (2026-10-30 audit, CR-07) a
// fetch filled in 0, drawn "Ṁ0" or "$0" as a live, measured figure.
function marketVolume(v, details) {
  const n = parseFloat(v);
  assert(Number.isFinite(n) && n >= 0, "a market needs its volume, a number >= 0", {...details, volume: v});
  return n;
}

// Tier chosen on the ROUNDED value so 999,500 prints "$1.0M", not "$1000K".
function fmtVol(v) {
  return v >= 999500 ? "$" + (v / 1e6).toFixed(1) + "M"
       : v >= 999.5  ? "$" + Math.round(v / 1e3) + "K"
       :               "$" + Math.round(v);
}

// Format elapsed time as compact string like "2d5h3m" or "<1m".
// cls: fresh (<1h), stale (1h-7d), rotten (>7d).
function fmtAge(isoStr) {
  const ms = Date.now() - new Date(isoStr).getTime();
  const mins = Math.max(0, Math.floor(ms / 60000));
  if (mins < 1) return {text: "<1m", cls: "fresh"};
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const parts = [];
  if (d) parts.push(d + "d");
  if (h) parts.push(h + "h");
  if (m || parts.length === 0) parts.push(m + "m"); // drop zero components ("1h", "2d5h"); nonzero minutes always shown
  const text = parts.join("");
  const cls = mins < 60 ? "fresh" : mins <= 7 * 1440 ? "stale" : "rotten";
  return {text, cls};
}

function yesProbability(market) {
  const prices = JSON.parse(market.outcomePrices || "[]");
  const outcomes = JSON.parse(market.outcomes || "[]");
  let idx = outcomes.indexOf("Yes");
  if (idx < 0) idx = 0;
  // Anti-Postel: a missing or malformed live price must fail the refresh
  // (fetchOrKeep then keeps the snapshot and the age dot stays honest), not
  // render as a confident "0%" (which `|| 0` did until 2026-09-04).
  const p = parseFloat(prices[idx]);
  assert(Number.isFinite(p) && p >= 0 && p <= 1, "Polymarket outcomePrices unparseable",
    {question: market.question, outcomePrices: market.outcomePrices});
  return p;
}

// Manifold volume is play-money mana (Ṁ), not USD
function fmtMana(v) {
  return "Ṁ" + (v >= 999500 ? (v / 1e6).toFixed(1) + "M"
       : v >= 999.5  ? Math.round(v / 1e3) + "K"
       :               String(Math.round(v)));
}

// --- Market state (2026-10-03, audit #21, #85) ---
// A card's odds are a live price only while its market trades and this page
// load has fetched them. A market that has resolved (Manifold's resolution; a
// Polymarket sub-market whose UMA status reads "resolved") or stopped trading
// (its close time has passed, or Polymarket has closed it) is grayed and
// labelled; so is every card still showing the snapshot's odds, because its
// fetch failed or has not finished. Until 2026-10-03 neither fetcher read any
// of that state, so a market that resolved YES on 2026-07-10 kept showing its
// last price, 94%, as live odds under a fresh green dot, and a failed fetch
// left snapshot odds looking live. The snapshot carries the same state fields
// as the live fetch (data/refresh-predmarkets.mjs writes them), so one render
// path serves both, and a snapshot painted after a market's close time already
// shows it closed. A Manifold market resolved as a whole (one winning answer
// of a sum-to-one market) leaves its answers' own resolutions empty, so its
// cards read closed rather than naming the winner.

// Label heads the outcome a market,
// or one answer of a multi-answer market, resolved to, as in "resolved: YES".
const RESOLVED_LABEL = "resolved:";
// Label marks a market whose trading has
// stopped (its close time has passed, or Polymarket closed it) but which has
// not resolved yet.
const CLOSED_LABEL = "closed";
// Label for this outcome name: "canceled" (Manifold shows this
// resolution as N/A). It names the outcome of a market resolved CANCEL, i.e.
// voided, after RESOLVED_LABEL.
const CANCELLED_LABEL = "canceled";

// How a card names a Manifold resolution (`text`) and the odds it shows
// (`settled`, from the probability it settled at and its last trade): YES
// and NO are the market's own outcome names and settle at 1 and 0; MKT
// settled at resolutionProbability (not the last price; asserted present,
// since fmtPct would print a missing one as "0%"); CANCEL voided the market,
// which settled at nothing, so it keeps its last trade. A resolved Polymarket
// sub-market prices its outcome at 1, so its card shows its settlement; until
// 2026-10-04 a resolved Manifold card kept its last trade instead ("resolved:
// YES" beside 94%, coloured by it; audit #52).
const MANIFOLD_RESOLUTIONS = {
  YES: {text: () => "YES", settled: () => 1},
  NO: {text: () => "NO", settled: () => 0},
  MKT: {
    text: settled => {
      assert(Number.isFinite(settled) && settled >= 0 && settled <= 1,
        "a Manifold MKT resolution needs the probability it settled at", {settled});
      return fmtPct(settled);
    },
    settled: settled => settled,
  },
  CANCEL: {text: () => CANCELLED_LABEL, settled: (_settled, last) => last},
};
// A Manifold market's or answer's state as its card shows it: the outcome
// it resolved to (null while open) and its odds (its last trade while open,
// what it settled at once resolved).
function manifoldResolution(o) {
  if (o.resolution === null) return {text: null, prob: o.prob};
  assert(o.resolution in MANIFOLD_RESOLUTIONS, "unknown Manifold resolution", {resolution: o.resolution});
  const r = MANIFOLD_RESOLUTIONS[o.resolution];
  return {text: r.text(o.resolutionProbability), prob: r.settled(o.resolutionProbability, o.prob)};
}
// The outcome a resolved Polymarket sub-market settled on, the one it prices
// at 1, or null until its UMA status reads "resolved".
function polymarketResolutionText(m) {
  if (m.umaResolutionStatus !== "resolved") return null;
  const prices = JSON.parse(m.outcomePrices).map(Number);
  assert(prices.filter(p => p === 1).length === 1, "a resolved Polymarket market prices exactly one outcome at 1",
    {question: m.question, outcomePrices: m.outcomePrices});
  const name = JSON.parse(m.outcomes)[prices.indexOf(1)];
  assert(typeof name === "string" && name !== "", "a resolved Polymarket market names the outcome it prices at 1",
    {question: m.question, outcomes: m.outcomes, outcomePrices: m.outcomePrices});
  return name;
}
// A row's state label: the resolved outcome after RESOLVED_LABEL, else
// CLOSED_LABEL once trading has stopped, else "" while it trades.
function marketStateLabel(resolution, closed) {
  return resolution !== null ? `${RESOLVED_LABEL} ${resolution}` : closed ? CLOSED_LABEL : "";
}
// A row is grayed when its odds are not a live price: not fetched this page
// load (`live` false: the snapshot's), or no longer trading (a state label).
function marketRowFaded(state, live) {
  assert(typeof state === "string" && typeof live === "boolean", "marketRowFaded: state must be a string, live a boolean", {state, live});
  return !live || state !== "";
}

// One market row: the question (or an outcome's label) linked to its market,
// its state label ("" while it trades; empty, the span takes no room), odds and
// volume. A state label holds API text (a Polymarket outcome name), so it is
// escaped like the question. The link carries `focusKey`, so keyboard focus on
// it survives the redraw each fetch's landing makes (rerenderKeepingFocus;
// until 2026-10-04 it fell to <body>, audit #17).
function renderMarketCard(question, url, prob, volText, state, faded, focusKey) {
  assert(typeof state === "string" && typeof faded === "boolean" && typeof focusKey === "string" && focusKey !== "",
    "renderMarketCard: state must be a string, faded a boolean, focusKey a name", {question, state, faded, focusKey});
  const card = document.createElement("div");
  card.className = "pm-card";
  card.classList.toggle("pm-faded", faded);
  card.innerHTML =
    `<span class="pm-card-question"><a href="${escAttr(url)}" data-focus-key="${escAttr(focusKey)}" ` +
    `target="_blank" rel="noopener">${escHtml(question)}</a><span class="pm-card-state">${escHtml(state)}</span></span>` +
    `<span class="pm-card-odds ${oddsClass(prob)}">${fmtPct(prob)}</span>` +
    `<span class="pm-card-vol">${volText}</span>`;
  return card;
}

// Append one market to the grid. A single-outcome market is one inline card; a
// multi-outcome market is a bold header card plus one subcard per outcome, in
// source order (chronological for the Manifold "what year" date markets). This
// is the one rendering path for every source — a Polymarket event's curated
// sub-markets and a Manifold market's binary/answers list both flow in as the
// `outcomes` list [{label, prob, volText?, resolution, closed}]; volText is the
// per-outcome volume (Polymarket sub-markets have their own; Manifold answers
// share the market's). The header carries the market's closed state (every
// outcome closed); each outcome row its own resolution. `key` names the
// market's links for rerenderKeepingFocus: the market's own link (its single
// row's or its header's) is `key`, outcome i's is `key-i`.
function appendMarketGroup(grid, title, url, volText, outcomes, live, key) {
  assert(outcomes.length > 0, "market group needs at least one outcome", {title});
  const row = (label, o, vol, focusKey) => {
    const state = marketStateLabel(o.resolution, o.closed);
    return renderMarketCard(label, url, o.prob, vol, state, marketRowFaded(state, live), focusKey);
  };
  if (outcomes.length === 1) {
    grid.appendChild(row(title, outcomes[0], volText, key));
    return;
  }
  const headerState = marketStateLabel(null, outcomes.every(o => o.closed));
  const header = document.createElement("div");
  header.className = "pm-card";
  header.classList.toggle("pm-faded", marketRowFaded(headerState, live));
  header.innerHTML =
    `<span class="pm-card-question"><a href="${escAttr(url)}" data-focus-key="${escAttr(key)}" ` +
    `target="_blank" rel="noopener"><b>${escHtml(title)}</b></a><span class="pm-card-state">${escHtml(headerState)}</span></span>` +
    `<span class="pm-card-vol">${volText}</span>`;
  grid.appendChild(header);
  outcomes.forEach((o, i) => {
    const card = row(o.label, o, o.volText || "", `${key}-${i}`);
    card.classList.add("pm-subcard");
    grid.appendChild(card);
  });
}

// A Polymarket sub-market has closed once Polymarket says so or its end date
// has passed.
function polymarketOutcomes(ev, now) {
  return ev.markets.map(m => {
    assert(typeof m.closed === "boolean" && !Number.isNaN(Date.parse(m.endDate)),
      "a Polymarket market needs closed and endDate", {question: m.question, closed: m.closed, endDate: m.endDate});
    return {
      label: m.question,
      prob: yesProbability(m),
      volText: fmtVol(marketVolume(m.volume, {question: m.question})),
      resolution: polymarketResolutionText(m),
      closed: m.closed || Date.parse(m.endDate) <= now,
    };
  });
}

// A Manifold market is either binary (one Yes probability) or multi-answer
// (an `answers` list of {label, prob, ...}, e.g. the "what year" DATE
// markets). Normalize both to the outcome list. The binary outcome's label is
// unused (the single-card path shows the question), so "Yes" is just
// self-documenting. A market (all its answers) has closed once its closeTime
// has passed; Manifold moves the closeTime of a market resolved early to the
// moment it resolved.
// Every outcome must carry its probability, a number in [0, 1]: a reply
// without one drew "NaN%" as a live price until 2026-10-04 (audit #30), and
// failing here fails that market's fetch (fetchManifoldMarket calls this).
function manifoldOutcomes(m, now) {
  assert(Number.isFinite(m.closeTime), "a Manifold market needs a closeTime", {slug: m.slug, closeTime: m.closeTime});
  const closed = m.closeTime <= now;
  return (m.answers || [{label: "Yes", prob: m.probability, resolution: m.resolution, resolutionProbability: m.resolutionProbability}])
    .map(o => {
      assert(Number.isFinite(o.prob) && o.prob >= 0 && o.prob <= 1,
        "a Manifold market or answer needs its probability, a number in [0, 1]", {slug: m.slug, label: o.label, prob: o.prob});
      const shown = manifoldResolution(o);
      return {label: o.label, prob: shown.prob, resolution: shown.text, closed};
    });
}

// Tooltip on the prediction markets' dot and age.
// The age is the time since these odds were fetched from the
// markets or, if any market's fetch failed, since the snapshot the page ships
// with (taken on the date shown); the dot is green while that is under an
// hour, amber under a week and red after; grayed odds are not live, they are
// the snapshot's because their fetch failed or has not finished; a grayed
// market marked closed or resolved no longer trades.
function predmarketStatusTip(snapshotDate) {
  assert(/^\d{4}-\d\d-\d\dT/.test(snapshotDate), "predmarketStatusTip: the snapshot date must be an ISO time", {snapshotDate});
  return `The age is the time since the market odds were fetched or, if fetching failed, since the last snapshot we have (${snapshotDate.slice(0, 10)}). `;
}

// Each entry carries `live`: whether this page load fetched it (true) or it is
// the snapshot's (false, grayed).
function renderPredmarketsPanel(config, manifold, isoDate) {
  const panel = byId("predmarket-panel");
  const grid = document.createElement("div");
  grid.className = "predmarket-grid";
  const now = Date.now();
  // Disabled entries never get here: snapshotMarkets drops them, and a
  // refresh fetches only what the panel drew (since 2026-10-04, audit #53;
  // until then this function skipped them itself).
  for (const e of [...config, ...manifold]) {
    assert(typeof e.live === "boolean", "a market entry must say whether it is live", {slug: e.slug, live: e.live});
    assert(e.enabled !== false, "a disabled market entry reached the market panel", {slug: e.slug});
  }

  for (const ev of config) {
    if (!(ev.markets || []).length) continue;
    appendMarketGroup(grid, ev.title, polymarketUrl(ev.slug),
      fmtVol(marketVolume(ev.volume, {slug: ev.slug})), polymarketOutcomes(ev, now), ev.live, `pm-${ev.slug}`);
  }

  for (const m of manifold) {
    appendMarketGroup(grid, m.question, m.url, fmtMana(marketVolume(m.volume, {slug: m.slug})), manifoldOutcomes(m, now), m.live, `pm-${m.slug}`);
  }

  panel.textContent = "";
  panel.appendChild(grid);

  const footer = document.createElement("div");
  footer.className = "pm-footer";

  // The dot and the age are one tooltip target, a Tab stop named, as every
  // HTML target is (htmlTipAttrs), by what it shows (the age, kept current as
  // it ticks) and its tip; until 2026-10-03 nothing on the page said what they
  // meant. The refresh's re-render replaces it, so it carries a
  // data-focus-key, as the refresh button does (rerenderKeepingFocus).
  const tip = predmarketStatusTip(PREDMARKET_SNAPSHOT_DATE);
  const status = document.createElement("span");
  status.className = "pm-status";
  status.setAttribute("data-tip", tip);
  status.setAttribute("tabindex", "0");
  status.setAttribute("role", "img");
  status.setAttribute("data-focus-key", "pm-status");
  const dot = document.createElement("span");
  dot.className = "pm-dot";
  const ageSpan = document.createElement("span");
  ageSpan.className = "pm-age";
  status.append(dot, ageSpan);
  function tickAge() {
    const {text, cls} = fmtAge(isoDate);
    ageSpan.textContent = text;
    status.setAttribute("aria-label", `${text} ${tip}`);
    dot.className = "pm-dot " + cls;
  }
  tickAge();
  if (predmarketsAgeTimer) clearInterval(predmarketsAgeTimer);
  predmarketsAgeTimer = setInterval(tickAge, 60000);

  const refreshBtn = document.createElement("button");
  refreshBtn.className = "pm-refresh";
  refreshBtn.title = "Refetch prediction market data";
  // Named by its purpose: the glyph alone was the accessible name ("↻").
  refreshBtn.setAttribute("aria-label", refreshBtn.title);
  refreshBtn.setAttribute("data-focus-key", "pm-refresh");
  refreshBtn.innerHTML = '<span aria-hidden="true">\u21bb</span>';
  refreshBtn.addEventListener("click", refreshPredmarkets);

  footer.append(status, refreshBtn);
  panel.appendChild(footer);
  // Recorded once drawn, so a render that throws (an entry the cards
  // cannot draw) leaves what the panel still shows (reviewer, 2026-10-04).
  predmarketsShown = {poly: config, manifold, isoDate};
}

// Fetch fresh data for a single slug, returning the event object with the
// same shape as our snapshot entries, state included (closed, endDate,
// umaResolutionStatus on each curated sub-market). (gamma-api serves
// access-control-allow-origin: * as of 2026-06, so no CORS proxy is needed;
// the third-party proxy this used to go through is dead.)
async function fetchPolymarketEvent(slug, templateEntry) {
  const apiUrl = "https://gamma-api.polymarket.com/events?slug=" +
    encodeURIComponent(slug);
  const resp = await fetch(apiUrl, {signal: AbortSignal.timeout(PREDMARKET_FETCH_TIMEOUT_MS)});
  assert(resp.ok, "Polymarket API request failed", {status: resp.status, slug});
  const events = await resp.json();
  assert(events.length > 0, "No events returned for slug", {slug});
  const ev = events[0];
  // The reply must identify the requested event and give it a title.
  assert(ev.slug === slug && hasMarketLabel(ev.title),
    "Polymarket: invalid event or title", 
    {slug, receivedSlug: ev.slug, title: ev.title});
  // Only keep sub-markets that are in the curated snapshot.
  const kept = new Set(templateEntry.markets.map(m => m.question));
  const freshMarkets = (ev.markets || [])
    .filter(m => kept.has(m.question))
    .map(m => {
      // Polymarket leaves umaResolutionStatus off a market until a resolution
      // is proposed; it reads null here.
      const uma = m.umaResolutionStatus ?? null;
      assert(typeof m.closed === "boolean" && !Number.isNaN(Date.parse(m.endDate)) &&
        (uma === null || typeof uma === "string"),
        "a Polymarket market needs closed, endDate and umaResolutionStatus",
        {slug, question: m.question, closed: m.closed, endDate: m.endDate, umaResolutionStatus: uma});
      marketVolume(m.volume, {slug, question: m.question});
      const fresh = {
        question: m.question,
        outcomes: m.outcomes,
        outcomePrices: m.outcomePrices,
        volume: m.volume,
        closed: m.closed,
        endDate: m.endDate,
        umaResolutionStatus: uma,
      };
      // A resolution the cards cannot name (e.g. a 50-50 one, no outcome at
      // 1), or a price that is not one (audit #30: outcomePrices "[]" threw
      // at render until 2026-10-04, leaving every card grayed and the button
      // busy), fails this market's fetch here, so it stays grayed on the
      // odds the panel drew, rather than failing the panel's render.
      polymarketResolutionText(fresh);
      yesProbability(fresh);
      return fresh;
    });
  // A curated sub-market whose question text no longer matches (creators can
  // edit it) must count as a refresh failure, not vanish from the grid with a
  // fresh green dot (which it did until 2026-09-04).
  assert(freshMarkets.length === templateEntry.markets.length,
    "Polymarket sub-market questions no longer match the curated snapshot",
    {slug, kept: [...kept], got: (ev.markets || []).map(m => m.question)});
  marketVolume(ev.volume, {slug});
  return {
    title: ev.title,
    slug: ev.slug,
    enabled: templateEntry.enabled,
    volume: ev.volume,
    markets: freshMarkets,
  };
}

// Fetch fresh data for a single Manifold market. Binary markets carry one Yes
// probability; multi-answer markets (e.g. the "what year" DATE markets) carry
// an answers list. The returned shape mirrors the snapshot entry, state
// included (closeTime, and resolution / resolutionProbability on a binary
// market and on each answer), so the render path (manifoldOutcomes) handles
// both without a special case. Manifold leaves the resolution fields off a
// market or answer until it resolves; they read null here.
async function fetchManifoldMarket(templateEntry) {
  const resp = await fetch("https://api.manifold.markets/v0/slug/" +
    encodeURIComponent(templateEntry.slug), {signal: AbortSignal.timeout(PREDMARKET_FETCH_TIMEOUT_MS)});
  assert(resp.ok, "Manifold API request failed",
    {status: resp.status, slug: templateEntry.slug});
  const m = await resp.json();
  const binary = m.outcomeType === "BINARY";
  assert(binary || Array.isArray(m.answers),
    "Manifold market must be binary or carry answers",
    {slug: templateEntry.slug, outcomeType: m.outcomeType});
  // The market needs question text and an HTTPS link on manifold.markets.
  assert(hasMarketLabel(m.question) && typeof m.url === "string" && m.url.startsWith("https://manifold.markets/"),
    "Manifold: invalid question or URL", 
    {slug: templateEntry.slug, question: m.question, url: m.url});
  // A market with multiple choices must supply at least one choice and label every choice.
  assert(binary || (m.answers.length > 0 && m.answers.every(a => hasMarketLabel(a.text))),
    "Manifold: multiple-choice market missing labels or something", 
    {slug: templateEntry.slug});
  assert(Number.isFinite(m.closeTime), "a Manifold market needs a closeTime",
    {slug: templateEntry.slug, closeTime: m.closeTime});
  marketVolume(m.volume, {slug: templateEntry.slug});
  const answers = binary ? undefined : m.answers
    .slice().sort((a, b) => a.index - b.index)
    .map(a => ({label: a.text, prob: a.probability,
      resolution: a.resolution ?? null, resolutionProbability: a.resolutionProbability ?? null}));
  const fresh = {
    question: m.question,
    slug: templateEntry.slug,
    url: m.url,
    enabled: templateEntry.enabled,
    closeTime: m.closeTime,
    probability: m.probability,
    resolution: binary ? m.resolution ?? null : undefined,
    resolutionProbability: binary ? m.resolutionProbability ?? null : undefined,
    answers,
    volume: m.volume,
  };
  // A resolution code the cards cannot name, or an outcome without its
  // probability (audit #30), fails this market's fetch here, so it stays
  // grayed on the odds the panel drew, rather than failing the panel's
  // render.
  manifoldOutcomes(fresh, Date.now());
  return fresh;
}

// The refresh button while a refresh runs: busy, but still focusable
// (disabling it dropped keyboard focus until 2026-10-03), and deaf to clicks
// until the panel's last redraw gives it a fresh button.
function markPredmarketsBusy() {
  const btn = byId("predmarket-panel").querySelector(".pm-refresh");
  assert(btn !== null, "refreshPredmarkets: the panel has no refresh button");
  btn.setAttribute("aria-disabled", "true");
  btn.removeEventListener("click", refreshPredmarkets);
  btn.firstElementChild.textContent = "\u231b";
}

// Every market is fetched at once (one after another, until 2026-10-03, the
// snapshot's odds stayed up ~1 s in Chromium and ~8.7 s in Firefox; audit
// #85), and the panel redraws as each fetch settles, the button busy until
// the last: until 2026-10-04 it drew once, after every fetch, and a fetch
// had no timeout, so one silent API kept every card grayed and the button
// busy until the browser gave up (audit #31). A fetched entry is live; a
// failed one, or one past PREDMARKET_FETCH_TIMEOUT_MS, keeps the entry the
// panel drew, grayed (its odds from this page load's last fetch, or the
// snapshot's), and the age stays theirs: until 2026-10-04 a failed fetch fell
// back to the snapshot's entry and the age to the snapshot's date, so odds
// fetched minutes earlier silently reverted (audit #53). The age advances
// only when every market refreshed, so the staleness dot stays honest.
async function refreshPredmarkets() {
  markPredmarketsBusy();
  const drawn = predmarketsShown;
  const poly = [...drawn.poly], manifold = [...drawn.manifold];
  let failures = 0;
  const draw = isoDate => rerenderKeepingFocus(() => renderPredmarketsPanel(poly, manifold, isoDate));
  const land = async (list, i, fetcher) => {
    try {
      list[i] = {...await fetcher(list[i]), live: true};
    } catch (err) {
      failures++;
      console.error("prediction market refresh failed", list[i].slug, err);
      list[i] = {...list[i], live: false};
    }
    draw(drawn.isoDate);
    markPredmarketsBusy();
  };
  await Promise.all([
    ...poly.map((_e, i) => land(poly, i, entry => fetchPolymarketEvent(entry.slug, entry))),
    ...manifold.map((_e, i) => land(manifold, i, fetchManifoldMarket)),
  ]);
  draw(failures === 0 ? new Date(Date.now()).toISOString() : drawn.isoDate);
}

// The checked-in snapshot's enabled entries as the panel draws them before
// (or without) a live fetch: not live, so grayed. Only these are drawn and
// fetched.
function snapshotMarkets(list) {
  return list.filter(e => e.enabled !== false).map(e => ({...e, live: false}));
}

function loadPredmarketData() {
  assert(Array.isArray(POLYMARKET_SNAPSHOT), "POLYMARKET_SNAPSHOT must be an array");
  assert(Array.isArray(MANIFOLD_SNAPSHOT), "MANIFOLD_SNAPSHOT must be an array");
  assert(typeof PREDMARKET_SNAPSHOT_DATE === "string",
    "PREDMARKET_SNAPSHOT_DATE must be a string");
  renderPredmarketsPanel(snapshotMarkets(POLYMARKET_SNAPSHOT), snapshotMarkets(MANIFOLD_SNAPSHOT), PREDMARKET_SNAPSHOT_DATE);
  // Snapshot renders instantly; live prices replace it without a click.
  void refreshPredmarkets();
}

// One incident record of data/incidents.js, counted or pending, checked as
// data/slurp.py writes it; <all> is every record of both arrays (a second
// AV's record names its report among them). Until 2026-11-21 these asserts
// stood in the init block, over INCIDENT_DATA alone.
const INCIDENT_DATE_RE = /^[A-Z]{3}-\d{4}$/;
function checkIncidentRecord(inc, all) {
  assert(inc !== null && typeof inc === "object", "incident must be an object");
  assert(typeof inc.helmer === "string", "incident missing helmer");
  assert(ADS_HELMERS.includes(inc.helmer),
    "inline incident data has unknown helmer", {helmer: inc.helmer});
  assert(Array.isArray(inc.series) && inc.series[0] === inc.helmer &&
    new Set(inc.series).size === inc.series.length && inc.series.every(s => ADS_SERIES.includes(s)),
    "incident series must start with its helmer and name distinct plotted lines",
    {reportId: inc.reportId, series: inc.series});
  assert(typeof inc.reportId === "string" && inc.reportId.length > 0,
    "incident missing reportId", {helmer: inc.helmer});
  // The incident browser builds a row's ids, the IDREFs pointing at them and
  // its narrative's data-focus-key from the report id (renderTable), so it
  // can hold no whitespace (an IDREF separator) and no quote or backslash
  // (rerenderKeepingFocus's attribute selector).
  assert(/^[^\s"'\\]+$/.test(inc.reportId),
    "incident reportId must hold no whitespace, quote or backslash", {reportId: inc.reportId});
  assert(typeof inc.date === "string" && INCIDENT_DATE_RE.test(inc.date),
    "incident date must match MMM-YYYY format", {reportId: inc.reportId, date: inc.date});
  assert(inc.speed === null || (typeof inc.speed === "number" && Number.isFinite(inc.speed) && inc.speed >= 0),
    "incident speed must be null or non-negative number", {reportId: inc.reportId, speed: inc.speed});
  assert(typeof inc.road === "string" && inc.road.length > 0,
    "incident missing road type", {reportId: inc.reportId, road: inc.road});
  // Every record's Roadway Type has its class, road or parking facility, in
  // the reviewed table data/slurp.py writes into data/incidents.js
  // (ROADWAY_CLASS; slurp stops on a type the table lacks): the
  // nonstationary non-parking-lot metric counts by it (monthSeriesData).
  assert(ROADWAY_CLASS[inc.road] === "road" || ROADWAY_CLASS[inc.road] === "parking",
    "incident road type has no class in ROADWAY_CLASS (data/slurp.py)", {reportId: inc.reportId, road: inc.road});
  assert(typeof inc.severity === "string" && inc.severity.length > 0,
    "incident missing severity", {reportId: inc.reportId});
  assert(SEVERITY_INFO[inc.severity] !== undefined,
    "incident severity is not classified in SEVERITY_INFO — it would be " +
    "silently dropped from the injury/hospitalization/serious-injury metrics",
    {reportId: inc.reportId, severity: inc.severity});
  assert(inc.fault === null || typeof inc.fault === "object",
    "incident fault must be null or object", {reportId: inc.reportId});
  assert(typeof inc.vehiclesInvolved === "number" && inc.vehiclesInvolved >= 1,
    "incident vehiclesInvolved must be >= 1", {reportId: inc.reportId});
  // Blank where the record's source gives none (a preprint); the Reporting
  // threshold table counts a blank or "Unknown" movement in a column of its
  // own (SV_MOVEMENT_UNKNOWN).
  assert(typeof inc.svMovement === "string",
    "incident svMovement must be a string", {reportId: inc.reportId, svMovement: inc.svMovement});
  assert(typeof inc.svHit === "string",
    "incident missing svHit", {reportId: inc.reportId});
  assert(typeof inc.cpHit === "string",
    "incident missing cpHit", {reportId: inc.reportId});
  // A second AV's record (data/slurp.py SECOND_INVOLVEMENTS) names the
  // report it shares; no other record has the field.
  assert(inc.secondOf === undefined ||
    (inc.secondOf !== inc.reportId && all.some(other => other.reportId === inc.secondOf)),
    "incident secondOf must name another incident's report", {reportId: inc.reportId, secondOf: inc.secondOf});
  // A preprint's record (data/slurp.py PREPRINT_LIST: a report its company
  // has published and NHTSA's files do not hold yet) says so with true; no
  // other record has the field.
  assert(inc.preprint === undefined || inc.preprint === true,
    "incident preprint must be true or absent", {reportId: inc.reportId, preprint: inc.preprint});
  // A narrative copy's record (data/slurp.py NARRATIVE_COPIES: a report filed
  // with another report's narrative) names that other report by its ID, which
  // may be a report the page does not hold; no other record has the field.
  assert(inc.narrativeOf === undefined ||
    (typeof inc.narrativeOf === "string" && inc.narrativeOf !== "" && inc.narrativeOf !== inc.reportId),
    "incident narrativeOf must be another report's ID or absent", {reportId: inc.reportId, narrativeOf: inc.narrativeOf});
  // A record whose severity police gave (data/slurp.py POLICE_SEVERITY) says
  // so with true; no other record has the field.
  assert(inc.policeSeverity === undefined || inc.policeSeverity === true,
    "incident policeSeverity must be true or absent", {reportId: inc.reportId, policeSeverity: inc.policeSeverity});
  if (inc.fault !== null) {
    const f = inc.fault.faultfrac;
    assert(typeof f === "number" && f >= 0 && f <= 1,
      "incident fault.faultfrac must be a number in [0, 1]",
      {reportId: inc.reportId, value: f});
    assert(typeof inc.fault.reasoning === "string",
      "incident fault.reasoning must be a string", {reportId: inc.reportId});
  }
  // The data marks no record pending: the page does, for the records of the
  // pending array (loadIncidents).
  assert(inc.pending === undefined, "an incident record must not carry a pending field", {reportId: inc.reportId});
}

// The page's incident records, from data/incidents.js's two arrays: the
// incidents the rates count (<counted>, INCIDENT_DATA) and the pending ones
// (<pending>, PENDING_INCIDENT_DATA: in NHTSA's file or on a company's list,
// their month not fully reported yet for their line), every record checked
// alike. The pending records are kept apart (pendingIncidents), each marked
// `pending: true` for the incident browser (RECORD_MARKS), and every
// record's fault judgment is read (faultData): the browser shows a pending
// row's as it shows any other's.
function loadIncidents(counted, pending) {
  assert(Array.isArray(counted), "INCIDENT_DATA must be an array");
  assert(counted.length > 0, "INCIDENT_DATA must not be empty");
  assert(Array.isArray(pending), "PENDING_INCIDENT_DATA must be an array");
  const all = [...counted, ...pending];
  for (const inc of all) checkIncidentRecord(inc, all);
  incidents = counted;
  pendingIncidents = pending.map(inc => ({...inc, pending: true}));
  faultData = buildFaultDataFromIncidents(all);
}

// --- Init ---

{
  // First, so every later failure shows (showPageError).
  window.addEventListener("error", e => showPageError(e.message));
  window.addEventListener("unhandledrejection", e => showPageError(String(e.reason)));
  loadIncidents(INCIDENT_DATA, PENDING_INCIDENT_DATA);
  vmtRows = parseVmtCsv(VMT_CSV_TEXT);
  ghostVmtRows = parseGhostVmtCsv(GHOST_VMT_CSV_TEXT);
  checkGhostVmtRows();
  checkPreSeriesOffsets();
  checkPendingIncidents();
  // Everything that is not a chart first (the URL state, the colophon, the
  // listeners, the markets), then the charts' column, then the views, which
  // build their non-chart parts before their charts (buildMonthlyViews), then
  // the growth charts, and last the assumptions list: a chart or an entry
  // that cannot draw leaves the rest of the page working. Until 2026-10-04
  // init measured the column and drew the charts first, so in a hidden iframe
  // or a ~130 px window the page stayed blank and dead (audit #32).
  loadUiStateFromLocation();
  const modifiedPart = NHTSA_MODIFIED_DATE
    ? ` NHTSA data last modified ${NHTSA_MODIFIED_DATE}.`
    : "";
  const throughPart = `<span class="ai-text">NHTSA report-receipt cutoff: ${NHTSA_DATA_THROUGH_DATE}.</span>`;
  // The preprints (PREPRINT_LABEL): incidents that come from a company's own
  // list and not from NHTSA's files, which the sentence before this one names
  // as the source.
  const preprintPart = `<span class="ai-text">Incidents not yet in NHTSA's data, taken from a company's own list of its reports: ${fmtCount(incidents.filter(r => r.preprint !== undefined).length)}.</span>`;
  byId("colophon").innerHTML =
    `Incident data fetched from NHTSA on ${NHTSA_FETCH_DATE}.${modifiedPart} ${throughPart} ${preprintPart} · ` +
    `<a href="https://github.com/dreeves/crashla">github.com/dreeves/crashla</a> · ` +
    `web design inspired by <a href="https://ncase.me">nicky case</a>`;
  initInputModality();
  initTooltips();
  initCollapsibles();
  initGrowthMetricToggle();
  loadPredmarketData();
  // A change of the column's width (a phone turned, a window resized or
  // zoomed, a hidden iframe shown) redraws the charts at the new width; a
  // resize that leaves it (a phone's toolbar hiding as the page scrolls)
  // redraws nothing. The redraw keeps focus on the growth radios it replaces
  // (until 2026-10-04 it dropped it to <body>; audit #65).
  window.addEventListener("resize", () => {
    const w = chartColumnWidth();
    if (w === chartViewW) return;
    chartViewW = w;
    rerenderKeepingFocus(() => {
      renderWindowedViews();
      byId("chart-fleet-timeseries").innerHTML = renderFleetTimeSeriesChart();
      byId("chart-fleet-forecast").innerHTML = renderFleetForecastChart();
    });
  });
  chartViewW = chartColumnWidth();
  // Every view is built in this task, on every load, so the page is whole
  // when the browser puts the reader in place, which Firefox and WebKit do
  // while the page loads and not after it: at a #sec-... fragment's section,
  // at a text fragment's (#:~:text=) words, or, on a reload or a return
  // through the history, where the reader was (load-order.qual,
  // fragment-landing.qual, scroll-restore.qual). On 2026-10-05 init built the
  // incident browser, the sanity section and the growth charts, about a third
  // of its work, in tasks after the first frame (audit #25), which painted
  // the first chart that much sooner; but in Firefox and WebKit the page then
  // grew under the browser's scroll and the reader landed up to ~29,000 px
  // off, and no script there can see a text fragment to build such a load at
  // once. Until 2026-10-05 this task took ~0.3 s on a desktop and ~1.3 s at
  // 4x CPU throttling (audit #25); it is ~15-20% shorter since the views
  // compute their summary rows once and stop the fault-flip search at printed
  // precision (audit #23). Going back in WebKit, the reader can be put in place
  // before this script runs, the data still on its way: until then index.html's
  // own script holds the page's last height (2026-12-25).
  buildMonthlyViews();
  byId("chart-fleet-timeseries").innerHTML = renderFleetTimeSeriesChart();
  byId("chart-fleet-forecast").innerHTML = renderFleetForecastChart();
  // The assumptions list (2026-11-20): static, so drawn once, here, after
  // every other view (still in this task, so it is there when the browser
  // puts the reader in place). An entry that no longer describes the data (a
  // stale one after a release: data/README.md, Each NHTSA release) stops its
  // render, which leaves the banner and an empty list and every other view
  // drawn (error-banner.qual). Until 2026-11-20 (review) it was drawn before
  // the views, and such an entry left the page with nothing but the banner.
  byId("assumptions-list").innerHTML = renderAssumptions();
}
