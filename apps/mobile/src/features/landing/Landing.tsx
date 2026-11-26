import { t, type CopyKey } from '@modu/copy';
import { colorAt, elevation, radius, space } from '@modu/ui';
import { AppText, Button, useReduceMotion } from '@modu/ui/native';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Platform,
  ScrollView,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import BRAND_MARK from '../../../assets/images/brand-mark-hero.png';
import HERO_GLOW from '../../../assets/images/hero-glow.png';
import { announce, useScreenReaderEnabled } from '../../platform/a11y.ts';
import { BrandTile } from '../../ui/BrandTile.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { IconCell, IconLine } from '../../ui/Tile.tsx';
import { ErrorLine } from '../onboarding/Scaffold.tsx';
import { hasTripCoordinates, tripStore } from '../search/stores.ts';
import { settingsStore } from '../settings/index.ts';
import { LANDING_WIDE_MIN } from './layout.ts';

const PERMISSIONS: { icon: IconName; kw: CopyKey; speech: CopyKey; id: string }[] = [
  {
    id: 'location',
    icon: 'crosshairs-gps',
    kw: 'perm.location.kw',
    speech: 'perm.location.rationale',
  },
  { id: 'camera', icon: 'camera-outline', kw: 'perm.camera.kw', speech: 'perm.camera.rationale' },
  {
    id: 'notification',
    icon: 'bell-outline',
    kw: 'perm.notification.kw',
    speech: 'perm.notification.rationale',
  },
];

const LIMITS: { icon: IconName; tone?: string; kw: CopyKey; speech: CopyKey }[] = [
  {
    icon: 'check-decagram-outline',
    tone: 'brand.teal',
    kw: 'onb.start.verified_kw',
    speech: 'disclaimer.verified_only',
  },
  { icon: 'eye-outline', kw: 'onb.start.obstacle_kw', speech: 'disclaimer.no_realtime_obstacle' },
  { icon: 'satellite-variant', kw: 'onb.start.env_kw', speech: 'disclaimer.env_reference' },
];

const WHO: CopyKey[] = [
  'landing.hero.who.1',
  'landing.hero.who.2',
  'landing.hero.who.3',
  'landing.hero.who.4',
  'landing.hero.who.all',
];
const RIBBON = ['brand.sky', 'brand.mint-deep', 'brand.mint'] as const;
const T = { first: 900, gap: 650, logo: 560, ribbon: 380, settle: 500 };
const MARK_ASPECT = 640 / 442;
const WEB_WHO_GRID = { display: 'grid' } as unknown as ViewStyle;
const WEB_WHO_CELL = { gridArea: '1 / 1' } as unknown as ViewStyle;
const WEB_WHO_MEASURE = {
  gridArea: '1 / 1',
  visibility: 'hidden',
} as unknown as ViewStyle;

const PILLARS: {
  id: string;
  icon: IconName;
  tone: string;
  tint: string;
  title: CopyKey;
  body: CopyKey;
}[] = [
  {
    id: 'verified',
    icon: 'check-decagram',
    tone: 'brand.teal',
    tint: 'brand.teal-bg',
    title: 'landing.pillar.verified.title',
    body: 'landing.pillar.verified.body',
  },
  {
    id: 'bus',
    icon: 'bus-side',
    tone: 'brand.route',
    tint: 'surface.selected',
    title: 'landing.pillar.bus.title',
    body: 'landing.pillar.bus.body',
  },
  {
    id: 'together',
    icon: 'camera-plus-outline',
    tone: 'brand.coral-deep',
    tint: 'brand.coral-bg',
    title: 'landing.pillar.together.title',
    body: 'landing.pillar.together.body',
  },
];

const STEPS: { title: CopyKey; body: CopyKey; tone: string }[] = [
  { title: 'landing.how.1.title', body: 'landing.how.1.body', tone: 'brand.route' },
  { title: 'landing.how.2.title', body: 'landing.how.2.body', tone: 'brand.teal' },
  { title: 'landing.how.3.title', body: 'landing.how.3.body', tone: 'brand.coral-deep' },
];

