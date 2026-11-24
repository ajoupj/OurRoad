import { t, tSpeech } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { AppText, useIsLargeLayout, useTextScale } from '@modu/ui/native';
import { router } from 'expo-router';
import { useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { AccessibilityInfo, Alert, Platform, Pressable, View } from 'react-native';
import { Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { goToFavorite } from '../../src/features/map/home.tsx';
import {
  favoritesStore,
  useFavorites,
  type Favorite,
  type FavoriteLabel,
} from '../../src/features/search/stores.ts';
import { announce } from '../../src/platform/a11y.ts';
import { EmptyState } from '../../src/ui/EmptyState.tsx';
import { Icon, type IconName } from '../../src/ui/Icon.tsx';

const labelOf = (f: Favorite) =>
  f.label === 'CUSTOM' ? f.name : `${t(`fav.label.${f.label}`)}, ${f.name}`;

const SLOT_ICON: Record<'HOME' | 'WORK', IconName> = { HOME: 'home', WORK: 'briefcase' };

export default function FavoritesTab() {
  const { items } = useFavorites();
  const largeLayout = useIsLargeLayout();
  const stackActions = useTextScale() === 'XLARGE' || largeLayout;
  const [editing, setEditing] = useState(false);
  const addRef = useRef<ComponentRef<typeof Pressable>>(null);
  const custom = items.filter((f) => f.label === 'CUSTOM');

  const confirmRemove = (f: Favorite) => {
    Alert.alert(t('fav.remove_confirm', { name: labelOf(f) }), undefined, [
      { text: t('settings.cancel'), style: 'cancel' },
      {
        text: t('fav.remove'),
        style: 'destructive',
        onPress: () => {
          void favoritesStore.remove(f.id).then(() => {
            if (!favoritesStore.getState().items.length) {
              setEditing(false);
              if (Platform.OS === 'web' && addRef.current) {
                AccessibilityInfo.sendAccessibilityEvent(addRef.current, 'focus');
              }
            }
            announce(t('fav.removed'));
          });
        },
      },
    ]);
  };
  const add = (label?: FavoriteLabel) =>
    router.push(label ? `/search?field=favorite&label=${label}` : '/search?field=favorite');
  const a11yActions = (f: Favorite) => {
    const i = items.findIndex((x) => x.id === f.id);
    return {
      accessibilityActions: [
        ...(i > 0 ? [{ name: 'up', label: t('fav.move_up') }] : []),
        ...(i < items.length - 1 ? [{ name: 'down', label: t('fav.move_down') }] : []),
        { name: 'remove', label: t('fav.remove') },
      ],
      onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => {
        const a = e.nativeEvent.actionName;
        if (a === 'up') void favoritesStore.move(f.id, -1);
        if (a === 'down') void favoritesStore.move(f.id, 1);
        if (a === 'remove') confirmRemove(f);
      },
    };
  };

  return (
    <Scaffold surface="card" title={t('fav.title')} sub={t('fav.role')} subIcon="star-outline">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}>
        <Pill
          ref={addRef}
          testID="add-favorite"
          icon="plus"
          label={t('fav.add')}
          primary
          onPress={() => add(items.length ? undefined : 'HOME')}
        />
        {items.length > 0 ? (
          <Pill
            testID="favorites-edit"
            label={t(editing ? 'fav.edit_done' : 'fav.edit')}
            selected={editing}
            onPress={() => setEditing((v) => !v)}
          />
        ) : null}
      </View>
      {items.length === 0 ? (
        <EmptyState
          testID="favorites-empty"
          icon="star-plus-outline"
          title={t('fav.empty')}
          speech={tSpeech('fav.empty')}
        />
      ) : null}

      <Section title={t('fav.section.slots')} testID="fav-section-slots">
        {(['HOME', 'WORK'] as const).map((label) => {
          const f = items.find((x) => x.label === label);
          const name = t(`fav.label.${label}`);
          if (!f)
            return (
              <Pressable
                key={label}
                testID={`fav-slot-add-${label}`}
                accessibilityRole="button"
                accessibilityLabel={t('fav.slot_add', { label: name })}
                onPress={() => add(label)}
                style={({ pressed }) => ({
                  ...rowStyle(),
                  backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
                })}
              >
                <IconCircle icon={SLOT_ICON[label]} bg="surface.sunken" tone="ink.600" />
                <AppText weight={600} tone="ink.600" style={{ flex: 1 }}>
                  {t('fav.slot_add', { label: name })}
                </AppText>
                <Icon name="plus" tone="ink.600" />
              </Pressable>
            );
          return (
            <FavRow
              key={label}
              f={f}
              icon={SLOT_ICON[label]}
              iconBg="surface.selected"
              iconTone="brand.route"
              title={name}
              detail={f.name}
              editing={editing}
              stackActions={stackActions}
              a11y={a11yActions(f)}
              onRemove={() => confirmRemove(f)}
            />
          );
        })}
      </Section>

      <Section
        title={custom.length > 0 ? `${t('fav.mine')} ${custom.length}` : t('fav.mine')}
        speech={custom.length > 0 ? t('fav.mine_count', { n: custom.length }) : t('fav.mine')}
        testID="fav-section-mine"
      >
        {custom.map((f) => (
          <FavRow
            key={f.id}
            f={f}
            icon="star"
            iconBg="brand.coral-bg"
            iconTone="brand.coral"
            title={f.name}
            detail={f.address || undefined}
            editing={editing}
            stackActions={stackActions}
            a11y={a11yActions(f)}
            onRemove={() => confirmRemove(f)}
          />
        ))}
        <Pressable
          testID="fav-mine-add"
          accessibilityRole="button"
          accessibilityLabel={t('fav.mine_add')}
          onPress={() => add()}
          style={({ pressed }) => ({
            ...rowStyle(),
            borderBottomWidth: 0,
            backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
          })}
        >
          <IconCircle icon="plus" bg="surface.sunken" tone="ink.600" />
          <AppText weight={600} tone="ink.600" style={{ flex: 1 }}>
            {t('fav.mine_add')}
          </AppText>
        </Pressable>
      </Section>
    </Scaffold>
  );
}

const rowStyle = () => ({
  minHeight: 72,
  paddingVertical: space['3'],
  paddingHorizontal: space['4'],
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  gap: space['3'],
  borderBottomWidth: 1,
  borderBottomColor: colorAt('line.divider'),
});

function Section(props: { title: string; speech?: string; testID: string; children: ReactNode }) {
  return (
    <View testID={props.testID} style={{ gap: space['2'] }}>
      <AppText
        variant="headline"
        accessibilityRole="header"
        accessibilityLabel={props.speech ?? props.title}
      >
        {props.title}
      </AppText>
      <View
        style={{
          borderRadius: radius.card,
          borderWidth: 1,
          borderColor: colorAt('line.card'),
          backgroundColor: colorAt('surface.card'),
          overflow: 'hidden',
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

function FavRow(props: {
  f: Favorite;
  icon: IconName;
  iconBg: string;
  iconTone: string;
  title: string;
  detail?: string;
  editing: boolean;
  stackActions: boolean;
  a11y: object;
  onRemove: () => void;
}) {
  const { f } = props;
  const spoken = props.detail ? `${props.title}, ${props.detail}` : props.title;
  return (
    <View
      testID={`fav-row-${f.id}`}
      style={[rowStyle(), { flexDirection: 'column', alignItems: 'stretch', gap: space['2'] }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${spoken}, ${t(props.editing ? 'fav.remove' : 'fav.go_walk')}`}
        {...props.a11y}
        onPress={() => (props.editing ? props.onRemove() : goToFavorite(f))}
        style={{
          minWidth: 0,
          minHeight: size['touch-min-android-dp'],
          flexDirection: 'row',
          alignItems: 'center',
          gap: space['3'],
        }}
      >
        <IconCircle icon={props.icon} bg={props.iconBg} tone={props.iconTone} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <AppText variant="headline">{props.title}</AppText>
          {props.detail ? (
            <AppText variant="label" tone="ink.600">
              {props.detail}
            </AppText>
          ) : null}
        </View>
      </Pressable>
      <View
        style={{
          flexDirection: props.stackActions ? 'column' : 'row',
          flexWrap: props.stackActions ? 'nowrap' : 'wrap',
          gap: space['2'],
        }}
      >
        {props.editing ? (
          <FavoriteAction
            testID={`fav-remove-${f.id}`}
            icon="trash-can-outline"
            tone="status.danger"
            bg="status.danger-bg"
            label={t('fav.remove')}
            place={props.title}
            onPress={props.onRemove}
          />
        ) : (
          <>
            <FavoriteAction
              testID={`fav-walk-${f.id}`}
              icon="walk"
              tone="ink.inverse"
              bg="brand.route"
              label={t('fav.go_walk')}
              place={props.title}
              onPress={() => goToFavorite(f)}
            />
            <FavoriteAction
              testID={`fav-bus-${f.id}`}
              icon="bus"
              tone="brand.route-ink"
              bg="surface.selected"
              label={t('fav.go_bus')}
              place={props.title}
              onPress={() => goToFavorite(f, 'bus')}
            />
          </>
        )}
      </View>
    </View>
  );
}

function IconCircle(props: { icon: IconName; bg: string; tone: string }) {
  return (
    <View
      style={{
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: colorAt(props.bg),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={props.icon} tone={props.tone} />
    </View>
  );
}

function FavoriteAction(props: {
  testID: string;
  icon: IconName;
  tone: string;
  bg: string;
  label: string;
  place: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={`${props.label}, ${props.place}`}
      onPress={props.onPress}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexShrink: 1,
        minHeight: size['touch-min-android-dp'],
        paddingVertical: space['2'],
        paddingHorizontal: space['3'],
        borderRadius: radius.inner,
        flexDirection: 'row',
        gap: space['1'],
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colorAt(props.bg),
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Icon name={props.icon} size={20} tone={props.tone} />
      <AppText variant="label" weight={700} tone={props.tone} style={{ flexShrink: 1 }}>
        {props.label}
      </AppText>
    </Pressable>
  );
}

function Pill({
  ref,
  ...props
}: {
  ref?: Ref<ComponentRef<typeof Pressable>>;
  testID: string;
  label: string;
  icon?: IconName;
  primary?: boolean;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      ref={ref}
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={props.selected === undefined ? undefined : { selected: props.selected }}
      onPress={props.onPress}
      style={({ pressed }) => ({
        minHeight: size['touch-min-android-dp'],
        minWidth: size['touch-min-android-dp'],
        maxWidth: '100%',
        paddingVertical: space['2'],
        paddingHorizontal: space['3'],
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space['1'],
        borderRadius: radius.pill,
        backgroundColor: colorAt(
          props.primary
            ? 'brand.route'
            : pressed || props.selected
              ? 'surface.selected'
              : 'surface.sunken',
        ),
      })}
    >
      {props.icon ? (
        <Icon name={props.icon} size={20} tone={props.primary ? 'ink.inverse' : 'ink.900'} />
      ) : null}
      <AppText
        variant="label"
        weight={700}
        tone={props.primary ? 'ink.inverse' : 'ink.900'}
        scaleRole="compact"
        style={{ flexShrink: 1 }}
      >
        {props.label}
      </AppText>
    </Pressable>
  );
}
