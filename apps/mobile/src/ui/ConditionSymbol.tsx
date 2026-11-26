import type { ConstraintKey, PreferenceKey } from '@modu/contracts';
import { View } from 'react-native';
import { Icon, type IconName } from './Icon.tsx';

export type ConditionKey = ConstraintKey | PreferenceKey;

export interface SymbolSpec {
  glyph: IconName;
  tone: string;
  /** 아래에 먼저 깔리는 두 번째 색(그늘의 바닥 그림자). */
  ground?: { glyph: IconName; tone: string };
}

/** 이동 조건 13가지의 심볼. 모양은 infra/scripts/assets/icon-glyphs.mts에서 그린다. */
export const CONDITION_SYMBOL: Readonly<Record<ConditionKey, SymbolSpec>> = {
  AVOID_STAIRS: { glyph: 'sym-stairs', tone: 'ink.900' },
  AVOID_STEEP_SLOPE: { glyph: 'sym-slope', tone: 'ink.900' },
  AVOID_KERB: { glyph: 'sym-kerb', tone: 'ink.900' },
  AVOID_NARROW: { glyph: 'sym-narrow', tone: 'ink.900' },
  HEAT_REFERENCE: { glyph: 'sym-heat', tone: 'brand.coral-deep' },
  PREFER_GREEN: { glyph: 'sym-green', tone: 'brand.green' },
  PREFER_SHADE: {
    glyph: 'sym-shade',
    tone: 'brand.green',
    ground: { glyph: 'sym-shade-ground', tone: 'brand.green-soft' },
  },
  PREFER_REST: { glyph: 'sym-rest', tone: 'brand.amber' },
  PREFER_REST_SPACING: { glyph: 'sym-rest-spacing', tone: 'brand.amber' },
  PREFER_TACTILE: { glyph: 'sym-tactile', tone: 'ink.900' },
  PREFER_GENTLE: { glyph: 'sym-gentle', tone: 'brand.navy' },
  PREFER_FEW_CROSSINGS: { glyph: 'sym-crossing', tone: 'ink.900' },
  PREFER_SMOOTH: { glyph: 'sym-smooth', tone: 'ink.900' },
};

/** 기본 경로 카드의 두 항목. */
export const SHORTEST_SYMBOL: SymbolSpec = { glyph: 'sym-shortest', tone: 'brand.navy' };
export const FASTEST_SYMBOL: SymbolSpec = { glyph: 'sym-fastest', tone: 'brand.navy' };

export function SymbolIcon({ symbol, size = 24 }: { symbol: SymbolSpec; size?: number }) {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      aria-hidden
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
    >
      {symbol.ground ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={symbol.ground.glyph} size={size} tone={symbol.ground.tone} />
          </View>
        </View>
      ) : null}
      <Icon name={symbol.glyph} size={size} tone={symbol.tone} />
    </View>
  );
}

export function ConditionSymbol({
  condition,
  size = 24,
}: {
  condition: ConditionKey;
  size?: number;
}) {
  return <SymbolIcon symbol={CONDITION_SYMBOL[condition]} size={size} />;
}