const NAME: { id: string; glyph: CopyKey; title: CopyKey; body: CopyKey; color: string }[] = [
  {
    id: 'mo',
    glyph: 'landing.name.mo.glyph',
    title: 'landing.name.mo.title',
    body: 'landing.name.mo.body',
    color: 'brand.route',
  },
  {
    id: 'ui',
    glyph: 'landing.name.ui.glyph',
    title: 'landing.name.ui.title',
    body: 'landing.name.ui.body',
    color: 'brand.teal',
  },
  {
    id: 'gil',
    glyph: 'landing.name.gil.glyph',
    title: 'landing.name.gil.title',
    body: 'landing.name.gil.body',
    color: 'brand.coral-deep',
  },
];

const MAX_WIDTH = 1080;
const native = Platform.OS !== 'web';

const hidden = {
  accessible: false,
  importantForAccessibility: 'no-hide-descendants' as const,
  accessibilityElementsHidden: true,
  'aria-hidden': true,
};

export function heroSpeech(): string {
  const who = WHO.map((k) => t(k)).join(', ');
  return `${who} ${t('landing.hero.title').replace('\n', ' ')}`;
}

function Dot({
  size,
  color,
  ring = false,
  children,
}: {
  size: number;
  color: string;
  ring?: boolean;
  children?: ReactNode;
}) {
  return (
    <View
      {...hidden}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: ring ? colorAt('surface.card') : colorAt(color),
        borderWidth: ring ? 2 : 0,
        borderColor: colorAt(color),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {children}
    </View>
  );
}

