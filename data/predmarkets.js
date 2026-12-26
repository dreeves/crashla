const PREDMARKET_SNAPSHOT_DATE = "2026-12-24T10:51:25Z";
// [SNAPSHOT VINTAGE] This checked-in snapshot is frozen at the date above and
// applies to both POLYMARKET_SNAPSHOT and MANIFOLD_SNAPSHOT; the page renders
// it instantly, then auto-refetches live prices on load (and via the refresh
// button; never persisted). To update the snapshot run
//   node data/refresh-predmarkets.mjs
// which refetches every slug's prices, volumes and state in place, bumps
// PREDMARKET_SNAPSHOT_DATE, and warns about any market that has closed,
// resolved, or resolved one of its answers — those are a human call: drop or
// disable (enabled: false) them. The state fields (Manifold closeTime,
// resolution, resolutionProbability; Polymarket closed, endDate,
// umaResolutionStatus) are the API's own, and the page grays a market once
// it has closed or resolved, as it grays odds it has not fetched live.
// To show/hide a market, set enabled to true/false.
// A multi-outcome market renders as a header card plus one subcard per outcome:
// a Polymarket event with several curated sub-markets, or a Manifold market with
// an `answers` list (non-binary outcomeType, e.g. the "what year" DATE markets).
// Single-outcome markets render as one inline card. Multi-ness is derived from
// the outcome count, so there is no separate flag.
const POLYMARKET_SNAPSHOT = [
  {
    "title": "Musk out as Tesla CEO before 2027?",
    "slug": "musk-out-as-tesla-ceo-before-2027",
    "enabled": true,
    "volume": 30327.667428,
    "markets": [
      {
        "question": "Musk out as Tesla CEO before 2027?",
        "outcomes": "[\"Yes\", \"No\"]",
        "outcomePrices": "[\"0.0055\", \"0.9945\"]",
        "volume": "30327.667428",
        "closed": false,
        "endDate": "2027-01-01T04:59:00Z",
        "umaResolutionStatus": null
      }
    ]
  }
];

