/**
 * ISO 3166-1 numeric -> alpha-2 mapping covering Natural Earth 110m countries,
 * plus coordinates for small territories rendered as glowing map markers.
 */
export const NUMERIC_TO_ALPHA2: Record<string, string> = {
  '004': 'AF', '008': 'AL', '012': 'DZ', '024': 'AO', '032': 'AR',
  '036': 'AU', '040': 'AT', '031': 'AZ', '044': 'BS', '050': 'BD',
  '112': 'BY', '056': 'BE', '084': 'BZ', '204': 'BJ', '064': 'BT',
  '068': 'BO', '070': 'BA', '072': 'BW', '076': 'BR', '096': 'BN',
  '100': 'BG', '854': 'BF', '108': 'BI', '116': 'KH', '120': 'CM',
  '124': 'CA', '140': 'CF', '148': 'TD', '152': 'CL', '156': 'CN',
  '170': 'CO', '178': 'CG', '180': 'CD', '188': 'CR', '384': 'CI',
  '191': 'HR', '192': 'CU', '196': 'CY', '203': 'CZ', '208': 'DK',
  '262': 'DJ', '214': 'DO', '218': 'EC', '818': 'EG', '222': 'SV',
  '226': 'GQ', '232': 'ER', '233': 'EE', '748': 'SZ', '231': 'ET',
  '238': 'FK', '242': 'FJ', '246': 'FI', '250': 'FR', '266': 'GA',
  '270': 'GM', '268': 'GE', '276': 'DE', '288': 'GH', '300': 'GR',
  '304': 'GL', '320': 'GT', '324': 'GN', '624': 'GW', '328': 'GY',
  '332': 'HT', '340': 'HN', '348': 'HU', '352': 'IS', '356': 'IN',
  '360': 'ID', '364': 'IR', '368': 'IQ', '372': 'IE', '376': 'IL',
  '380': 'IT', '388': 'JM', '392': 'JP', '400': 'JO', '398': 'KZ',
  '404': 'KE', '408': 'KP', '410': 'KR', '414': 'KW', '417': 'KG',
  '418': 'LA', '428': 'LV', '422': 'LB', '426': 'LS', '430': 'LR',
  '434': 'LY', '440': 'LT', '442': 'LU', '450': 'MG', '454': 'MW',
  '458': 'MY', '466': 'ML', '478': 'MR', '484': 'MX', '498': 'MD',
  '496': 'MN', '499': 'ME', '504': 'MA', '508': 'MZ', '104': 'MM',
  '516': 'NA', '524': 'NP', '528': 'NL', '540': 'NC', '554': 'NZ',
  '558': 'NI', '562': 'NE', '566': 'NG', '807': 'MK', '578': 'NO',
  '512': 'OM', '586': 'PK', '275': 'PS', '591': 'PA', '598': 'PG',
  '600': 'PY', '604': 'PE', '608': 'PH', '616': 'PL', '620': 'PT',
  '630': 'PR', '634': 'QA', '642': 'RO', '643': 'RU', '646': 'RW',
  '682': 'SA', '686': 'SN', '688': 'RS', '694': 'SL', '703': 'SK',
  '705': 'SI', '090': 'SB', '706': 'SO', '710': 'ZA', '728': 'SS',
  '724': 'ES', '144': 'LK', '729': 'SD', '740': 'SR', '752': 'SE',
  '756': 'CH', '760': 'SY', '158': 'TW', '762': 'TJ', '834': 'TZ',
  '764': 'TH', '626': 'TL', '768': 'TG', '780': 'TT', '788': 'TN',
  '792': 'TR', '795': 'TM', '800': 'UG', '804': 'UA', '784': 'AE',
  '826': 'GB', '840': 'US', '858': 'UY', '860': 'UZ', '548': 'VU',
  '862': 'VE', '704': 'VN', '732': 'EH', '887': 'YE', '894': 'ZM',
  '716': 'ZW',
}

/**
 * Small countries/regions not large enough to appear in 110m polygons,
 * displayed as glowing dot markers when lit.
 */
export const SMALL_REGION_MARKERS: Record<
  string,
  { lon: number; lat: number; label: string }
> = {
  SG: { lon: 103.82, lat: 1.35, label: 'Singapore' },
  HK: { lon: 114.17, lat: 22.32, label: 'Hong Kong' },
  MO: { lon: 113.54, lat: 22.2, label: 'Macao' },
  BH: { lon: 50.55, lat: 26.07, label: 'Bahrain' },
  MT: { lon: 14.51, lat: 35.9, label: 'Malta' },
  MV: { lon: 73.22, lat: 3.2, label: 'Maldives' },
  MC: { lon: 7.42, lat: 43.73, label: 'Monaco' },
  MU: { lon: 57.55, lat: -20.35, label: 'Mauritius' },
  BB: { lon: -59.54, lat: 13.19, label: 'Barbados' },
  LI: { lon: 9.55, lat: 47.17, label: 'Liechtenstein' },
  AD: { lon: 1.52, lat: 42.5, label: 'Andorra' },
}

export function getCountryDisplayName(code: string, locale: 'en' | 'zh'): string {
  const upper = code.trim().toUpperCase()
  try {
    const dn = new Intl.DisplayNames([locale === 'zh' ? 'zh-CN' : 'en'], {
      type: 'region',
    })
    return dn.of(upper) ?? upper
  } catch {
    return SMALL_REGION_MARKERS[upper]?.label ?? upper
  }
}