function Card({
  children,
  style,
  testID,
  label,
}: {
  children: ReactNode;
  style?: ViewStyle;
  testID?: string;
  label?: string;
}) {
  return (
    <View
      testID={testID}
      accessible={label !== undefined}
      accessibilityLabel={label}
      style={[
        {
          gap: space['3'],
          padding: space['5'],
          borderRadius: radius.card,
          borderWidth: 1,
          borderColor: colorAt('line.card'),
          backgroundColor: colorAt('surface.card'),
          boxShadow: elevation.card,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

function RibbonMark() {
  return (
    <View {...hidden} style={{ flexDirection: 'row', gap: 3 }}>
      {RIBBON.map((c) => (
        <View
          key={c}
          style={{ width: 10, height: 4, borderRadius: 2, backgroundColor: colorAt(c) }}
        />
      ))}
    </View>
  );
}

function SectionTitle({
  eyebrow,
  title,
  wide,
}: {
  eyebrow?: string;
  title: string;
  wide: boolean;
}) {
  return (
    <View style={{ gap: space['2'] }}>
      {eyebrow ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
          <RibbonMark />
          <AppText variant="label" weight={700} tone="brand.route-ink">
            {eyebrow}
          </AppText>
        </View>
      ) : null}
      <AppText variant={wide ? 'tab-title' : 'title'} accessibilityRole="header">
        {title}
      </AppText>
    </View>
  );
}

function Container({
  wide,
  children,
  style,
}: {
  wide: boolean;
  children: ReactNode;
  style?: ViewStyle;
}) {
  return (
    <View
      style={[
        {
          width: '100%',
          maxWidth: wide ? MAX_WIDTH : undefined,
          alignSelf: 'center',
          paddingHorizontal: wide ? space['8'] : space['5'],
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

function Hero({
  wide,
  titleRef,
  actions,
}: {
  wide: boolean;
  titleRef: React.RefObject<ComponentRef<typeof View> | null>;
  actions: ReactNode;
}) {
  const reduce = useReduceMotion();
  const { height: winH } = useWindowDimensions();
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  const [anim] = useState(() => ({
    logo: new Animated.Value(0),
    ribbon: RIBBON.map(() => new Animated.Value(0)),
    who: new Animated.Value(1),
  }));
  const still = reduce || done;

  useEffect(() => {
    if (reduce || done) return;
    let alive = true;
    let wordFade: Animated.CompositeAnimation | undefined;
    const intro = Animated.parallel([
      Animated.timing(anim.logo, {
        toValue: 1,
        duration: T.logo,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: native,
      }),
      Animated.sequence([
        Animated.delay(T.logo * 0.5),
        Animated.stagger(
          T.ribbon * 0.7,
          anim.ribbon.map((v) =>
            Animated.timing(v, {
              toValue: 1,
              duration: T.ribbon,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: native,
            }),
          ),
        ),
      ]),
    ]);
    intro.start();
    const timers = WHO.slice(1).map((_, i) =>
      setTimeout(
        () => {
          if (!alive) return;
          setStep(i + 1);
          wordFade?.stop();
          anim.who.setValue(0);
          wordFade = Animated.timing(anim.who, {
            toValue: 1,
            duration: 260,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: native,
          });
          wordFade.start();
        },
        T.first + i * T.gap,
      ),
    );
    const end = setTimeout(
      () => {
        if (alive) setDone(true);
      },
      T.first + (WHO.length - 2) * T.gap + T.settle,
    );
    return () => {
      alive = false;
      intro.stop();
      wordFade?.stop();
      timers.forEach(clearTimeout);
      clearTimeout(end);
    };
  }, [reduce, done, anim]);

  const whoIndex = still ? WHO.length - 1 : step;
  const whoVariant = wide ? 'hero' : 'tab-title';
  const minHeight = wide ? 600 : Math.max(520, Math.min(winH * 0.7, 640));
  const align = wide ? 'flex-start' : 'center';
  const textAlign = wide ? 'left' : 'center';
  const logoW = wide ? 380 : 128;
  const logoStyle = {
    width: logoW,
    height: Math.round(logoW / MARK_ASPECT),
    opacity: still ? 1 : anim.logo,
    transform: still
      ? []
      : [
          { translateY: anim.logo.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
          { scale: anim.logo.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
        ],
  };
  const logo = (
    <Animated.Image
      {...hidden}
      testID="landing-logo"
      source={BRAND_MARK}
      resizeMode="contain"
      style={logoStyle}
    />
  );

  return (
    <View
      testID="landing-hero"
      style={{
        minHeight,
        backgroundColor: colorAt('surface.card'),
        borderBottomLeftRadius: wide ? 0 : radius.sheet,
        borderBottomRightRadius: wide ? 0 : radius.sheet,
        overflow: 'hidden',
        justifyContent: 'center',
      }}
    >
      <Image
        {...hidden}
        testID="landing-glow"
        source={HERO_GLOW}
        resizeMode="stretch"
        style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }}
      />
      {done ? <View testID="landing-hero-done" {...hidden} /> : null}
      <Container
        wide={wide}
        style={{
          paddingTop: wide ? space['8'] * 2 : space['8'],
          paddingBottom: wide ? space['8'] * 2 : space['8'] + space['4'],
        }}
      >
        <View
          style={{
            flexDirection: wide ? 'row' : 'column',
            alignItems: 'center',
            gap: wide ? space['8'] : space['5'],
          }}
        >
          {wide ? null : logo}
          <View style={{ flex: wide ? 1 : undefined, alignItems: align, gap: space['4'] }}>
            <View style={{ alignItems: align, gap: space['2'] }}>
              <AppText variant={wide ? 'title' : 'sheet-title'} style={{ textAlign }}>
                {t('app.name')}
              </AppText>
              <View
                style={{
                  paddingHorizontal: space['3'],
                  paddingVertical: space['1'],
                  borderRadius: radius.pill,
                  backgroundColor: colorAt('surface.selected'),
                }}
              >
                <AppText variant="label" weight={700} tone="brand.route-ink">
                  {t('landing.brand_tag')}
                </AppText>
              </View>
            </View>
            <View
              ref={titleRef}
              testID="landing-title"
              accessible
              accessibilityRole="header"
              accessibilityLabel={heroSpeech()}
              style={{ gap: space['1'], alignItems: align }}
            >
              <View {...hidden} style={{ alignSelf: align, alignItems: align }}>
                <View style={!native ? WEB_WHO_GRID : undefined}>
                  {!native
                    ? WHO.map((phrase) => (
                        <AppText key={phrase} variant={whoVariant} style={WEB_WHO_MEASURE}>
                          {t(phrase)}
                        </AppText>
                      ))
                    : null}
                  <Animated.View
                    style={[
                      !native && WEB_WHO_CELL,
                      {
                        opacity: still ? 1 : anim.who,
                        transform: still
                          ? []
                          : [
                              {
                                translateY: anim.who.interpolate({
                                  inputRange: [0, 1],
                                  outputRange: [8, 0],
                                }),
                              },
                            ],
                      },
                    ]}
                  >
                    <AppText
                      testID="landing-who"
                      variant={whoVariant}
                      tone="brand.route-ink"
                      style={{ textAlign }}
                    >
                      {t(WHO[whoIndex]!)}
                    </AppText>
                  </Animated.View>
                </View>
                <View
                  testID="landing-ribbon"
                  style={{ flexDirection: 'row', gap: 4, marginTop: space['1'], width: '100%' }}
                >
                  {RIBBON.map((c, k) => (
                    <Animated.View
                      key={c}
                      testID={`landing-ribbon-${k}`}
                      style={{
                        flex: 1,
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: colorAt(c),
                        transformOrigin: 'left center',
                        transform: [{ scaleX: still ? 1 : anim.ribbon[k]! }],
                      }}
                    />
                  ))}
                </View>
              </View>
              <AppText variant={wide ? 'hero' : 'tab-title'} style={{ textAlign }}>
                {t('landing.hero.title')}
              </AppText>
            </View>
            <AppText tone="ink.600" style={{ maxWidth: 520, textAlign }}>
              {t('landing.hero.sub')}
            </AppText>
            {actions ? <View style={{ marginTop: space['3'] }}>{actions}</View> : null}
          </View>
          {wide ? (
            <View style={{ flex: 0.9, alignItems: 'center', justifyContent: 'center' }}>
              {logo}
            </View>
          ) : null}
        </View>
      </Container>
    </View>
  );
}

export function Landing({ mode = 'start' }: { mode?: 'start' | 'about' }) {
  const { width } = useWindowDimensions();
  const wide = Platform.OS === 'web' && width >= LANDING_WIDE_MIN;
  const screenReaderOn = useScreenReaderEnabled();
  const titleRef = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  }, []);

  const begin = () => router.push('/onboarding/accessibility');
  const [saveError, setSaveError] = useState(false);
  const quickStart = async () => {
    try {
      settingsStore.ensureDraft(screenReaderOn === true);
      const next = settingsStore.update((s) => ({ ...s, onboarding_done: true }));
      await settingsStore.persist(next);
      setSaveError(false);
      announce(t('onb.saved'));
      router.replace(hasTripCoordinates(tripStore.getState().destination) ? '/routes' : '/map');
    } catch {
      setSaveError(true);
    }
  };
  const close = () => (router.canGoBack() ? router.back() : router.replace('/settings'));

  const actions = (place: 'hero' | 'footer' | 'end') => {
    const row = place !== 'footer';
    const id = (base: string) => (place === 'end' ? `${base}-end` : base);
    if (mode === 'about')
      return (
        <View style={row ? { alignSelf: 'flex-start', minWidth: 200 } : undefined}>
          <Button
            testID={id('landing-close')}
            variant="primary"
            label={t('landing.close')}
            onPress={close}
          />
        </View>
      );
    return (
      <View
        style={
          row
            ? { gap: space['3'], flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }
            : { gap: space['3'] }
        }
      >
        <View style={row ? { minWidth: 200 } : undefined}>
          <Button testID={id('next')} variant="primary" label={t('onb.begin')} onPress={begin} />
        </View>
        <View style={row ? { minWidth: 240 } : undefined}>
          <Button
            testID={id('quick-start')}
            variant="secondary"
            label={t('landing.quick_start')}
            onPress={() => void quickStart()}
          />
        </View>
      </View>
    );
  };

  const DOT_NAME = 64;
  const vision = (
    <Container
      wide={wide}
      style={{ paddingVertical: wide ? space['8'] * 2 : space['8'], gap: space['6'] }}
    >
      <View testID="landing-vision" style={{ maxWidth: 760 }}>
        <SectionTitle
          wide={wide}
          eyebrow={t('landing.vision.eyebrow')}
          title={t('landing.vision.title')}
        />
      </View>
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? space['6'] : space['5'] }}>
        <View
          {...hidden}
          style={
            wide
              ? {
                  position: 'absolute',
                  left: DOT_NAME / 2,
                  right: 0,
                  top: DOT_NAME / 2 - 1,
                  height: 2,
                  backgroundColor: colorAt('line.default'),
                }
              : {
                  position: 'absolute',
                  top: DOT_NAME / 2,
                  bottom: DOT_NAME / 2,
                  left: DOT_NAME / 2 - 1,
                  width: 2,
                  backgroundColor: colorAt('line.default'),
                }
          }
        />
        {NAME.map((n) => (
          <View
            key={n.id}
            testID={`landing-name-${n.id}`}
            accessible
            accessibilityLabel={`${t(n.glyph)}, ${t(n.title)}. ${t(n.body)}`}
            style={{
              flex: wide ? 1 : undefined,
              flexDirection: wide ? 'column' : 'row',
              alignItems: wide ? 'flex-start' : 'center',
              gap: space['4'],
            }}
          >
            <Dot size={DOT_NAME} color={n.color}>
              <AppText variant="sheet-title" tone="ink.inverse">
                {t(n.glyph)}
              </AppText>
            </Dot>
            <View style={{ flex: wide ? undefined : 1, gap: space['1'] }}>
              <AppText variant="headline">{t(n.title)}</AppText>
              <AppText tone="ink.600">{t(n.body)}</AppText>
            </View>
          </View>
        ))}
      </View>
    </Container>
  );

  const pillars = (
    <Container wide={wide} style={{ gap: space['5'] }}>
      <SectionTitle wide={wide} title={t('landing.pillars.title')} />
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: space['4'] }}>
        {PILLARS.map((p) => (
          <Card
            key={p.id}
            testID={`landing-pillar-${p.id}`}
            label={`${t(p.title)}. ${t(p.body)}`}
            style={wide ? { flex: 1 } : undefined}
          >
            <Dot size={48} color={p.tint}>
              <Icon name={p.icon} size={24} tone={p.tone} />
            </Dot>
            <AppText variant="sheet-title">{t(p.title)}</AppText>
            <AppText tone="ink.600">{t(p.body)}</AppText>
          </Card>
        ))}
      </View>
    </Container>
  );

  const DOT_STEP = 44;
  const how = (
    <Container wide={wide} style={{ gap: space['5'], paddingTop: space['8'] * (wide ? 2 : 1) }}>
      <SectionTitle wide={wide} title={t('landing.how.title')} />
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: space['5'] }}>
        <View
          {...hidden}
          style={
            wide
              ? {
                  position: 'absolute',
                  left: DOT_STEP / 2,
                  right: 0,
                  top: DOT_STEP / 2 - 1,
                  height: 2,
                  backgroundColor: colorAt('line.default'),
                }
              : {
                  position: 'absolute',
                  top: DOT_STEP / 2,
                  bottom: DOT_STEP / 2,
                  left: DOT_STEP / 2 - 1,
                  width: 2,
                  backgroundColor: colorAt('line.default'),
                }
          }
        />
        {STEPS.map((s, i) => (
          <View
            key={s.title}
            accessible
            accessibilityLabel={`${t('landing.step', { n: i + 1 })}, ${t(s.title)}. ${t(s.body)}`}
            style={{
              flex: wide ? 1 : undefined,
              flexDirection: wide ? 'column' : 'row',
              gap: space['4'],
            }}
          >
            <Dot size={DOT_STEP} color={s.tone} ring>
              <AppText variant="headline" tone={s.tone}>
                {String(i + 1)}
              </AppText>
            </Dot>
            <View style={{ flex: wide ? undefined : 1, gap: space['1'] }}>
              <AppText variant="headline">{t(s.title)}</AppText>
              <AppText tone="ink.600">{t(s.body)}</AppText>
            </View>
          </View>
        ))}
      </View>
    </Container>
  );

  const closing = (
    <Container wide={wide} style={{ paddingTop: space['8'] }}>
      <Card
        testID="landing-closing"
        label={`${t('landing.closing.title').replace('\n', ' ')}. ${t('landing.closing.sub')}`}
        style={{
          backgroundColor: colorAt('brand.route'),
          borderColor: colorAt('brand.route'),
          padding: wide ? space['8'] : space['6'],
        }}
      >
        <BrandTile size={52} />
        <AppText variant={wide ? 'title' : 'sheet-title'} tone="ink.inverse">
          {t('landing.closing.title')}
        </AppText>
        <AppText tone="ink.inverse">{t('landing.closing.sub')}</AppText>
      </Card>
    </Container>
  );

  const notices = (
    <Container
      wide={wide}
      style={{
        paddingTop: space['8'],
        flexDirection: wide ? 'row' : 'column',
        gap: wide ? space['8'] : space['6'],
      }}
    >
      <View style={{ flex: wide ? 1 : undefined, gap: space['3'] }}>
        <AppText variant="headline" accessibilityRole="header">
          {t('onb.start.limits')}
        </AppText>
        <View style={{ gap: space['2'] }}>
          {LIMITS.map((l) => (
            <IconLine
              key={l.kw}
              icon={l.icon}
              iconTone={l.tone}
              label={t(l.kw)}
              speech={t(l.speech)}
            />
          ))}
          <IconLine
            testID="privacy"
            icon="shield-lock-outline"
            iconTone="brand.teal"
            label={t('onb.start.privacy_kw')}
            speech={t('onb.start.privacy')}
          />
        </View>
      </View>
      {mode === 'start' ? (
        <View style={{ flex: wide ? 1 : undefined, gap: space['3'] }}>
          <AppText variant="headline" accessibilityRole="header">
            {t('onb.start.title')}
          </AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}>
            {PERMISSIONS.map((p) => (
              <IconCell
                key={p.id}
                testID={`perm-${p.id}`}
                icon={p.icon}
                label={t(p.kw)}
                speech={t(p.speech)}
              />
            ))}
          </View>
        </View>
      ) : null}
    </Container>
  );

  return (
    <SafeAreaView
      edges={wide ? [] : ['top', 'bottom']}
      style={{ flex: 1, backgroundColor: colorAt('surface.bg') }}
    >
      <ScrollView
        testID="landing"
        style={{ backgroundColor: colorAt('surface.bg') }}
        contentContainerStyle={{ paddingBottom: space['8'] * 2 }}
      >
        <Hero wide={wide} titleRef={titleRef} actions={wide ? actions('hero') : null} />
        {vision}
        {pillars}
        {how}
        {closing}
        {notices}
        {wide ? (
          <Container wide style={{ paddingTop: space['8'] * 2, gap: space['3'] }}>
            {saveError ? <ErrorLine text={t('onb.save_failed')} /> : null}
            {actions('end')}
          </Container>
        ) : null}
      </ScrollView>
      {wide ? null : (
        <View
          style={{
            paddingHorizontal: space['5'],
            paddingVertical: space['4'],
            gap: space['2'],
            borderTopWidth: 1,
            borderTopColor: colorAt('line.divider'),
            backgroundColor: colorAt('surface.card'),
            boxShadow: elevation.sheet,
          }}
        >
          {saveError ? <ErrorLine text={t('onb.save_failed')} /> : null}
          {actions('footer')}
        </View>
      )}
    </SafeAreaView>
  );
}