const MANIFOLD_SNAPSHOT = [
  {
    "question": "Tesla has more fully autonomous rides than Waymo in 2026?",
    "slug": "tesla-serves-more-fully-autonomous",
    "url": "https://manifold.markets/JamesGrugett/tesla-serves-more-fully-autonomous",
    "enabled": true,
    "closeTime": 1798761540000,
    "probability": 0.010049189483525709,
    "resolution": null,
    "resolutionProbability": null,
    "volume": 1165274.1432510598
  },
  {
    "question": "Will we conclude Tesla launched level 4 robotaxis in summer 2025?",
    "slug": "will-tesla-count-as-a-waymo-competi",
    "url": "https://manifold.markets/dreev/will-tesla-count-as-a-waymo-competi",
    "enabled": true,
    "closeTime": 1798765140000,
    "probability": 0.3100274442499262,
    "resolution": null,
    "resolutionProbability": null,
    "volume": 113805.21412323054
  },
  {
    "question": "Waymo in Portland in 2026?",
    "slug": "waymo-in-portland-in-2026",
    "url": "https://manifold.markets/dreev/waymo-in-portland-in-2026",
    "enabled": true,
    "closeTime": 1798761540000,
    "probability": 0.010000000000000007,
    "resolution": null,
    "resolutionProbability": null,
    "volume": 4710.421494312028
  },
  {
    "question": "Will Tesla have more autonomous vehicles providing ridehailing than  Waymo on Jan 2nd 2027",
    "slug": "will-tesla-have-more-autonomous-veh",
    "url": "https://manifold.markets/NathanpmYoung/will-tesla-have-more-autonomous-veh",
    "enabled": true,
    "closeTime": 1798934340000,
    "probability": 0.01999999999999999,
    "resolution": null,
    "resolutionProbability": null,
    "volume": 86219.88092567456
  },
  {
    "question": "Waymo reaches 2 billion miles with three or fewer at-fault fatalities?",
    "slug": "waymo-reaches-2-billion-miles-with-y2yyN2C5Pz",
    "url": "https://manifold.markets/DavidFWatson/waymo-reaches-2-billion-miles-with-y2yyN2C5Pz",
    "enabled": true,
    "closeTime": 2209082880000,
    "probability": 0.8421779258292775,
    "resolution": null,
    "resolutionProbability": null,
    "volume": 5821.628031391437
  },
  {
    "question": "When will I first be able to read a book while driving a private car?",
    "slug": "when-will-i-be-able-to-read-a-book",
    "url": "https://manifold.markets/dreev/when-will-i-be-able-to-read-a-book",
    "enabled": true,
    "closeTime": 1924991940000,
    "answers": [
      {"label": "2025", "prob": 0.008241642193546839, "resolution": null, "resolutionProbability": null},
      {"label": "2026", "prob": 0.08576283379039741, "resolution": null, "resolutionProbability": null},
      {"label": "2027", "prob": 0.24498448772325795, "resolution": null, "resolutionProbability": null},
      {"label": "2028", "prob": 0.2634950326569675, "resolution": null, "resolutionProbability": null},
      {"label": "2029", "prob": 0.19199023092285905, "resolution": null, "resolutionProbability": null},
      {"label": "2030", "prob": 0.14527782290662203, "resolution": null, "resolutionProbability": null},
      {"label": "2031+", "prob": 0.06024794980634944, "resolution": null, "resolutionProbability": null}
    ],
    "volume": 7974.117150895998
  },
  {
    "question": "When will vision-only level 4 self-driving be widely deployed?",
    "slug": "when-will-visiononly-level-4-selfdr",
    "url": "https://manifold.markets/dreev/when-will-visiononly-level-4-selfdr",
    "enabled": true,
    "closeTime": 2019715140000,
    "answers": [
      {"label": "Before 2027", "prob": 0.06222782810745484, "resolution": null, "resolutionProbability": null},
      {"label": "Before 2028", "prob": 0.4964280121983124, "resolution": null, "resolutionProbability": null},
      {"label": "Before 2029", "prob": 0.5544804119168469, "resolution": null, "resolutionProbability": null},
      {"label": "Before 2030", "prob": 0.645704162976085, "resolution": null, "resolutionProbability": null},
      {"label": "Before 2031", "prob": 0.7318540603064516, "resolution": null, "resolutionProbability": null},
      {"label": "Before 2032", "prob": 0.7856865891149494, "resolution": null, "resolutionProbability": null},
      {"label": "Before 2033", "prob": 0.8211201638048946, "resolution": null, "resolutionProbability": null}
    ],
    "volume": 2149.949938331362
  },
  {
    "question": "Will Comma.ai let me read a book while driving before Tesla does?",
    "slug": "will-commaai-let-me-read-a-book-whi",
    "url": "https://manifold.markets/dreev/will-commaai-let-me-read-a-book-whi",
    "enabled": true,
    "closeTime": 4102473540000,
    "probability": 0.05995050683992138,
    "resolution": null,
    "resolutionProbability": null,
    "volume": 1811.2764766229511
  },
  {
    "question": "Will fully autonomous (level 5) self-driving cars be available in a major US city before 2030?",
    "slug": "will-fully-autonomous-level-5-selfd",
    "url": "https://manifold.markets/dreev/will-fully-autonomous-level-5-selfd",
    "enabled": true,
    "closeTime": 1893484740000,
    "probability": 0.7990058815464832,
    "resolution": null,
    "resolutionProbability": null,
    "volume": 23880.48970350034
  },
  {
    "question": "Millions of Teslas at level 3 autonomy in 2026?",
    "slug": "millions-of-teslas-at-level-3-auton",
    "url": "https://manifold.markets/dreev/millions-of-teslas-at-level-3-auton",
    "enabled": true,
    "closeTime": 1798761540000,
    "probability": 0.022748185282879307,
    "resolution": null,
    "resolutionProbability": null,
    "volume": 1063.559271377594
  },
  {
    "question": "Musk v Mosk: Is Tesla an Enron-style fraud?",
    "slug": "musk-v-mosk-is-tesla-an-enronstyle",
    "url": "https://manifold.markets/dreev/musk-v-mosk-is-tesla-an-enronstyle",
    "enabled": true,
    "closeTime": 1798790340000,
    "probability": 0.03632667283439861,
    "resolution": null,
    "resolutionProbability": null,
    "volume": 8029.706784886146
  }
];
