import { t, type CopyKey } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { Link } from 'expo-router';
import { Pressable, View } from 'react-native';
import jinjuWalking from '../../../assets/offline/jinju-offline-manifest.json';
import walking from '../../../assets/offline/suwon-offline-manifest.json';
import subway from '../../../assets/offline/suwon-subway-stations.json';
import { usesDirectNativeApi } from '../../api/runtime.ts';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { STORED_BUS_FETCH_DATE } from '../offline/bus-stops.ts';

type SourceCredit = {
  id: string;
  icon: IconName;
  title: CopyKey;
  detail: string;
  links: readonly { label: CopyKey; href: `https://${string}` }[];
};

export function DataSourceCredits({ testID }: { testID: string }) {
  const credits = [
    {
      id: 'map',
      icon: 'map-outline',
      title: 'settings.sources.credit.map',
      detail: t('settings.sources.credit.map_detail', {
        date: walking.asOf,
        jinjuDate: jinjuWalking.asOf,
      }),
      links: [
        {
          label: 'settings.sources.credit.kakao',
          href: 'https://apis.map.kakao.com/web/',
        },
        {
          label: 'settings.sources.credit.osm',
          href: 'https://www.openstreetmap.org/copyright',
        },
        {
          label: 'settings.sources.credit.boundary',
          href: walking.sources.serviceBoundary.licenseUrl as `https://${string}`,
        },
      ],
    },
    {
      id: 'bus',
      icon: 'bus-stop',
      title: 'settings.sources.credit.bus',
      detail: t('settings.sources.credit.bus_detail', { date: STORED_BUS_FETCH_DATE }),
      links: [
        {
          label: 'settings.sources.credit.gbis',
          href: 'https://www.gbis.go.kr/',
        },
        {
          label: 'settings.sources.credit.arrival',
          href: 'https://www.data.go.kr/data/15080346/openapi.do',
        },
        {
          label: 'settings.sources.credit.tago_arrival',
          href: 'https://www.data.go.kr/data/15098530/openapi.do',
        },
        {
          label: 'settings.sources.credit.tago_stops',
          href: 'https://www.data.go.kr/data/15067528/fileData.do',
        },
        {
          label: 'settings.sources.credit.jinju_bus',
          href: 'https://www.data.go.kr/data/15157536/openapi.do',
        },
      ],
    },
    {
      id: 'subway',
      icon: 'subway-variant',
      title: 'settings.sources.credit.subway',
      detail: t('settings.sources.credit.subway_detail', { date: subway.source_release }),
      links: [
        {
          label: 'settings.sources.credit.rail',
          href: 'https://www.data.go.kr/data/15013205/standard.do',
        },
        {
          label: 'settings.sources.credit.elevator',
          href: 'https://data.kric.go.kr/rips/M_01_02/detail.do?id=189&lcd=C&operation=stationElevator&service=convenientInfo',
        },
        {
          label: 'settings.sources.credit.subway_arrival',
          href: 'https://data.seoul.go.kr/dataList/OA-12764/F/1/datasetView.do',
        },
      ],
    },
    {
      id: 'facilities',
      icon: 'map-marker-star-outline',
      title: 'settings.sources.credit.facilities',
      detail: t(
        usesDirectNativeApi
          ? 'settings.sources.credit.facilities_device_detail'
          : 'settings.sources.credit.facilities_detail',
      ),
      links: [
        {
          label: 'settings.sources.credit.public_toilet',
          href: 'https://www.data.go.kr/data/15012892/standard.do',
        },
        {
          label: 'settings.sources.credit.accessible_facility',
          href: 'https://www.data.go.kr/data/15092317/openapi.do',
        },
        {
          label: 'settings.sources.credit.cooling_shelter',
          href: 'https://www.safetydata.go.kr/disaster-data/view?dataSn=1338',
        },
        {
          label: 'settings.sources.credit.jinju_bf',
          href: 'https://www.data.go.kr/data/15040736/fileData.do',
        },
        {
          label: 'settings.sources.credit.gyeongnam_accessible_toilet',
          href: 'https://www.data.go.kr/data/15124721/fileData.do',
        },
        {
          label: 'settings.sources.credit.wheelchair_charger',
          href: 'https://www.data.go.kr/data/15034533/standard.do',
        },
        {
          label: 'settings.sources.credit.jinju_cooling_shelter',
          href: 'https://www.jinju.go.kr/00134/00617/07396.web',
        },
      ],
    },
    {
      id: 'environment',
      icon: 'leaf',
      title: 'settings.sources.credit.environment',
      detail: t('settings.sources.credit.environment_detail'),
      links: [
        {
          label: 'settings.sources.credit.worldcover',
          href: 'https://esa-worldcover.org/en/data-access',
        },
        {
          label: 'settings.sources.credit.vworld',
          href: 'https://www.data.go.kr/data/15083092/fileData.do',
        },
        {
          label: 'settings.sources.credit.canopy',
          href: 'https://registry.opendata.aws/dataforgood-fb-forestsv2/',
        },
        {
          label: 'settings.sources.credit.aerial',
          href: 'https://www.aihub.or.kr/aihubdata/data/view.do?aihubDataSe=data&currMenu=120&dataSetSn=71361&topMenu=100',
        },
      ],
    },
  ] satisfies SourceCredit[];

  return (
    <View testID={testID} style={{ gap: space['3'] }}>
      <AppText variant="headline" accessibilityRole="header">
        {t('settings.sources.credit.title')}
      </AppText>
      {credits.map(({ id, icon, title, detail, links }) => (
        <View
          key={id}
          testID={`${testID}-${id}`}
          style={{
            gap: space['2'],
            padding: space['4'],
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: colorAt('line.card'),
            backgroundColor: colorAt('surface.card'),
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space['2'] }}>
            <Icon name={icon} size={20} tone="brand.route-ink" />
            <AppText variant="headline" accessibilityRole="header" style={{ flex: 1, minWidth: 0 }}>
              {t(title)}
            </AppText>
          </View>
          <AppText tone="ink.600">{detail}</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space['2'] }}>
            {links.map(({ label, href }) => (
              <Link key={href} href={href} asChild>
                <Pressable
                  accessibilityRole="link"
                  style={({ pressed }) => ({
                    minHeight: size['touch-min-android-dp'],
                    maxWidth: '100%',
                    paddingVertical: space['1'],
                    paddingHorizontal: space['3'],
                    justifyContent: 'center',
                    borderRadius: radius.inner,
                    backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.selected'),
                  })}
                >
                  <AppText variant="label" weight={700} tone="brand.route-ink">
                    {t(label)}
                  </AppText>
                </Pressable>
              </Link>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
