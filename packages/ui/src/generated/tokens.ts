// 생성물 — packages/ui/tokens/*.json에서 `pnpm -F @modu/ui build`로 만든다. 손으로 고치지 않는다.
export const TOKENS = {
  "color": {
    "brand": {
      "sky": "#499FEF",
      "route": "#1B64DA",
      "route-ink": "#1650B4",
      "mint": "#72D7C2",
      "mint-deep": "#4FC3AB",
      "teal": "#0E7C6B",
      "teal-bg": "#E6F6F2",
      "coral": "#E8603C",
      "coral-bg": "#FDEFE9",
      "coral-deep": "#C2410C",
      "navy": "#23324A"
    },
    "ink": {
      "500": "#6B7684",
      "600": "#4E5968",
      "900": "#191F28",
      "inverse": "#FFFFFF"
    },
    "surface": {
      "bg": "#F5F6F8",
      "card": "#FFFFFF",
      "selected": "#EAF1FD",
      "sunken": "#EEF0F3",
      "chip": "#F2F4F6",
      "map-base": "#EDF1F5",
      "map-block": "#E0E7EF",
      "map-park": "#D8EFE6",
      "map-water": "#CBE3F6"
    },
    "line": {
      "default": "#D9DDE3",
      "card": "#E5E8EC",
      "divider": "#EEF0F3",
      "control": "#858D99",
      "grabber": "#C9CED6"
    },
    "route": {
      "verified": "#1B64DA",
      "alt": "#7D8794",
      "casing": "#FFFFFF",
      "me-halo": "#499FEF",
      "unverified-band": "#D3E2FA"
    },
    "status": {
      "danger": "#B42318",
      "danger-bg": "#FDECEC",
      "info-ink": "#23324A",
      "info-bg": "#EFF2F6"
    },
    "env": {
      "lst": [
        "#FFE8CC",
        "#FDBA74",
        "#F97316",
        "#C2410C",
        "#7C2D12"
      ],
      "ndvi": [
        "#E8F5E9",
        "#B7DFBD",
        "#7CC48A",
        "#3D9A55",
        "#1E6B37"
      ],
      "dem": [
        "#F2F3F5",
        "#D5D9DF",
        "#AAB1BB",
        "#7D8794",
        "#4E5968"
      ],
      "ndvi-dot": "#257046"
    },
    "vuln": {
      "VERY_HIGH": "#B42318",
      "HIGH": "#C2410C",
      "CAUTION": "#E2AE16",
      "CAUTION_casing": "#5C4A00",
      "GOOD": "#257046",
      "NO_DATA": "#6B7480"
    },
    "camera": {
      "chrome": "#18202B",
      "caption": "#C9D0D8"
    },
    "focus": {
      "ring": "#1B64DA"
    }
  },
  "type": {
    "family": "Pretendard",
    "hero": {
      "size": 56,
      "line": 62,
      "weight": 700,
      "tracking": -0.04
    },
    "tab-title": {
      "size": 32,
      "line": 40,
      "weight": 700
    },
    "title": {
      "size": 28,
      "line": 36,
      "weight": 700
    },
    "figure": {
      "size": 28,
      "line": 34,
      "weight": 700,
      "numeric": "tabular-nums"
    },
    "sheet-title": {
      "size": 22,
      "line": 30,
      "weight": 700
    },
    "headline": {
      "size": 17,
      "line": 24,
      "weight": 700
    },
    "body": {
      "size": 17,
      "line": 26,
      "weight": 400
    },
    "label": {
      "size": 15,
      "line": 22,
      "weight": 500
    },
    "caption": {
      "size": 13,
      "line": 18,
      "weight": 400,
      "min": true
    }
  },
  "space": {
    "1": 4,
    "2": 8,
    "3": 12,
    "4": 16,
    "5": 20,
    "6": 24,
    "8": 32
  },
  "radius": {
    "sheet": 28,
    "card": 20,
    "control": 16,
    "inner": 12,
    "pill": 999
  },
  "size": {
    "touch-min-android-dp": 48,
    "touch-min-ios-pt": 44,
    "touch-min-mm": 9,
    "primary-action": 56,
    "search-field": 56,
    "tab-bar": 64,
    "focus-ring": 3
  },
  "motion": {
    "duration": {
      "instant": 0,
      "fast": 120,
      "base": 200
    },
    "easing": {
      "standard": "cubic-bezier(0.2, 0, 0, 1)"
    }
  },
  "elevation": {
    "map-float": "0 1px 2px rgba(24,32,43,0.10), 0 6px 16px rgba(24,32,43,0.12)",
    "card": "0 1px 2px rgba(24,32,43,0.05), 0 8px 24px rgba(24,32,43,0.07)",
    "sheet": "0 -2px 6px rgba(24,32,43,0.06), 0 -10px 28px rgba(24,32,43,0.10)"
  },
  "mapLine": {
    "verified": {
      "casing": 12,
      "stroke": 7
    },
    "alternative": {
      "casing": 9,
      "stroke": 5,
      "color": "#8A94A3"
    },
    "blocked": {
      "casing": 9,
      "stroke": 4,
      "dash": [
        1,
        7
      ],
      "color": "#B42318",
      "marker": "그림 표지(hazard)"
    },
    "unverified": {
      "band": 7,
      "stroke": 4
    },
    "hot": {
      "casing": 8,
      "stroke": 4
    },
    "hazard": {
      "onRoute": 28,
      "nearby": 20,
      "mergeM": 40
    },
    "meBeam": {
      "size": 124,
      "alpha": 0.6
    }
  },
  "haptics": {
    "HAP-TURN-R": {
      "pattern": [
        0,
        80,
        170,
        80,
        170,
        80,
        170,
        80,
        170,
        80,
        170,
        80
      ],
      "repeat": 1
    },
    "HAP-TURN-L": {
      "pattern": [
        0,
        80,
        100,
        80,
        400,
        80,
        100,
        80,
        400,
        80,
        100,
        80
      ],
      "repeat": 1
    },
    "HAP-DONE": {
      "pattern": [
        0,
        80,
        120,
        80,
        120,
        600
      ],
      "repeat": 1
    },
    "HAP-WARN": {
      "pattern": [
        0,
        30,
        30,
        30,
        30,
        30,
        30,
        30,
        30,
        30,
        30,
        200
      ],
      "repeat": 3
    },
    "HAP-CROSSING": {
      "pattern": [
        0,
        600
      ],
      "repeat": 1
    },
    "HAP-BUS": {
      "pattern": [
        0,
        80,
        150,
        500
      ],
      "repeat": 1
    },
    "HAP-ALIGHT": {
      "pattern": [
        0,
        400,
        200,
        400,
        200,
        400
      ],
      "repeat": 1
    },
    "HAP-NEAR-50": {
      "pattern": [
        0,
        60,
        600,
        60
      ],
      "repeat": 1
    },
    "HAP-NEAR-30": {
      "pattern": [
        0,
        60,
        300,
        60,
        300,
        60
      ],
      "repeat": 1
    },
    "HAP-NEAR-10": {
      "pattern": [
        0,
        60,
        120,
        60,
        120,
        60,
        120,
        60
      ],
      "repeat": 1
    }
  },
  "textScale": {
    "multipliers": {
      "DEFAULT": 1,
      "LARGE": 1.2,
      "XLARGE": 1.4
    },
    "effective_max": {
      "body": 3,
      "heading": 2.6,
      "compact": 2.4
    },
    "min_max_font_multiplier": 1.6,
    "large_layout_threshold": 1.6,
    "icon_max_scale": 1.5
  },
  "colorHigh": {
    "ink.500": "#3D4450",
    "ink.600": "#262C35",
    "ink.900": "#05080C",
    "surface.bg": "#FFFFFF",
    "surface.sunken": "#E3E7EC",
    "surface.chip": "#E3E7EC",
    "surface.selected": "#DCE7FB",
    "line.default": "#5C6470",
    "line.card": "#5C6470",
    "line.divider": "#8A929D",
    "line.control": "#3D4450",
    "line.grabber": "#5C6470",
    "brand.route": "#0A44A8",
    "brand.route-ink": "#08378A",
    "brand.teal": "#065A4E",
    "brand.coral": "#B13A16",
    "brand.coral-deep": "#93300B",
    "status.danger": "#8C1A11",
    "status.info-ink": "#0F1A2B",
    "route.verified": "#0A44A8",
    "route.alt": "#4E5968",
    "focus.ring": "#05080C"
  }
} as const;
