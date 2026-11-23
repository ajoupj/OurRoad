import { t, type CopyKey } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { Link } from 'expo-router';
import { Pressable, View } from 'react-native';
import walking from '../../../assets/offline/suwon-offline-manifest.json';
import subway from '../../../assets/offline/suwon-subway-stations.json';
import { STORED_BUS_FETCH_DATE } from '../offline/bus-stops.ts';

type SourceCredit = {
  id: string;
  title: CopyKey;
  detail: string;
  links: readonly { label: CopyKey; href: `https://${string}` }[];
};

export function DataSourceCredits({ testID }: { testID: string }) {
  const credits = [
    {
      id: 'map',
      title: 'settings.sources.credit.map',
      detail: t('settings.sources.credit.map_detail', { date: walking.asOf }),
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
      ],
    },
    {
      id: 'subway',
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
      title: 'settings.sources.credit.facilities',
      detail: t('settings.sources.credit.facilities_detail'),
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
      ],
    },
    {
      id: 'environment',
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
      {credits.map(({ id, title, detail, links }) => (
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
          <AppText variant="headline" accessibilityRole="header">
            {t(title)}
          </AppText>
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
