import { CatmullRomCurve3, Vector3 } from 'three';
import type { Locale, TransportType } from '../types/trip';
import {
  getTerrainElevationAt,
  inferRegionFromLatLng,
  latLonToXZ,
  sceneToLatLon,
} from '../utils/geo';
import { GEO_POLYGONS } from './geoPolygons';
import type { GeoPolygonData } from './geoPolygons';

type Vec3 = [number, number, number];
/** [x, z] on the ground plane. */
type Ground = [number, number];
/** [lat, lng] in WGS84 degrees, in the order Google Maps shows them. */
type LatLng = [number, number];

/* -------------------------------------------------------------------------- */
/* Network                                                                     */
/* -------------------------------------------------------------------------- */

export type RouteEdgeKind = 'shinkansen' | 'rail' | 'highway' | 'road';

export const ROUTE_NODES = {
  // Seoul <-> Incheon Airport
  seoul: [37.5665, 126.978],
  mapo: [37.562, 126.89],
  gimpo: [37.578, 126.805],
  incheon_expressway: [37.558, 126.67],
  yeongjong_bridge: [37.546, 126.585],
  yeongjong_jct: [37.498, 126.505],
  icn_t1: [37.4602, 126.4407],

  // Gyeongbu Expressway / KTX
  suwon: [37.26, 127.03],
  cheonan: [36.795, 127.105],
  osong: [36.62, 127.327],
  daejeon: [36.35, 127.38],
  daejeon_station: [36.3324, 127.4342],
  gimcheon: [36.113, 128.181],
  daegu: [35.87, 128.6],
  gyeongju_station: [35.798, 129.139],
  ulsan_station: [35.551, 129.139],
  busan: [35.18, 129.07],

  // Seoul city and Gimpo Airport
  gmp: [37.5587, 126.7945],
  hongdae: [37.5572, 126.9245],
  seoul_station: [37.5547, 126.9707],
  myeongdong: [37.5637, 126.985],
  gangnam: [37.4979, 127.0276],

  // Busan and Gyeongju
  pus_airport: [35.1795, 128.9382],
  busan_station: [35.1152, 129.0415],
  gamcheon: [35.0975, 129.0106],
  gwangalli: [35.1545, 129.117],
  haeundae: [35.1635, 129.1588],
  gyeongju_city: [35.8377, 129.2096],
  bulguksa: [35.79, 129.3321],

  // Honam and Jeolla lines, Seohaean and Namhae Expressways
  iksan: [35.94, 126.946],
  jeonju: [35.8151, 127.153],
  jeongeup: [35.5755, 126.843],
  gwangju: [35.1378, 126.7934],
  mokpo: [34.8, 126.392],
  namwon: [35.411, 127.361],
  suncheon: [34.9455, 127.503],
  yeosu: [34.7604, 127.7],
  jinju: [35.15, 128.118],
  changwon: [35.242, 128.61],
  pyeongtaek: [36.9907, 127.0853],
  anjung: [37.005, 127],
  poseung: [36.98, 126.86],
  songak: [36.93, 126.77],
  dangjin: [36.87, 126.64],
  hongseong: [36.58, 126.65],
  daecheon: [36.35, 126.62],
  seocheon: [36.06, 126.79],
  gunsan: [35.99, 126.82],
  mangyeong: [35.925, 126.87],
  gimje: [35.8, 126.88],

  // Gangneung KTX, Yeongdong and Seoul-Yangyang Expressways, Jungang Line and the east coast
  yangpyeong: [37.4927, 127.4917],
  wonju: [37.32, 127.92],
  jinbu: [37.643, 128.574],
  gangneung: [37.7645, 128.899],
  gyeongpo: [37.7956, 128.9085],
  jumunjin: [37.885, 128.81],
  yangyang: [38.075, 128.61],
  sokcho: [38.2, 128.575],
  seoraksan: [38.1733, 128.489],
  chuncheon: [37.8847, 127.717],
  inje: [38.0697, 128.17],
  donghae: [37.515, 129.105],
  uljin: [36.99, 129.39],
  yeongdeok: [36.415, 129.365],
  pohang: [36.07, 129.34],
  jecheon: [37.1326, 128.191],
  yeongju: [36.8057, 128.624],
  andong: [36.5684, 128.7294],

  // Jeju coastal loop and the roads over Hallasan
  cju_airport: [33.5054, 126.4914],
  aewol: [33.452, 126.325],
  hallim: [33.405, 126.27],
  jungmun: [33.258, 126.412],
  seogwipo: [33.256, 126.56],
  pyoseon: [33.33, 126.82],
  seongsan: [33.4581, 126.92],
  gimnyeong: [33.545, 126.74],
  eorimok: [33.392, 126.495],
  seongpanak: [33.385, 126.62],

  // Fukuoka
  fuk_airport: [33.5859, 130.4507],
  higashi_hie: [33.59, 130.436],
  hakata: [33.5897, 130.4207],
  canal_city: [33.5898, 130.4108],
  nakasu: [33.5945, 130.4063],
  tenjin: [33.5914, 130.3989],
  ohori_park: [33.586, 130.3765],
  nishijin: [33.5835, 130.3595],
  momochi: [33.5933, 130.3515],
  ohashi: [33.559, 130.427],
  kasuga: [33.533, 130.468],
  futsukaichi: [33.501, 130.517],
  dazaifu: [33.5215, 130.5349],

  // Kyushu Shinkansen / Kyushu Expressway
  hakata_minami: [33.516, 130.438],
  shin_tosu: [33.37, 130.491],
  kurume: [33.32, 130.501],
  chikugo_funagoya: [33.178, 130.491],
  shin_omuta: [33.068, 130.493],
  shin_tamana: [32.948, 130.576],
  ueki: [32.89, 130.655],
  kumamoto_station: [32.7904, 130.6889],

  // Kumamoto city
  karashimacho: [32.7995, 130.7035],
  josaien: [32.8034, 130.7026],
  kumamoto_castle: [32.8062, 130.7059],
  shimotori: [32.8012, 130.7088],
  suizenji: [32.791, 130.7341],

  // Kumamoto <-> Aso (Route 57 / JR Hohi Line)
  kumamoto_ic: [32.852, 130.798],
  higo_ozu: [32.881, 130.868],
  tateno: [32.881, 130.992],
  akamizu: [32.918, 131.028],
  kusasenri: [32.8842, 131.0539],
  aso_station: [32.9362, 131.0802],

  // Yamanami Highway
  daikanbo: [32.988, 131.066],
  senomoto: [33.062, 131.142],
  kurokawa: [33.0771, 131.1407],
  makinoto: [33.112, 131.228],
  chojabaru: [33.119, 131.233],
  handa_kogen: [33.178, 131.268],
  yufuin_station: [33.2625, 131.3547],
  kinrin_lake: [33.2665, 131.3695],

  // Yufuin <-> Beppu
  sagiridai: [33.274, 131.396],
  beppu_ropeway: [33.2851, 131.4408],
  suginoi: [33.2862, 131.4742],
  beppu_station: [33.2794, 131.5002],
  kannawa: [33.316, 131.4694],
  chinoike: [33.3263, 131.4783],

  // JR Hohi Main Line, east of Aso
  miyaji: [32.95, 131.123],
  bungo_taketa: [32.971, 131.393],
  miemachi: [32.982, 131.588],
  oita: [33.2328, 131.6067],
  nishi_oita: [33.249, 131.552],
  higashi_beppu: [33.2585, 131.506],

  // JR Nippo / Kagoshima Main Line (Sonic)
  kamegawa: [33.328, 131.498],
  bungo_toyooka: [33.361, 131.492],
  hiji: [33.378, 131.522],
  kitsuki: [33.421, 131.588],
  usa: [33.541, 131.348],
  nakatsu: [33.599, 131.189],
  buzen: [33.612, 131.127],
  shiida: [33.654, 131.055],
  yukuhashi: [33.729, 130.971],
  kokura: [33.8867, 130.8825],
  kurosaki: [33.866, 130.766],
  orio: [33.864, 130.712],
  akama: [33.809, 130.576],
  kashii: [33.659, 130.444],

  // JR Kyudai Line (Yufuin no Mori) / Oita Expressway
  bungo_mori: [33.282, 131.158],
  amagase: [33.255, 131.018],
  hita: [33.316, 130.938],
  chikugo_yoshii: [33.341, 130.758],

  // Kyushu Shinkansen south of Kumamoto, and the Kyushu Expressway through Hitoyoshi
  shin_yatsushiro: [32.5182, 130.6348],
  shin_minamata: [32.2057, 130.44],
  izumi: [32.085, 130.36],
  sendai_kagoshima: [31.8136, 130.312],
  kagoshima_chuo: [31.5838, 130.5414],
  shiroyama: [31.5968, 130.55],
  kmj_airport: [32.8373, 130.8551],
  hitoyoshi: [32.21, 130.75],
  ebino: [32.05, 130.79],
  koj_airport: [31.8034, 130.7195],

  // Nishi-Kyushu Shinkansen and the Nagasaki Line
  saga: [33.2643, 130.2973],
  takeo_onsen: [33.1944, 130.023],
  ureshino: [33.106, 129.999],
  shin_omura: [32.93, 129.97],
  isahaya: [32.8497, 130.0413],
  nagasaki: [32.7527, 129.87],
  glover_garden: [32.7343, 129.8693],
  sasebo: [33.164, 129.73],
  itoshima: [33.557, 130.197],
  chikuzen_fukae: [33.5, 130.15],
  hamasaki: [33.45, 130.06],
  karatsu: [33.4469, 129.97],

  // East Kyushu
  oit_airport: [33.4794, 131.73],
  saiki: [32.97, 131.89],
  nobeoka: [32.59, 131.66],
  miyazaki: [31.9156, 131.425],
  miyakonojo: [31.73, 131.07],
  kokubu: [31.745, 130.763],
  kajiki: [31.76, 130.66],
  shigetomi: [31.71, 130.59],
  ryugamizu: [31.64, 130.57],

  // Sanyo Shinkansen, from the Kanmon Tunnel to Shin-Osaka
  shimonoseki: [33.9507, 130.922],
  shin_shimonoseki: [34.006, 130.949],
  asa: [34.07, 131.16],
  shin_yamaguchi: [34.0934, 131.3961],
  tokuyama: [34.06, 131.803],
  iwakuni: [34.166, 132.19],
  otake: [34.25, 132.19],
  miyajimaguchi: [34.3117, 132.3029],
  hatsukaichi: [34.34, 132.27],
  nishi_hiroshima: [34.4, 132.4],
  hiroshima: [34.3978, 132.4752],
  mihara: [34.405, 133.083],
  fukuyama: [34.4891, 133.3622],
  okayama: [34.6664, 133.9177],
  himeji: [34.8269, 134.6905],
  nishi_akashi: [34.67, 134.96],
  shin_kobe: [34.7066, 135.196],
  shin_osaka: [34.7335, 135.5002],

  // San'in
  hagi: [34.41, 131.42],
  masuda: [34.67, 131.86],
  hamada: [34.89, 132.08],
  izumo: [35.3607, 132.7567],
  matsue: [35.464, 133.0636],
  yonago: [35.4228, 133.3365],
  tottori: [35.494, 134.2257],
  toyooka: [35.544, 134.814],
  fukuchiyama: [35.296, 135.118],

  // Shikoku, over the Seto Ohashi bridge
  kojima: [34.463, 133.807],
  sakaide: [34.313, 133.857],
  takamatsu: [34.335, 134.0468],
  tokushima: [34.0745, 134.545],
  awa_ikeda: [34.027, 133.804],
  kochi: [33.567, 133.5437],
  saijo: [33.905, 133.18],
  matsuyama: [33.8402, 132.77],

  // Osaka, Kobe and Kansai Airport over the Sky Gate Bridge
  kix_airport: [34.432, 135.2304],
  rinku_town: [34.4117, 135.299],
  kishiwada: [34.455, 135.38],
  sakai: [34.57, 135.485],
  tennoji: [34.6471, 135.514],
  namba: [34.6654, 135.5013],
  umeda: [34.7025, 135.4959],
  osaka_castle: [34.6873, 135.5262],
  nishikujo: [34.6824, 135.4664],
  usj: [34.6654, 135.4323],
  nishinomiya: [34.74, 135.34],
  sannomiya: [34.6946, 135.1955],
  kobe_harborland: [34.6796, 135.183],
  wakayama: [34.2321, 135.2],
  shirahama: [33.69, 135.4],

  // Kyoto, Nara and Ise
  kyoto: [34.9858, 135.7588],
  kiyomizudera: [34.9949, 135.785],
  fushimi_inari: [34.9671, 135.7727],
  arashiyama: [35.0168, 135.6713],
  uji: [34.89, 135.8],
  nara: [34.6851, 135.843],
  iga: [34.77, 136.13],
  kameyama: [34.855, 136.45],
  tsu: [34.734, 136.5],
  matsusaka: [34.56, 136.51],
  ise: [34.49, 136.7],

  // Tokaido Shinkansen and Tomei Expressway
  otsu: [35.003, 135.8646],
  maibara: [35.3146, 136.2897],
  gifu_hashima: [35.3157, 136.6856],
  nagoya: [35.1709, 136.8815],
  toyohashi: [34.7729, 137.39],
  hamamatsu: [34.71, 137.7348],
  kakegawa: [34.7696, 138.0148],
  shizuoka: [34.9717, 138.389],
  yui: [35.12, 138.55],
  shin_fuji: [35.155, 138.6633],
  mishima: [35.1263, 138.9109],
  atami: [35.105, 139.07],
  odawara: [35.262, 139.155],
  shin_yokohama: [35.5068, 139.6171],
  shinagawa: [35.6285, 139.7388],
  tokyo: [35.6812, 139.7671],

  // Chubu
  chubu_airport: [34.8583, 136.8048],
  tokoname: [34.8865, 136.85],
  ota_aichi: [35.02, 136.92],
  gifu: [35.4091, 136.7565],
  gero: [35.8087, 137.2443],
  takayama: [36.1408, 137.2522],
  gujo: [35.7487, 136.9645],
  shirakawago: [36.2572, 136.906],
  kanazawa: [36.565, 136.655],
  tsuruga: [35.63, 136.08],
  fukui: [36.0621, 136.2236],
  toyama: [36.7, 137.2137],
  itoigawa: [37.03, 137.87],
  joetsu: [37.0815, 138.2486],
  nagano: [36.6431, 138.1886],
  matsumoto: [36.2309, 137.9643],
  shiojiri: [36.1148, 137.9469],
  nakatsugawa: [35.5, 137.503],
  kofu: [35.6667, 138.5687],

  // Hakone and Mt. Fuji
  hakone_yumoto: [35.2324, 139.1057],
  hakone: [35.2045, 139.0253],
  gotemba: [35.3, 138.9365],
  fujiyoshida: [35.4983, 138.7689],
  kawaguchiko: [35.5171, 138.7519],
  otsuki: [35.6108, 138.9406],
  hachioji: [35.6556, 139.3389],

  // Tokyo, Yokohama, Kamakura and the airports
  yokohama: [35.4657, 139.6223],
  ofuna: [35.354, 139.531],
  kamakura: [35.3167, 139.5358],
  hiratsuka: [35.335, 139.35],
  hnd_airport: [35.5494, 139.7798],
  tokyo_tower: [35.6586, 139.7454],
  shibuya: [35.6595, 139.7005],
  shinjuku: [35.6896, 139.7006],
  ueno: [35.7138, 139.777],
  asakusa: [35.7148, 139.7967],
  skytree: [35.7101, 139.8107],
  tokyo_disney: [35.6368, 139.8832],
  funabashi: [35.7017, 139.985],
  chiba: [35.6131, 140.1136],
  shin_kamagaya: [35.7815, 140.0014],
  inba: [35.795, 140.13],
  nrt_airport: [35.772, 140.3929],

  // Tohoku, Hokuriku and Joetsu Shinkansen
  omiya: [35.9064, 139.6237],
  utsunomiya: [36.5592, 139.8984],
  nikko: [36.7484, 139.6207],
  koriyama: [37.3983, 140.3888],
  fukushima: [37.7543, 140.459],
  sendai: [38.2602, 140.8824],
  ichinoseki: [38.9264, 141.1376],
  morioka: [39.7015, 141.1364],
  hachinohe: [40.5, 141.43],
  shichinohe: [40.7196, 141.1535],
  shin_aomori: [40.8, 140.6934],
  mito: [36.37, 140.4767],
  iwaki: [37.058, 140.88],
  yamagata: [38.2484, 140.3276],
  akita: [39.7169, 140.13],
  hirosaki: [40.6, 140.48],
  takasaki: [36.3222, 139.0124],
  karuizawa: [36.3428, 138.6353],
  echigo_yuzawa: [36.9361, 138.8096],
  nagaoka: [37.4477, 138.8539],
  niigata: [37.9, 139.0619],

  // Seikan Tunnel and Hokkaido
  okutsugaru: [41.1447, 140.5],
  tappi: [41.23, 140.36],
  seikan_tunnel: [41.316, 140.335],
  yoshioka: [41.45, 140.24],
  kikonai: [41.69, 140.42],
  shin_hakodate: [41.9047, 140.6487],
  goryokaku: [41.815, 140.75],
  hakodate: [41.78, 140.735],
  mount_hakodate: [41.759, 140.7044],
  mori: [42.09, 140.565],
  yakumo: [42.25, 140.255],
  kunnui: [42.4, 140.27],
  oshamambe: [42.515, 140.36],
  shizukari: [42.6, 140.42],
  toyoura: [42.62, 140.6],
  kutchan: [42.9013, 140.7455],
  otaru: [43.19, 141.0],
  zenibako: [43.13, 141.13],
  sapporo: [43.0687, 141.3508],
  toya: [42.565, 140.76],
  noboribetsu: [42.46, 141.12],
  tomakomai: [42.65, 141.59],
  cts_airport: [42.7752, 141.6923],
  iwamizawa: [43.2039, 141.7593],
  takikawa: [43.5549, 141.9049],
  asahikawa: [43.7628, 142.3582],
  biei: [43.5914, 142.465],
  blue_pond: [43.4937, 142.6143],
  furano: [43.342, 142.3932],
  tomamu: [43.06, 142.63],
  obihiro: [42.9183, 143.2022],
  kushiro: [43.005, 144.38],
  kitami: [43.8, 143.89],
  abashiri: [43.99, 144.25],
  nayoro: [44.3509, 142.4637],
  wakkanai: [45.39, 141.69],

  // Okinawa Expressway and Route 58
  oka_airport: [26.2064, 127.6465],
  kokusai_dori: [26.215, 127.6862],
  urasoe: [26.25, 127.73],
  american_village: [26.3165, 127.7576],
  okinawa_minami: [26.33, 127.8],
  ishikawa: [26.43, 127.82],
  ginoza: [26.47, 127.92],
  kyoda: [26.54, 127.98],
  nago: [26.5916, 127.9774],
  motobu: [26.65, 127.9],
  churaumi: [26.6943, 127.8779],

  // Airport Expressway over the Banghwa and Yeongjong bridges
  banghwa_bridge: [37.5868, 126.8186],
  cheongna: [37.5535, 126.615],
  yeongjong_bridge_west: [37.515, 126.54],

  // KTX between the cities
  gwangmyeong: [37.4163, 126.8847],
  yeongdong: [36.175, 127.783],
  nopo: [35.284, 129.095],
  gyeryong: [36.27, 127.26],
  nonsan: [36.187, 127.1],
  taein: [35.65, 126.95],
  jangseong: [35.3, 126.78],
  naju: [35.015, 126.717],
  muan: [34.92, 126.51],

  // Gyeongbu Expressway
  pangyo: [37.395, 127.105],
  suwon_ic: [37.264, 127.1],
  anseong: [36.994, 127.146],
  cheonan_ic: [36.828, 127.169],
  cheongju_ic: [36.619, 127.385],
  hoedeok: [36.42, 127.41],
  okcheon: [36.305, 127.57],
  hwanggan: [36.23, 127.91],
  gimcheon_ic: [36.135, 128.12],
  gumi: [36.11, 128.38],
  waegwan: [35.99, 128.42],
  yeongcheon: [35.94, 128.92],
  geoncheon: [35.86, 129.07],
  bonggye: [35.66, 129.16],
  eonyang: [35.56, 129.105],
  yangsan: [35.35, 129.045],

  // Yeongdong Expressway
  hanam: [37.54, 127.2],
  gwangju_gyeonggi: [37.42, 127.29],
  yeoju: [37.31, 127.62],
  dunnae: [37.51, 128.22],
  pyeongchang: [37.575, 128.36],
  daegwallyeong: [37.685, 128.72],

  // Donghae Expressway down the whole east coast
  samcheok: [37.43, 129.15],
  imwon: [37.23, 129.32],
  pyeonghae: [36.73, 129.43],
  yeonghae: [36.54, 129.4],
  heunghae: [36.18, 129.34],
  yeonil: [35.95, 129.36],
  namgyeongju: [35.76, 129.37],
  ulsan: [35.54, 129.3],
  onsan: [35.42, 129.28],
  gijang: [35.245, 129.2],

  // Namhae Expressway along the south coast
  haman: [35.27, 128.42],
  sacheon: [35.08, 128.05],
  hadong: [35.03, 127.86],
  gwangyang: [34.98, 127.6],
  yulchon: [34.885, 127.555],
  yeosu_airport: [34.835, 127.585],
  yeocheon: [34.78, 127.65],
  beolgyo: [34.85, 127.34],
  boseong: [34.77, 127.08],
  jangheung: [34.69, 126.91],
  gangjin: [34.66, 126.75],
  yeongam: [34.8, 126.697],
  illo: [34.905, 126.58],

  // Jeju ring road
  hangyeong: [33.33, 126.19],
  moseulpo: [33.23, 126.26],
  namwon_jeju: [33.28, 126.71],
  hamdeok: [33.54, 126.67],
  jeju_city: [33.513, 126.53],

  // Kyushu: Nagasaki and Nippo Lines, Sanyo Shinkansen, Kanmon Strait
  kohoku: [33.22, 130.16],
  miyawaka: [33.72, 130.65],
  kokura_east: [33.87, 130.92],
  moji: [33.9, 130.95],
  moji_portal: [33.932, 130.945],
  shimonoseki_portal: [33.955, 130.925],
  chofu: [34.068, 131.04],
  mojiko_ic: [33.945, 130.97],
  dannoura: [33.968, 130.957],
  usuki: [33.1, 131.78],
  tsukumi: [33.06, 131.85],
  sotaro: [32.77, 131.74],
  hyuga: [32.42, 131.61],
  takanabe: [32.13, 131.5],
  tano: [31.85, 131.3],

  // Sanyo Shinkansen between the cities
  higashihiroshima: [34.39, 132.76],
  kurashiki: [34.566, 133.68],
  aioi: [34.818, 134.475],

  // Sanyo Expressway, further inland
  ozuki: [34.09, 131.04],
  mine: [34.17, 131.22],
  yamaguchi_ic: [34.155, 131.49],
  hofu: [34.08, 131.6],
  shunan: [34.1, 131.87],
  kuga: [34.1, 132.07],
  iwakuni_ic: [34.2, 132.16],
  hatsukaichi_ic: [34.37, 132.31],
  saijo_hiroshima: [34.44, 132.72],
  mihara_kui: [34.47, 133.03],
  fukuyama_ic: [34.53, 133.4],
  kurashiki_ic: [34.64, 133.74],
  bizen: [34.76, 134.2],
  tatsuno: [34.87, 134.52],
  himeji_ic: [34.88, 134.72],
  miki: [34.79, 135.0],
  ashiya: [34.735, 135.3],

  // Meishin and Tomei Expressways
  ibaraki: [34.84, 135.56],
  oyamazaki: [34.9, 135.69],
  kusatsu: [35.02, 135.97],
  omihachiman: [35.14, 136.13],
  yokaichi: [35.1, 136.19],
  hikone: [35.26, 136.27],
  sekigahara: [35.36, 136.46],
  ichinomiya: [35.3, 136.8],
  toyota_jct: [35.07, 137.14],
  mikawa_anjo: [34.97, 137.06],
  toyokawa: [34.85, 137.39],
  hamamatsu_ic: [34.78, 137.78],
  kikugawa: [34.76, 138.09],
  yaizu: [34.87, 138.28],
  utsunoya: [34.935, 138.33],
  shizuoka_ic: [34.957, 138.4],
  fuji_ic: [35.18, 138.68],
  matsuda: [35.35, 139.13],
  atsugi: [35.43, 139.36],
  machida: [35.51, 139.48],
  yoga: [35.627, 139.625],

  // Higashi-Kanto Expressway
  miyanogi: [35.66, 140.08],
  sakura_ic: [35.7, 140.24],

  // Shikoku loop, and Awaji Island between the Naruto and Akashi Kaikyo bridges
  kanonji: [34.12, 133.7],
  kawanoe: [33.99, 133.6],
  niihama: [33.92, 133.3],
  kumakogen: [33.655, 132.9],
  sakawa: [33.52, 133.28],
  otoyo: [33.77, 133.67],
  mima: [34.05, 134.05],
  higashikagawa: [34.23, 134.35],
  hiketa: [34.195, 134.45],
  naruto: [34.19, 134.6],
  naruto_bridge: [34.222, 134.635],
  awaji_south: [34.26, 134.705],
  sumoto: [34.35, 134.84],
  tsuna: [34.45, 134.91],
  awaji_north: [34.585, 135.01],
  tarumi: [34.64, 135.03],
  suma: [34.67, 135.11],

  // Hokuriku Shinkansen and Kosei Line
  kumagaya: [36.14, 139.39],
  ueda: [36.396, 138.25],
  iiyama: [36.87, 138.36],
  kurobe: [36.87, 137.48],
  uozu: [36.81, 137.42],
  namerikawa: [36.755, 137.34],
  takaoka: [36.73, 137.0],
  komatsu: [36.4, 136.46],
  makino: [35.45, 136.05],
  katata: [35.115, 135.92],

  // Tokai-Hokuriku Expressway and Route 41
  mino: [35.54, 136.91],
  shokawa: [36.05, 136.95],
  hida_kiyomi: [36.15, 137.08],
  furukawa_hida: [36.24, 137.19],
  inotani: [36.47, 137.24],
  gokayama: [36.42, 136.93],
  oyabe: [36.66, 136.87],

  // Tohoku Shinkansen between the cities
  oyama: [36.31, 139.8],
  nasu: [36.93, 140.02],
  shiroishi: [38.0, 140.63],
  furukawa: [38.57, 140.97],
  kitakami: [39.28, 141.12],
  ninohe: [40.26, 141.29],

  // Hokkaido
  onuma: [41.97, 140.66],
  date: [42.48, 140.86],
  muroran: [42.35, 141.01],
  shiraoi: [42.56, 141.36],
  kitahiroshima: [42.98, 141.56],
  asari: [43.155, 141.05],
  fukagawa: [43.72, 142.04],
  yubari: [42.96, 142.02],
  ikeda: [42.92, 143.45],
  shiranuka: [42.97, 144.07],
  otanoshike: [43.02, 144.28],

  // Okinawa, Route 58
  yomitan: [26.39, 127.75],
  nakadomari: [26.44, 127.82],
  onna: [26.488, 127.862],
  kise: [26.518, 127.935],
} satisfies Record<string, LatLng>;

export type RouteNodeId = keyof typeof ROUTE_NODES;

export interface RouteEdge {
  from: RouteNodeId;
  to: RouteNodeId;
  /** Every kind of line that follows this corridor. */
  kinds: RouteEdgeKind[];
}

function corridor(kinds: RouteEdgeKind[], ...nodes: RouteNodeId[]): RouteEdge[] {
  return nodes.slice(1).map((to, index) => ({ from: nodes[index], to, kinds }));
}

/*
 * Main lines, shared by the routing network and the lines drawn on the map. Trunks that meet use
 * the same node, so neither has a gap there.
 */

const GYEONGBU_KTX = [
  'seoul', 'gwangmyeong', 'suwon', 'pyeongtaek', 'cheonan', 'osong', 'daejeon', 'daejeon_station',
  'yeongdong', 'gimcheon', 'daegu', 'gyeongju_station', 'ulsan_station', 'nopo', 'busan',
  'busan_station',
] satisfies RouteNodeId[];

const GYEONGBU_EXPRESSWAY = [
  'seoul', 'gangnam', 'pangyo', 'suwon_ic', 'anseong', 'cheonan_ic', 'cheongju_ic', 'hoedeok',
  'daejeon', 'okcheon', 'hwanggan', 'gimcheon_ic', 'gumi', 'waegwan', 'daegu', 'yeongcheon',
  'geoncheon', 'gyeongju_city', 'bonggye', 'eonyang', 'yangsan', 'busan',
] satisfies RouteNodeId[];

const HONAM_LINE_NORTH = [
  'daejeon', 'gyeryong', 'nonsan', 'iksan', 'jeonju',
] satisfies RouteNodeId[];
const HONAM_LINE_MIDDLE = ['jeonju', 'taein', 'jeongeup'] satisfies RouteNodeId[];
const HONAM_LINE_SOUTH = [
  'jeongeup', 'jangseong', 'gwangju', 'naju', 'muan', 'mokpo',
] satisfies RouteNodeId[];

const JEOLLA_KTX = [
  'jeonju', 'namwon', 'suncheon', 'yulchon', 'yeosu_airport', 'yeocheon', 'yeosu',
] satisfies RouteNodeId[];

const GANGNEUNG_KTX = [
  'seoul', 'yangpyeong', 'wonju', 'jinbu', 'gangneung',
] satisfies RouteNodeId[];

const YEONGDONG_EXPRESSWAY = [
  'seoul', 'hanam', 'gwangju_gyeonggi', 'yeoju', 'wonju', 'dunnae', 'pyeongchang', 'jinbu',
  'daegwallyeong', 'gangneung',
] satisfies RouteNodeId[];

const DONGHAE_NORTH = ['sokcho', 'yangyang', 'jumunjin', 'gangneung'] satisfies RouteNodeId[];
const DONGHAE_SOUTH = [
  'gangneung', 'donghae', 'samcheok', 'imwon', 'uljin', 'pyeonghae', 'yeonghae', 'yeongdeok',
  'heunghae', 'pohang', 'yeonil', 'namgyeongju', 'ulsan', 'onsan', 'gijang', 'haeundae',
  'gwangalli', 'busan',
] satisfies RouteNodeId[];

const NAMHAE_EXPRESSWAY = [
  'busan', 'pus_airport', 'changwon', 'haman', 'jinju', 'sacheon', 'hadong', 'gwangyang',
  'suncheon', 'beolgyo', 'boseong', 'jangheung', 'gangjin', 'yeongam', 'illo',
  'muan', 'mokpo',
] satisfies RouteNodeId[];

const SEOHAEAN_APPROACH = ['pyeongtaek', 'anjung', 'poseung'] satisfies RouteNodeId[];
const SEOHAE_BRIDGE = ['poseung', 'songak'] satisfies RouteNodeId[];
const SEOHAEAN_EXPRESSWAY = [
  'songak', 'dangjin', 'hongseong', 'daecheon', 'seocheon', 'gunsan', 'mangyeong', 'gimje',
  'jeongeup',
] satisfies RouteNodeId[];

const JEJU_RING = [
  'cju_airport', 'aewol', 'hallim', 'hangyeong', 'moseulpo', 'jungmun', 'seogwipo', 'namwon_jeju',
  'pyoseon', 'seongsan', 'gimnyeong', 'hamdeok', 'jeju_city', 'cju_airport',
] satisfies RouteNodeId[];

const KYUSHU_SHINKANSEN_NORTH = [
  'hakata', 'hakata_minami', 'shin_tosu', 'kurume', 'chikugo_funagoya', 'shin_omuta',
  'shin_tamana', 'ueki', 'kumamoto_station',
] satisfies RouteNodeId[];
const KYUSHU_SHINKANSEN_SOUTH = [
  'kumamoto_station', 'shin_yatsushiro', 'shin_minamata', 'izumi', 'sendai_kagoshima',
  'kagoshima_chuo',
] satisfies RouteNodeId[];

const NAGASAKI_LINE = ['shin_tosu', 'saga', 'kohoku', 'takeo_onsen'] satisfies RouteNodeId[];
const NISHI_KYUSHU_SHINKANSEN = [
  'takeo_onsen', 'ureshino', 'shin_omura', 'isahaya', 'nagasaki',
] satisfies RouteNodeId[];

const NIPPO_LINE_NORTH = [
  'hakata', 'kashii', 'akama', 'orio', 'kurosaki', 'kokura', 'yukuhashi', 'shiida', 'buzen',
  'nakatsu', 'usa', 'kitsuki', 'hiji', 'bungo_toyooka', 'kamegawa', 'beppu_station',
] satisfies RouteNodeId[];
const BEPPU_BAY_LINE = [
  'beppu_station', 'higashi_beppu', 'nishi_oita', 'oita',
] satisfies RouteNodeId[];
const NIPPO_LINE_SOUTH = [
  'oita', 'usuki', 'tsukumi', 'saiki', 'sotaro', 'nobeoka', 'hyuga', 'takanabe', 'miyazaki',
  'tano', 'miyakonojo', 'kokubu', 'kajiki', 'shigetomi', 'ryugamizu', 'kagoshima_chuo',
] satisfies RouteNodeId[];

const HOHI_LINE_EAST = [
  'aso_station', 'miyaji', 'bungo_taketa', 'miemachi', 'oita',
] satisfies RouteNodeId[];
const ROUTE_57 = [
  'suizenji', 'kumamoto_ic', 'higo_ozu', 'tateno', 'akamizu', 'aso_station',
] satisfies RouteNodeId[];
const YAMANAMI_HIGHWAY = [
  'aso_station', 'daikanbo', 'senomoto', 'kurokawa', 'makinoto', 'chojabaru', 'handa_kogen',
  'yufuin_station', 'sagiridai', 'beppu_ropeway', 'suginoi', 'beppu_station',
] satisfies RouteNodeId[];
const KYUDAI_LINE = [
  'yufuin_station', 'bungo_mori', 'amagase', 'hita', 'chikugo_yoshii', 'kurume',
] satisfies RouteNodeId[];
const KYUSHU_EXPRESSWAY_SOUTH = [
  'kumamoto_ic', 'shin_yatsushiro', 'hitoyoshi', 'ebino', 'koj_airport', 'kajiki',
] satisfies RouteNodeId[];

const SANYO_SHINKANSEN_KYUSHU = [
  'hakata', 'miyawaka', 'kokura', 'kokura_east', 'moji', 'moji_portal',
] satisfies RouteNodeId[];
const KANMON_TUNNEL = ['moji_portal', 'shimonoseki_portal'] satisfies RouteNodeId[];
const SANYO_SHINKANSEN = [
  'shimonoseki_portal', 'shin_shimonoseki', 'chofu', 'asa', 'shin_yamaguchi', 'tokuyama',
  'iwakuni', 'otake', 'hatsukaichi', 'nishi_hiroshima', 'hiroshima', 'higashihiroshima', 'mihara',
  'fukuyama', 'kurashiki', 'okayama', 'aioi', 'himeji', 'nishi_akashi', 'shin_kobe', 'shin_osaka',
] satisfies RouteNodeId[];
const TOKAIDO_SHINKANSEN = [
  'shin_osaka', 'kyoto', 'otsu', 'omihachiman', 'maibara', 'gifu_hashima', 'nagoya',
  'mikawa_anjo', 'toyohashi', 'hamamatsu', 'kakegawa', 'shizuoka', 'yui', 'shin_fuji', 'mishima',
  'atami', 'odawara', 'shin_yokohama', 'shinagawa', 'tokyo',
] satisfies RouteNodeId[];

const KANMON_APPROACH = ['kokura', 'kokura_east', 'moji', 'mojiko_ic'] satisfies RouteNodeId[];
const KANMON_BRIDGE = ['mojiko_ic', 'dannoura'] satisfies RouteNodeId[];
const SANYO_EXPRESSWAY = [
  'dannoura', 'ozuki', 'mine', 'yamaguchi_ic', 'hofu', 'shunan', 'kuga', 'iwakuni_ic',
  'hatsukaichi_ic', 'hiroshima', 'saijo_hiroshima', 'mihara_kui', 'fukuyama_ic',
  'kurashiki_ic', 'okayama', 'bizen', 'tatsuno', 'himeji_ic', 'miki', 'shin_kobe', 'ashiya',
  'shin_osaka',
] satisfies RouteNodeId[];
const TOMEI_EXPRESSWAY = [
  'shin_osaka', 'ibaraki', 'oyamazaki', 'kyoto', 'kusatsu', 'yokaichi', 'hikone', 'sekigahara',
  'ichinomiya', 'nagoya', 'toyota_jct', 'toyokawa', 'hamamatsu_ic', 'kikugawa', 'yaizu',
  'utsunoya', 'shizuoka_ic', 'yui', 'fuji_ic', 'gotemba', 'matsuda', 'atsugi', 'machida', 'yoga', 'tokyo',
] satisfies RouteNodeId[];
const HIGASHI_KANTO_EXPRESSWAY = [
  'tokyo', 'tokyo_disney', 'funabashi', 'miyanogi', 'sakura_ic', 'nrt_airport',
] satisfies RouteNodeId[];

const SETO_APPROACH = ['okayama', 'kojima'] satisfies RouteNodeId[];
const SETO_OHASHI = ['kojima', 'sakaide'] satisfies RouteNodeId[];
const SHIKOKU_LOOP = [
  'takamatsu', 'sakaide', 'kanonji', 'kawanoe', 'niihama', 'saijo', 'matsuyama', 'kumakogen', 'sakawa',
  'kochi', 'otoyo', 'awa_ikeda', 'mima', 'tokushima', 'naruto', 'naruto_bridge',
] satisfies RouteNodeId[];
const TAKAMATSU_EXPRESSWAY = [
  'takamatsu', 'higashikagawa', 'hiketa', 'naruto',
] satisfies RouteNodeId[];
const ONARUTO_BRIDGE = ['naruto_bridge', 'awaji_south'] satisfies RouteNodeId[];
const AWAJI_EXPRESSWAY = [
  'awaji_south', 'sumoto', 'tsuna', 'awaji_north',
] satisfies RouteNodeId[];
const AKASHI_KAIKYO_BRIDGE = ['awaji_north', 'tarumi'] satisfies RouteNodeId[];
const KOBE_AWAJI_LINK = ['tarumi', 'suma', 'shin_kobe'] satisfies RouteNodeId[];

const HOKURIKU_SHINKANSEN = [
  'omiya', 'kumagaya', 'takasaki', 'karuizawa', 'ueda', 'nagano', 'iiyama', 'joetsu', 'itoigawa',
  'kurobe', 'uozu', 'namerikawa', 'toyama', 'takaoka', 'kanazawa', 'komatsu', 'fukui', 'tsuruga',
] satisfies RouteNodeId[];
const KOSEI_LINE = ['tsuruga', 'makino', 'katata', 'otsu'] satisfies RouteNodeId[];
const TAKAYAMA_HIGHWAY = [
  'nagoya', 'ichinomiya', 'mino', 'gujo', 'shokawa', 'hida_kiyomi', 'takayama', 'furukawa_hida',
  'inotani', 'toyama',
] satisfies RouteNodeId[];
const SHIRAKAWAGO_HIGHWAY = [
  'hida_kiyomi', 'shirakawago', 'gokayama', 'oyabe', 'kanazawa',
] satisfies RouteNodeId[];

const TOHOKU_SHINKANSEN = [
  'tokyo', 'omiya', 'oyama', 'utsunomiya', 'nasu', 'koriyama', 'fukushima', 'shiroishi', 'sendai',
  'furukawa', 'ichinoseki', 'kitakami', 'morioka',
] satisfies RouteNodeId[];
const TOHOKU_SHINKANSEN_NORTH = [
  'morioka', 'ninohe', 'hachinohe', 'shichinohe', 'shin_aomori',
] satisfies RouteNodeId[];
const SEIKAN_APPROACH = ['shin_aomori', 'okutsugaru', 'tappi'] satisfies RouteNodeId[];
const SEIKAN_TUNNEL = ['tappi', 'seikan_tunnel', 'yoshioka'] satisfies RouteNodeId[];
const HOKKAIDO_SHINKANSEN = ['yoshioka', 'kikonai', 'shin_hakodate'] satisfies RouteNodeId[];
const HOKUTO_LINE = [
  'shin_hakodate', 'onuma', 'mori', 'yakumo', 'kunnui', 'oshamambe', 'shizukari', 'toyoura',
  'toya', 'date', 'muroran', 'noboribetsu', 'shiraoi', 'tomakomai', 'cts_airport',
  'kitahiroshima', 'sapporo', 'zenibako', 'asari', 'otaru',
] satisfies RouteNodeId[];
const HAKODATE_BRANCH = ['shin_hakodate', 'goryokaku', 'hakodate'] satisfies RouteNodeId[];
const DOO_EXPRESSWAY = [
  'sapporo', 'iwamizawa', 'takikawa', 'fukagawa', 'asahikawa',
] satisfies RouteNodeId[];
const FURANO_LINE = ['asahikawa', 'biei', 'furano'] satisfies RouteNodeId[];
const DOTO_EXPRESSWAY = [
  'cts_airport', 'yubari', 'tomamu', 'obihiro', 'ikeda', 'shiranuka',
  'otanoshike', 'kushiro',
] satisfies RouteNodeId[];

const OKINAWA_WEST_COAST = [
  'urasoe', 'american_village', 'yomitan', 'nakadomari', 'onna', 'kise', 'kyoda', 'nago', 'motobu',
  'churaumi',
] satisfies RouteNodeId[];

/**
 * Land connections only. Edges cross the sea solely where a real bridge or tunnel does. Railways
 * between big cities also count as roads, because a national road runs beside each of them.
 */
export const ROUTE_EDGES: RouteEdge[] = [
  // Incheon Airport Expressway and AREX
  ...corridor(
    ['rail', 'highway'],
    'seoul', 'mapo', 'banghwa_bridge', 'gimpo', 'incheon_expressway', 'cheongna',
    'yeongjong_bridge', 'yeongjong_bridge_west', 'yeongjong_jct', 'icn_t1',
  ),
  // Gyeongbu KTX and Gyeongbu Expressway
  ...corridor(['shinkansen', 'rail', 'road'], ...GYEONGBU_KTX),
  ...corridor(['highway'], ...GYEONGBU_EXPRESSWAY),
  ...corridor(['road'], 'suwon', 'suwon_ic'),
  ...corridor(['road'], 'ulsan_station', 'eonyang'),

  // Seoul city and Gimpo Airport
  ...corridor(['rail', 'road'], 'gimpo', 'gmp', 'mapo', 'hongdae', 'seoul_station', 'seoul'),
  ...corridor(['rail', 'road'], 'seoul', 'myeongdong', 'seoul_station', 'gangnam', 'suwon'),

  // Busan and Gyeongju
  ...corridor(['rail', 'road'], 'busan_station', 'gwangalli'),
  ...corridor(['road'], 'busan_station', 'gamcheon'),
  ...corridor(['road'], 'pus_airport', 'gamcheon'),
  ...corridor(['rail', 'road'], 'gyeongju_station', 'gyeongju_city', 'bulguksa'),

  // Honam KTX and Honam Expressway
  ...corridor(['shinkansen', 'rail', 'highway'], ...HONAM_LINE_NORTH),
  ...corridor(['highway'], ...HONAM_LINE_MIDDLE),
  ...corridor(['shinkansen', 'rail', 'highway'], 'iksan', 'jeongeup'),
  ...corridor(['shinkansen', 'rail', 'highway'], ...HONAM_LINE_SOUTH),
  ...corridor(['shinkansen', 'rail', 'highway'], ...JEOLLA_KTX),
  // Namhae and Seohaean Expressways
  ...corridor(['rail', 'highway'], ...NAMHAE_EXPRESSWAY),
  ...corridor(['rail', 'highway'], 'gwangju', 'suncheon'),
  ...corridor(['highway'], 'changwon', 'daegu'),
  ...corridor(['highway'], ...SEOHAEAN_APPROACH),
  ...corridor(['highway'], ...SEOHAE_BRIDGE),
  ...corridor(['highway'], ...SEOHAEAN_EXPRESSWAY),

  // Gangneung KTX and Yeongdong Expressway
  ...corridor(['shinkansen', 'rail', 'road'], ...GANGNEUNG_KTX),
  ...corridor(['highway'], ...YEONGDONG_EXPRESSWAY),
  ...corridor(['road'], 'gangneung', 'gyeongpo', 'jumunjin'),
  ...corridor(['highway'], ...DONGHAE_NORTH),
  ...corridor(['road'], 'yangyang', 'seoraksan', 'sokcho'),
  ...corridor(['rail', 'highway'], 'seoul', 'chuncheon'),
  ...corridor(['highway'], 'chuncheon', 'inje', 'yangyang'),
  // Donghae and Jungang Lines
  ...corridor(['rail', 'highway'], ...DONGHAE_SOUTH),
  ...corridor(['rail', 'highway'], 'pohang', 'gyeongju_city'),
  ...corridor(
    ['rail', 'highway'],
    'wonju', 'jecheon', 'yeongju', 'andong',
  ),
  ...corridor(['rail', 'road'], 'andong', 'gyeongju_station'),
  ...corridor(['highway'], 'andong', 'daegu'),

  // Jeju coastal loop, Route 1100 and Route 516
  ...corridor(['highway', 'road'], ...JEJU_RING),
  ...corridor(['road'], 'cju_airport', 'eorimok', 'jungmun'),
  ...corridor(['road'], 'cju_airport', 'seongpanak', 'seogwipo'),

  // Fukuoka subway Airport Line and the streets above it
  ...corridor(['rail', 'road'], 'fuk_airport', 'higashi_hie', 'hakata'),
  ...corridor(['road'], 'hakata', 'canal_city', 'nakasu'),
  ...corridor(['rail', 'road'], 'hakata', 'nakasu', 'tenjin', 'ohori_park', 'nishijin'),
  ...corridor(['road'], 'nishijin', 'momochi'),
  // Nishitetsu Tenjin-Omuta / Dazaifu Line and the Dazaifu direct bus
  ...corridor(['rail', 'road'], 'tenjin', 'ohashi', 'kasuga', 'futsukaichi', 'dazaifu'),
  ...corridor(['rail', 'road'], 'hakata', 'ohashi'),
  ...corridor(['rail', 'highway'], 'futsukaichi', 'shin_tosu'),

  // Kyushu Shinkansen, inland all the way: never across the Ariake Sea
  ...corridor(['shinkansen', 'rail', 'highway'], ...KYUSHU_SHINKANSEN_NORTH),
  ...corridor(['highway'], 'ueki', 'kumamoto_ic'),

  // Kumamoto city tram
  ...corridor(
    ['rail', 'road'],
    'kumamoto_station', 'karashimacho', 'josaien', 'kumamoto_castle', 'shimotori', 'suizenji',
  ),
  ...corridor(['rail', 'road'], 'karashimacho', 'shimotori'),

  // Route 57 and JR Hohi Line
  ...corridor(['rail', 'highway'], ...ROUTE_57),
  ...corridor(['road'], 'akamizu', 'kusasenri', 'aso_station'),
  ...corridor(['rail', 'road'], ...HOHI_LINE_EAST),

  // Yamanami Highway (Kyushu Odan Bus), then Bus 36 over the Tsurumidake pass
  ...corridor(['highway'], ...YAMANAMI_HIGHWAY),
  ...corridor(['road'], 'yufuin_station', 'kinrin_lake'),
  ...corridor(['road'], 'beppu_station', 'kannawa', 'chinoike', 'kamegawa'),
  ...corridor(['road'], 'kannawa', 'suginoi'),

  // Limited Express Sonic, with Route 10 / Route 3 alongside
  ...corridor(['rail', 'road'], ...NIPPO_LINE_NORTH),
  ...corridor(['rail', 'road'], ...BEPPU_BAY_LINE),

  // Yufuin no Mori and Oita Expressway
  ...corridor(['rail', 'highway'], ...KYUDAI_LINE),

  // Kyushu Shinkansen to Kagoshima
  ...corridor(['shinkansen', 'rail'], ...KYUSHU_SHINKANSEN_SOUTH),
  ...corridor(['road'], 'kagoshima_chuo', 'shiroyama'),
  // Kyushu and Miyazaki Expressways
  ...corridor(['highway'], ...KYUSHU_EXPRESSWAY_SOUTH),
  ...corridor(['highway'], 'ebino', 'miyazaki'),
  ...corridor(['road'], 'kumamoto_ic', 'kmj_airport', 'higo_ozu'),
  // Nippo Line down the east coast, and the Oita Airport road
  ...corridor(['rail', 'highway'], ...NIPPO_LINE_SOUTH),
  ...corridor(['road'], 'kokubu', 'koj_airport'),
  ...corridor(['road'], 'kitsuki', 'oit_airport'),

  // Nishi-Kyushu Shinkansen, relayed from Shin-Tosu
  ...corridor(['rail', 'highway'], ...NAGASAKI_LINE),
  ...corridor(['shinkansen', 'rail', 'highway'], ...NISHI_KYUSHU_SHINKANSEN),
  ...corridor(['rail', 'road'], 'nagasaki', 'glover_garden'),
  ...corridor(['rail', 'highway'], 'takeo_onsen', 'sasebo'),
  ...corridor(
    ['rail', 'road'],
    'nishijin', 'itoshima', 'chikuzen_fukae', 'hamasaki', 'karatsu', 'saga',
  ),

  // Sanyo Shinkansen through the Kanmon Tunnel, and the expressway over the Kanmon Bridge
  ...corridor(['shinkansen'], ...SANYO_SHINKANSEN_KYUSHU),
  ...corridor(['shinkansen', 'rail'], ...KANMON_TUNNEL),
  ...corridor(['rail', 'road'], 'kokura', 'kokura_east', 'moji', 'moji_portal'),
  ...corridor(['rail', 'road'], 'shimonoseki_portal', 'shimonoseki', 'dannoura'),
  ...corridor(['shinkansen', 'rail', 'road'], ...SANYO_SHINKANSEN),
  ...corridor(['highway'], ...KANMON_APPROACH),
  ...corridor(['highway'], ...KANMON_BRIDGE),
  ...corridor(['highway'], ...SANYO_EXPRESSWAY),
  ...corridor(['rail', 'road'], 'otake', 'miyajimaguchi', 'hatsukaichi'),

  // San'in Line and the lines crossing Chugoku
  ...corridor(
    ['rail', 'road'],
    'shin_yamaguchi', 'hagi', 'masuda', 'hamada', 'izumo', 'matsue', 'yonago', 'tottori',
    'toyooka', 'fukuchiyama', 'kyoto',
  ),
  ...corridor(['rail', 'highway'], 'okayama', 'yonago'),
  ...corridor(['rail', 'highway'], 'himeji', 'tottori'),

  // Shikoku, joined to Honshu by the Seto Ohashi in the west and by Awaji Island in the east
  ...corridor(['rail', 'highway'], ...SETO_APPROACH),
  ...corridor(['rail', 'highway'], ...SETO_OHASHI),
  ...corridor(['rail', 'highway'], ...SHIKOKU_LOOP),
  ...corridor(['rail', 'highway'], 'awa_ikeda', 'kawanoe'),
  ...corridor(['rail', 'highway'], ...TAKAMATSU_EXPRESSWAY),
  // Kobe-Awaji-Naruto Expressway. No railway crosses Awaji Island.
  ...corridor(['highway'], ...ONARUTO_BRIDGE),
  ...corridor(['highway'], ...AWAJI_EXPRESSWAY),
  ...corridor(['highway'], ...AKASHI_KAIKYO_BRIDGE),
  ...corridor(['highway'], ...KOBE_AWAJI_LINK),
  ...corridor(['road'], 'nishi_akashi', 'tarumi'),

  // Kansai Airport, Osaka and Kobe
  ...corridor(
    ['rail', 'highway'],
    'kix_airport', 'rinku_town', 'kishiwada', 'sakai', 'namba',
  ),
  ...corridor(['rail', 'road'], 'sakai', 'tennoji', 'namba'),
  ...corridor(['rail', 'highway'], 'rinku_town', 'wakayama', 'shirahama'),
  ...corridor(['rail', 'road'], 'namba', 'umeda', 'shin_osaka'),
  ...corridor(['rail', 'road'], 'tennoji', 'osaka_castle', 'umeda', 'nishikujo', 'usj'),
  ...corridor(['road'], 'namba', 'osaka_castle'),
  ...corridor(['rail', 'road'], 'namba', 'nishikujo'),
  ...corridor(
    ['rail', 'road'],
    'umeda', 'nishinomiya', 'sannomiya', 'kobe_harborland', 'nishi_akashi',
  ),
  // Hanshin Expressway Bayshore Route
  ...corridor(['highway'], 'sakai', 'usj', 'nishinomiya'),
  ...corridor(['rail', 'road'], 'shin_kobe', 'sannomiya'),

  // Kyoto, Nara and Ise
  ...corridor(['road'], 'kyoto', 'kiyomizudera', 'fushimi_inari'),
  ...corridor(['rail', 'road'], 'kyoto', 'fushimi_inari', 'uji', 'nara'),
  ...corridor(['rail', 'road'], 'kyoto', 'arashiyama'),
  ...corridor(['rail', 'highway'], 'namba', 'nara'),
  ...corridor(['rail', 'highway'], 'nara', 'iga', 'kameyama', 'nagoya'),
  ...corridor(['rail', 'highway'], 'kameyama', 'tsu', 'matsusaka', 'ise'),

  // Tokaido Shinkansen, Meishin and Tomei Expressways
  ...corridor(['shinkansen', 'rail', 'road'], ...TOKAIDO_SHINKANSEN),
  ...corridor(['highway'], ...TOMEI_EXPRESSWAY),

  // Chubu Airport, Takayama Line, Tokai-Hokuriku Expressway and Chuo Line
  ...corridor(['rail', 'highway'], 'chubu_airport', 'tokoname', 'ota_aichi', 'nagoya'),
  ...corridor(['rail', 'highway'], 'nagoya', 'gifu'),
  ...corridor(['rail', 'road'], 'gifu', 'gero', 'takayama'),
  ...corridor(['rail', 'road'], 'takayama', 'furukawa_hida', 'inotani', 'toyama'),
  ...corridor(['highway'], ...TAKAYAMA_HIGHWAY),
  ...corridor(['highway'], ...SHIRAKAWAGO_HIGHWAY),
  ...corridor(['highway'], 'gifu', 'mino'),
  ...corridor(
    ['rail', 'highway'],
    'nagoya', 'nakatsugawa', 'shiojiri', 'matsumoto', 'nagano',
  ),
  ...corridor(
    ['rail', 'highway'],
    'shiojiri', 'kofu', 'otsuki', 'hachioji', 'shinjuku',
  ),
  ...corridor(['highway'], 'matsumoto', 'takayama'),

  // Hokuriku Shinkansen, met by the Thunderbird and Shirasagi limited expresses at Tsuruga
  ...corridor(['shinkansen', 'rail', 'highway'], ...HOKURIKU_SHINKANSEN),
  ...corridor(['rail', 'highway'], ...KOSEI_LINE),
  ...corridor(['rail', 'highway'], 'maibara', 'tsuruga'),

  // Hakone and Mt. Fuji
  ...corridor(['rail', 'road'], 'odawara', 'hakone_yumoto'),
  ...corridor(['road'], 'hakone_yumoto', 'hakone', 'mishima'),
  ...corridor(['road'], 'hakone', 'gotemba'),
  ...corridor(['highway'], 'odawara', 'matsuda'),
  ...corridor(['highway'], 'gotemba', 'fujiyoshida'),
  ...corridor(['rail', 'highway'], 'otsuki', 'fujiyoshida', 'kawaguchiko'),

  // Yokohama, Kamakura and Haneda Airport
  ...corridor(
    ['rail', 'road'],
    'odawara', 'hiratsuka', 'ofuna', 'yokohama', 'shinagawa',
  ),
  ...corridor(['rail', 'road'], 'ofuna', 'kamakura'),
  ...corridor(['rail', 'road'], 'shin_yokohama', 'yokohama'),
  ...corridor(['road'], 'shin_yokohama', 'machida'),
  ...corridor(['rail', 'highway'], 'hnd_airport', 'shinagawa'),
  ...corridor(['rail', 'highway'], 'hnd_airport', 'yokohama'),

  // Central Tokyo
  ...corridor(['rail', 'road'], 'shinagawa', 'shibuya', 'shinjuku', 'tokyo'),
  ...corridor(['rail', 'road'], 'shinagawa', 'tokyo_tower', 'tokyo'),
  ...corridor(['rail', 'road'], 'shibuya', 'tokyo_tower'),
  ...corridor(['rail', 'road'], 'yoga', 'shibuya'),
  ...corridor(['rail', 'road'], 'tokyo', 'ueno', 'asakusa', 'skytree'),

  // Narita Express, Keisei Skyliner and Higashi-Kanto Expressway
  ...corridor(['rail'], 'tokyo_disney', 'funabashi'),
  ...corridor(['rail'], 'tokyo', 'tokyo_disney'),
  ...corridor(['rail'], 'tokyo', 'funabashi'),
  ...corridor(['rail', 'highway'], 'funabashi', 'chiba', 'nrt_airport'),
  ...corridor(['rail'], 'ueno', 'shin_kamagaya', 'inba', 'nrt_airport'),
  ...corridor(['highway'], ...HIGASHI_KANTO_EXPRESSWAY),

  // Tohoku Shinkansen and Tohoku Expressway
  ...corridor(['shinkansen', 'rail', 'highway'], ...TOHOKU_SHINKANSEN),
  ...corridor(['shinkansen', 'rail', 'highway'], 'ueno', 'omiya'),
  ...corridor(['shinkansen', 'rail'], ...TOHOKU_SHINKANSEN_NORTH),
  ...corridor(['highway'], 'morioka', 'hirosaki', 'shin_aomori'),
  ...corridor(['rail', 'highway'], 'utsunomiya', 'nikko'),
  ...corridor(['rail', 'highway'], 'ueno', 'mito', 'iwaki', 'sendai'),
  ...corridor(['shinkansen', 'rail', 'highway'], 'fukushima', 'yamagata'),
  ...corridor(['rail', 'highway'], 'sendai', 'yamagata'),
  ...corridor(['shinkansen', 'rail', 'highway'], 'morioka', 'akita'),
  ...corridor(['rail', 'highway'], 'akita', 'hirosaki', 'shin_aomori'),
  // Joetsu Shinkansen and Kan-Etsu Expressway
  ...corridor(
    ['shinkansen', 'rail', 'highway'],
    'takasaki', 'echigo_yuzawa', 'nagaoka', 'niigata',
  ),
  ...corridor(['rail', 'highway'], 'joetsu', 'nagaoka'),
  ...corridor(['highway'], 'koriyama', 'niigata'),

  // Hokkaido Shinkansen through the Seikan Tunnel. Cars board a ferry on the same line.
  ...corridor(['shinkansen', 'rail', 'road'], ...SEIKAN_APPROACH),
  ...corridor(['shinkansen', 'rail', 'road'], ...SEIKAN_TUNNEL),
  ...corridor(['shinkansen', 'rail', 'road'], ...HOKKAIDO_SHINKANSEN),
  ...corridor(['rail', 'road'], ...HAKODATE_BRANCH, 'mount_hakodate'),
  // Limited Express Hokuto around Uchiura Bay, and the Hakodate Line through Niseko
  ...corridor(['rail', 'highway'], ...HOKUTO_LINE),
  ...corridor(['rail', 'road'], 'oshamambe', 'kutchan', 'otaru'),
  ...corridor(['rail', 'highway'], ...DOO_EXPRESSWAY),
  ...corridor(['rail', 'road'], ...FURANO_LINE, 'takikawa'),
  ...corridor(['road'], 'biei', 'blue_pond', 'furano'),
  ...corridor(['rail', 'highway'], ...DOTO_EXPRESSWAY),
  ...corridor(['road'], 'furano', 'tomamu'),
  ...corridor(['rail', 'highway'], 'asahikawa', 'kitami', 'abashiri'),
  ...corridor(['rail', 'road'], 'asahikawa', 'nayoro', 'wakkanai'),

  // Okinawa Expressway, Yui Rail and Route 58
  ...corridor(['rail', 'highway'], 'oka_airport', 'kokusai_dori', 'urasoe'),
  ...corridor(['highway'], 'urasoe', 'okinawa_minami', 'ishikawa', 'ginoza', 'kyoda', 'nago'),
  ...corridor(['road'], ...OKINAWA_WEST_COAST),
  ...corridor(['road'], 'american_village', 'okinawa_minami'),
];

/* -------------------------------------------------------------------------- */
/* Islands                                                                     */
/* -------------------------------------------------------------------------- */

/** Mapped islands without a bridge or tunnel to the rest of their country. */
const SEPARATE_ISLANDS = new Map([
  ['jeju', 'jeju'],
  ['marado', 'marado'],
  ['baengnyeongdo', 'baengnyeongdo'],
  ['ulleungdo', 'ulleungdo'],
  ['dokdo-seodo', 'dokdo'],
  ['dokdo-dongdo', 'dokdo'],
  ['sado', 'sado'],
  ['tsushima', 'tsushima'],
  ['okinawa', 'okinawa'],
  ['miyako', 'miyako'],
  ['ishigaki', 'ishigaki'],
]);

/** Amakusa (two islands), Hirado and Suo-Oshima have road bridges to Kyushu or Honshu. */
const BRIDGED_JAPAN_ISLANDS: LatLng[] = [
  [32.45, 130.34],
  [32.37, 130.08],
  [33.29, 129.45],
  [33.9, 132.33],
];

/** Stops further than this from every coastline are on an islet the map does not show. */
const MAX_OFFSHORE_DEGREES = 0.2;
/** Two stops on unmapped islets share an island when they are this close. */
const SAME_ISLET_DEGREES = 0.35;

interface Landmass {
  /** Landmasses joined by a bridge or tunnel share one id. */
  island: string;
  points: GeoPolygonData['points'];
  west: number;
  east: number;
  south: number;
  north: number;
}

const LANDMASSES: Landmass[] = GEO_POLYGONS.map(({ country, name, points }, index) => {
  const lngs = points.map(([lng]) => lng);
  const lats = points.map(([, lat]) => lat);
  const box = {
    west: Math.min(...lngs),
    east: Math.max(...lngs),
    south: Math.min(...lats),
    north: Math.max(...lats),
  };

  let island: string = SEPARATE_ISLANDS.get(name) ?? country;
  if (name === 'japan-island') {
    const bridged = BRIDGED_JAPAN_ISLANDS.some(
      ([lat, lng]) => lat > box.south && lat < box.north && lng > box.west && lng < box.east,
    );
    if (!bridged) island = `island-${index}`;
  }
  return { island, points, ...box };
});

/** Distance to a landmass in degrees of latitude, 0 anywhere on it. */
function distanceToLandmass(lat: number, lng: number, { points }: Landmass): number {
  const lngScale = Math.cos((lat * Math.PI) / 180);
  let inside = false;
  let nearest = Infinity;
  points.forEach(([lngA, latA], index) => {
    const [lngB, latB] = points[(index + 1) % points.length];
    if (latA > lat !== latB > lat && lng < lngA + ((lat - latA) / (latB - latA)) * (lngB - lngA)) {
      inside = !inside;
    }
    const ax = (lngA - lng) * lngScale;
    const ay = latA - lat;
    const dx = (lngB - lngA) * lngScale;
    const dy = latB - latA;
    const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(ax + dx * t, ay + dy * t));
  });
  return inside ? 0 : nearest;
}

/** Island a place is on, allowing for piers and airports just off the coast. Null out at sea. */
function islandAt(lat: number, lng: number): string | null {
  let island: string | null = null;
  let nearest = MAX_OFFSHORE_DEGREES;
  const lngReach = MAX_OFFSHORE_DEGREES / Math.cos((lat * Math.PI) / 180);
  for (const landmass of LANDMASSES) {
    if (
      lat < landmass.south - MAX_OFFSHORE_DEGREES ||
      lat > landmass.north + MAX_OFFSHORE_DEGREES ||
      lng < landmass.west - lngReach ||
      lng > landmass.east + lngReach
    ) {
      continue;
    }
    const distance = distanceToLandmass(lat, lng, landmass);
    if (distance < nearest) {
      nearest = distance;
      island = landmass.island;
    }
    if (distance === 0) break;
  }
  return island;
}

/** True when one can travel between two spots without leaving the ground. */
function areLinkedByLand(from: Ground, to: Ground): boolean {
  const start = sceneToLatLon(...from);
  const end = sceneToLatLon(...to);
  const island = islandAt(start.lat, start.lng);
  if (island !== islandAt(end.lat, end.lng)) return false;
  return (
    island !== null ||
    Math.hypot(start.lat - end.lat, start.lng - end.lng) < SAME_ISLET_DEGREES
  );
}

/* -------------------------------------------------------------------------- */
/* Shared geometry                                                             */
/* -------------------------------------------------------------------------- */

const ROUTE_CLEARANCE = 0.09;
const WALK_CLEARANCE = 0.08;
const CORRIDOR_CLEARANCE = 0.04;
const SEA_ROUTE_Y = 0.08;
/** Longest gap between waypoints, so routes keep hugging the mountains between two nodes. */
const MAX_STEP = 0.25;
/** Waypoints closer than this are merged. About 90 m on the map. */
const MIN_GAP = 0.005;

function toGround([lat, lng]: LatLng): Ground {
  return latLonToXZ(lat, lng);
}

function distance3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Walks a ground polyline in even steps, lifted onto the terrain. */
function drapeOnTerrain(path: Ground[], clearance: number, maxStep = MAX_STEP): Vec3[] {
  const result: Vec3[] = [];
  path.forEach(([x, z], index) => {
    const [startX, startZ] = path[Math.max(0, index - 1)];
    const steps = Math.max(1, Math.ceil(Math.hypot(x - startX, z - startZ) / maxStep));
    for (let step = 1; step <= steps; step += 1) {
      const px = startX + ((x - startX) * step) / steps;
      const pz = startZ + ((z - startZ) * step) / steps;
      result.push([px, getTerrainElevationAt(px, pz) + clearance, pz]);
    }
  });
  return result;
}

/**
 * Joins the exact endpoints with the waypoints in between, dropping near-identical neighbours.
 * Always returns at least two distinct points, which is what curves need to stay free of NaN.
 */
function withEndpoints(from: Vec3, between: Vec3[], to: Vec3): Vec3[] {
  const result: Vec3[] = [[...from]];
  for (const point of between) {
    if (distance3(point, result[result.length - 1]) > MIN_GAP && distance3(point, to) > MIN_GAP) {
      result.push(point);
    }
  }
  if (result.length === 1 && distance3(from, to) <= MIN_GAP) {
    // Same place twice (e.g. lunch where the previous stop was): a tiny hop.
    result.push([from[0], from[1] + WALK_CLEARANCE, from[2]]);
  }
  result.push([...to]);
  return result;
}

/* -------------------------------------------------------------------------- */
/* Decorative lines                                                            */
/* -------------------------------------------------------------------------- */

export type CorridorKind = 'highway' | 'national' | 'rail' | 'local_rail';

export interface DecorativeCorridor {
  id: string;
  name: string;
  kind: CorridorKind;
  /** Scene positions just above the terrain. */
  points: [number, number, number][];
  /** The whole corridor runs below the seabed. */
  isTunnel?: boolean;
  /** The whole corridor is a bridge over the sea. */
  isBridge?: boolean;
}

export interface RoadRailShield {
  id: string;
  kind: CorridorKind;
  /** Short badge code, e.g. "1", "R57", "KTX", "E1", "AREX". */
  code: string;
  label: Record<Locale, string>;
  lat: number;
  lng: number;
  /** 1 = visible at regional zoom, 2 = visible at metro/city zoom. */
  tier: 1 | 2;
}

/** Longest step along the curve of a main line. */
const CORRIDOR_STEP = 0.12;

/** Curved stretches between two nodes. Lines that share a stretch follow the very same points. */
const CORRIDOR_STRETCHES = new Map<string, Ground[]>();

/** Rounds off the corners of a main line, passing exactly through every node. */
function smoothPath(nodes: RouteNodeId[]): Ground[] {
  const stops = nodes.map((node) => toGround(ROUTE_NODES[node]));
  const curve = new CatmullRomCurve3(
    stops.map(([x, z]) => new Vector3(x, 0, z)),
    false,
    'centripetal',
  );
  const path = [stops[0]];
  for (let index = 1; index < stops.length; index += 1) {
    const [from, to] = [nodes[index - 1], nodes[index]];
    let stretch = CORRIDOR_STRETCHES.get(`${from}>${to}`);
    if (!stretch) {
      const [start, end] = [stops[index - 1], stops[index]];
      const steps = Math.ceil(Math.hypot(end[0] - start[0], end[1] - start[1]) / CORRIDOR_STEP);
      stretch = [start];
      for (let step = 1; step < steps; step += 1) {
        const { x, z } = curve.getPoint((index - 1 + step / steps) / (stops.length - 1));
        stretch.push([x, z]);
      }
      stretch.push(end);
      CORRIDOR_STRETCHES.set(`${from}>${to}`, stretch);
      CORRIDOR_STRETCHES.set(`${to}>${from}`, [...stretch].reverse());
    }
    path.push(...stretch.slice(1));
  }
  return path;
}

function decorative(
  id: string,
  name: string,
  kind: DecorativeCorridor['kind'],
  nodes: RouteNodeId[],
  crossing: Pick<DecorativeCorridor, 'isTunnel' | 'isBridge'> = {},
): DecorativeCorridor {
  const points = drapeOnTerrain(smoothPath(nodes), CORRIDOR_CLEARANCE);
  return { id, name, kind, points, ...crossing };
}

/** Joins lines that start where the previous one ends. */
function join(...lines: RouteNodeId[][]): RouteNodeId[] {
  return lines.flatMap((line, index) => (index === 0 ? line : line.slice(1)));
}

/**
 * Four-tier national transport network:
 * - 'highway': Expressways (고속도로 / 高速道路)
 * - 'national': National highways & scenic routes (국도 / 国道)
 * - 'rail': High-speed rail (KTX / 신칸센)
 * - 'local_rail': Commuter metro, airport rail & conventional JR/Korail lines (전철 / 재래선)
 */
export const DECORATIVE_CORRIDORS: DecorativeCorridor[] = [
  // =========================================================================
  // South Korea — Expressways ('highway')
  // =========================================================================
  decorative('kr-icn-exp', '인천국제공항고속도로', 'highway', [
    'seoul', 'mapo', 'banghwa_bridge', 'gimpo', 'incheon_expressway', 'cheongna',
  ]),
  decorative(
    'kr-icn-exp-yeongjong-bridge', '영종대교', 'highway',
    ['cheongna', 'yeongjong_bridge', 'yeongjong_bridge_west'],
    { isBridge: true },
  ),
  decorative('kr-icn-exp-yeongjong', '인천국제공항고속도로 (영종도)', 'highway', [
    'yeongjong_bridge_west', 'yeongjong_jct', 'icn_t1',
  ]),
  decorative('kr-gyeongbu-hwy', '경부고속도로', 'highway', GYEONGBU_EXPRESSWAY),
  decorative(
    'kr-yeongdong-hwy', '영동고속도로', 'highway',
    join(YEONGDONG_EXPRESSWAY, [...DONGHAE_NORTH].reverse()),
  ),
  decorative('kr-namhae-hwy', '남해고속도로', 'highway', NAMHAE_EXPRESSWAY),
  decorative('kr-namhae-yeosu-hwy', '여수 · 순천 자동차전용도로', 'highway', [
    'suncheon', 'yulchon', 'yeosu_airport', 'yeocheon', 'yeosu',
  ]),
  decorative('kr-seohaean-approach', '서해안고속도로 (평택)', 'highway', SEOHAEAN_APPROACH),
  decorative(
    'kr-seohae-bridge', '서해대교', 'highway',
    SEOHAE_BRIDGE,
    { isBridge: true },
  ),
  decorative('kr-seohaean-hwy', '서해안고속도로', 'highway', SEOHAEAN_EXPRESSWAY),
  decorative('kr-seoul-yangyang-hwy', '서울양양고속도로', 'highway', [
    'seoul', 'chuncheon', 'inje', 'yangyang',
  ]),
  decorative('kr-jungang-hwy', '중앙고속도로', 'highway', [
    'wonju', 'jecheon', 'yeongju', 'andong', 'daegu',
  ]),

  // =========================================================================
  // South Korea — National Highways ('national')
  // =========================================================================
  decorative(
    'kr-route-7-donghae', '국도 7호선 (동해안 국도)', 'national',
    join(DONGHAE_NORTH, DONGHAE_SOUTH),
  ),
  decorative('kr-route-1-west', '국도 1호선 (목포·광주·전주·대전·수원)', 'national', [
    'mokpo', 'naju', 'gwangju', 'jeongeup', 'jeonju', 'nonsan', 'daejeon', 'cheonan', 'suwon', 'seoul',
  ]),
  decorative('kr-route-19-jirisan', '국도 19호선 (남원·순천·하동)', 'national', [
    'jeonju', 'namwon', 'suncheon', 'hadong', 'jinju',
  ]),
  decorative('kr-route-44-seorak', '국도 44·46호선 (양평·인제·설악산)', 'national', [
    'seoul', 'yangpyeong', 'inje', 'seoraksan', 'sokcho',
  ]),
  decorative('kr-jeju-ring-1132', '지방도 1132 제주 일주도로', 'national', JEJU_RING),
  decorative('kr-jeju-1100', '1100도로 (한라산 어리목 횡단)', 'national', [
    'cju_airport', 'eorimok', 'jungmun',
  ]),
  decorative('kr-jeju-516', '5·16도로 (성판악 횡단)', 'national', [
    'jeju_city', 'seongpanak', 'seogwipo',
  ]),

  // =========================================================================
  // South Korea — High-Speed Rail ('rail': KTX) & Local Rail / Metro ('local_rail')
  // =========================================================================
  decorative('kr-gyeongbu-ktx', '경부선 KTX', 'rail', GYEONGBU_KTX),
  decorative(
    'kr-honam-ktx', '호남선 KTX', 'rail',
    join(HONAM_LINE_NORTH, HONAM_LINE_MIDDLE, HONAM_LINE_SOUTH),
  ),
  decorative('kr-jeolla-ktx', '전라선 KTX', 'rail', JEOLLA_KTX),
  decorative('kr-gangneung-ktx', '강릉선 KTX', 'rail', GANGNEUNG_KTX),
  decorative('kr-arex-rail', '인천공항철도 (AREX)', 'local_rail', [
    'icn_t1', 'yeongjong_jct', 'yeongjong_bridge_west', 'yeongjong_bridge', 'cheongna', 'gmp', 'hongdae', 'seoul_station',
  ]),
  decorative('kr-seoul-metro', '수도권 전철 (서울역·명동·강남·수원)', 'local_rail', [
    'hongdae', 'seoul_station', 'myeongdong', 'gangnam', 'suwon',
  ]),
  decorative('kr-busan-metro', '부산 도시철도 (김해공항·부산역·광안리·해운대)', 'local_rail', [
    'pus_airport', 'busan_station', 'gwangalli', 'haeundae',
  ]),
  decorative('kr-donghae-local-rail', '동해선 · 중앙선 일반철도', 'local_rail', [
    'busan_station', 'ulsan_station', 'gyeongju_city', 'pohang',
  ]),
  decorative('kr-jungang-local-rail', '중앙선 KTX-이음 (청량리·원주·안동)', 'local_rail', [
    'seoul', 'yangpyeong', 'wonju', 'jecheon', 'yeongju', 'andong', 'gyeongju_city',
  ]),

  // =========================================================================
  // Kyushu — Expressways, National Highways, Shinkansen & JR Conventional Rail
  // =========================================================================
  decorative(
    'jp-kyushu-shinkansen', '규슈 신칸센', 'rail',
    join(KYUSHU_SHINKANSEN_NORTH, KYUSHU_SHINKANSEN_SOUTH),
  ),
  decorative(
    'jp-nagasaki-shinkansen', '니시큐슈 신칸센', 'rail',
    NISHI_KYUSHU_SHINKANSEN,
  ),
  decorative('jp-nagasaki-conventional', 'JR 나가사키 본선', 'local_rail', NAGASAKI_LINE),
  decorative(
    'jp-nippo-east-kyushu', 'JR 닛포 본선 (소닉 · 니치린)', 'local_rail',
    join(NIPPO_LINE_NORTH, BEPPU_BAY_LINE, NIPPO_LINE_SOUTH),
  ),
  decorative('jp-hohi-line', 'JR 호히 본선 (구마모토·아소·오이타)', 'local_rail', [
    'kumamoto_station', 'higo_ozu', 'tateno', 'akamizu', 'aso_station', ...HOHI_LINE_EAST.slice(1),
  ]),
  decorative('jp-kyudai-yufuin', 'JR 큐다이 본선 (유후인노모리)', 'local_rail', KYUDAI_LINE),
  decorative('jp-fukuoka-subway', '후쿠오카 지하철 공항선 · 니시테쓰', 'local_rail', [
    'fuk_airport', 'higashi_hie', 'hakata', 'tenjin', 'ohori_park', 'momochi',
  ]),
  decorative('jp-dazaifu-rail', '니시테쓰 다자이후선', 'local_rail', [
    'tenjin', 'ohashi', 'futsukaichi', 'dazaifu',
  ]),
  decorative(
    'jp-hohi-yamanami', '국도 57호선 · 야마나미 하이웨이', 'national',
    join(
      ['kumamoto_station', 'karashimacho', 'shimotori', 'suizenji'],
      ROUTE_57, YAMANAMI_HIGHWAY, BEPPU_BAY_LINE,
    ),
  ),
  decorative('jp-kyushu-west-r202', '국도 202·207호선 (이토시마·가라쓰·사세보·나가사키)', 'national', [
    'tenjin', 'itoshima', 'chikuzen_fukae', 'hamasaki', 'karatsu', 'sasebo', 'nagasaki',
  ]),
  decorative('jp-kyushu-east-r10', '국도 10호선 (동규슈 해안 국도)', 'national', [
    'oita', 'usuki', 'tsukumi', 'saiki', 'nobeoka', 'hyuga', 'miyazaki', 'miyakonojo', 'kagoshima_chuo',
  ]),
  decorative(
    'jp-kyushu-hwy', '규슈 자동차도 (고쿠라 · 후쿠오카 · 구마모토 · 가고시마)', 'highway',
    join(
      ['moji', 'kokura_east', 'kokura', 'miyawaka', 'hakata'],
      KYUSHU_SHINKANSEN_NORTH.slice(0, -1),
      ['ueki', 'kumamoto_ic'],
      KYUSHU_EXPRESSWAY_SOUTH,
      ['kajiki', 'kagoshima_chuo'],
    ),
  ),

  // =========================================================================
  // Sanyo & Tokaido Shinkansen ('rail') + Expressways ('highway')
  // =========================================================================
  decorative(
    'jp-sanyo-shinkansen-kyushu', '산요 신칸센 (하카타 · 고쿠라)', 'rail',
    SANYO_SHINKANSEN_KYUSHU,
  ),
  decorative(
    'jp-kanmon-tunnel', '신칸몬 터널', 'rail',
    KANMON_TUNNEL,
    { isTunnel: true },
  ),
  decorative(
    'jp-sanyo-tokaido-shinkansen', '산요 · 도카이도 신칸센', 'rail',
    join(SANYO_SHINKANSEN, TOKAIDO_SHINKANSEN),
  ),
  decorative('jp-kanmon-approach', '규슈 자동차도 (고쿠라 · 모지)', 'highway', KANMON_APPROACH),
  decorative(
    'jp-kanmon-bridge', '간몬교', 'highway',
    KANMON_BRIDGE,
    { isBridge: true },
  ),
  decorative(
    'jp-sanyo-tomei-hwy', '산요 · 메이신 · 도메이 고속도로', 'highway',
    join(SANYO_EXPRESSWAY, TOMEI_EXPRESSWAY, HIGASHI_KANTO_EXPRESSWAY),
  ),
  decorative('jp-kix-hwy', '한신 고속도로 (오사카 · 간사이공항)', 'highway', [
    'rinku_town', 'kishiwada', 'sakai', 'namba', 'umeda', 'shin_osaka',
  ]),
  decorative(
    'jp-kix-bridge', '간사이공항 스카이게이트 브리지', 'highway',
    ['kix_airport', 'rinku_town'],
    { isBridge: true },
  ),
  decorative('jp-chubu-airport-hwy', '지타반도 도로 (나고야 · 주부공항)', 'highway', [
    'nagoya', 'ota_aichi', 'tokoname',
  ]),
  decorative(
    'jp-chubu-airport-bridge', '주부공항 센트레아 대교', 'highway',
    ['tokoname', 'chubu_airport'],
    { isBridge: true },
  ),
  decorative('jp-haneda-hwy', '수도고속도로 (도쿄 · 하네다공항)', 'highway', [
    'tokyo', 'shinagawa', 'hnd_airport',
  ]),
  decorative('jp-chuo-fuji-hwy', '주오 자동차도 · 후지산', 'highway', [
    'tokyo', 'shinjuku', 'hachioji', 'otsuki', 'fujiyoshida', 'gotemba',
  ]),

  // =========================================================================
  // Western Honshu, Kansai, Chubu & Kanto — National Highways & Local Rail
  // =========================================================================
  decorative('jp-sanin-route-9', '국도 9호선 (산인 해안 · 마쓰에 · 돗토리 · 교토)', 'national', [
    'shimonoseki', 'hagi', 'masuda', 'hamada', 'izumo', 'matsue', 'yonago', 'tottori', 'toyooka', 'fukuchiyama', 'kyoto',
  ]),
  decorative('jp-kii-route-42', '국도 42호선 (와카야마 · 시라하마 · 이세)', 'national', [
    'rinku_town', 'wakayama', 'shirahama',
  ]),
  decorative('jp-ise-route-23', '국도 23·25호선 (나라 · 이세 · 나고야)', 'national', [
    'nara', 'iga', 'kameyama', 'tsu', 'matsusaka', 'ise',
  ]),
  decorative('jp-hakone-road', '국도 1호선 · 하코네 신도로', 'national', [
    'odawara', 'hakone_yumoto', 'hakone', 'gotemba',
  ]),
  decorative('jp-chuo-local-rail', 'JR 주오 본선 (나고야 · 마쓰모토 · 고후 · 신주쿠)', 'local_rail', [
    'nagoya', 'nakatsugawa', 'shiojiri', 'matsumoto', 'nagano',
  ]),
  decorative('jp-chuo-east-rail', 'JR 주오선 특급 (마쓰모토 · 고후 · 신주쿠)', 'local_rail', [
    'shiojiri', 'kofu', 'otsuki', 'hachioji', 'shinjuku',
  ]),
  decorative('jp-kansai-airport-rail', 'JR 하루카 · 난카이 라피트 (간사이공항·난바·우메다)', 'local_rail', [
    'kix_airport', 'rinku_town', 'tennoji', 'namba', 'umeda', 'shin_osaka',
  ]),
  decorative('jp-kansai-commuter-rail', 'JR 간사이선 · 한큐/게이한 (고베·오사카·교토·나라)', 'local_rail', [
    'kobe_harborland', 'sannomiya', 'nishinomiya', 'umeda', 'kyoto', 'fushimi_inari', 'uji', 'nara',
  ]),
  decorative('jp-osaka-usj-rail', 'JR 오사카 환상선 · 유메사키선', 'local_rail', [
    'namba', 'nishikujo', 'usj',
  ]),
  decorative('jp-tokyo-yamanote-metro', '도쿄 전철 (야마노테·주오·아사쿠사)', 'local_rail', [
    'shinagawa', 'shibuya', 'shinjuku', 'tokyo', 'ueno', 'asakusa', 'skytree',
  ]),
  decorative('jp-tokyo-narita-rail', '나리타 익스프레스 · 게이세이 스카이라이너', 'local_rail', [
    'tokyo', 'funabashi', 'chiba', 'nrt_airport',
  ]),
  decorative('jp-keisei-skyliner', '게이세이 스카이라이너 (우에노·나리타)', 'local_rail', [
    'ueno', 'shin_kamagaya', 'inba', 'nrt_airport',
  ]),
  decorative('jp-tokyo-kamakura-rail', 'JR 도카이도선 · 요코스카선 (요코하마·가마쿠라·오다와라)', 'local_rail', [
    'shinagawa', 'yokohama', 'ofuna', 'kamakura',
  ]),
  decorative('jp-tokaido-shonan-rail', 'JR 쇼난 신주쿠 · 도카이도선', 'local_rail', [
    'ofuna', 'hiratsuka', 'odawara',
  ]),
  decorative('jp-tokyo-bay-rail', 'JR 게이요선 · 하네다 모노레일', 'local_rail', [
    'hnd_airport', 'shinagawa', 'tokyo', 'tokyo_disney', 'funabashi',
  ]),

  // =========================================================================
  // Shikoku, joined to Honshu on both sides
  // =========================================================================
  decorative('jp-seto-approach', '세토 주오 자동차도', 'highway', SETO_APPROACH),
  decorative(
    'jp-seto-ohashi', '세토대교', 'highway',
    SETO_OHASHI,
    { isBridge: true },
  ),
  decorative('jp-shikoku-seto-awaji', '시코쿠 순환 고속도로', 'highway', SHIKOKU_LOOP),
  decorative('jp-takamatsu-hwy', '다카마쓰 자동차도', 'highway', TAKAMATSU_EXPRESSWAY),
  decorative(
    'jp-onaruto-bridge', '오나루토교', 'highway',
    ONARUTO_BRIDGE,
    { isBridge: true },
  ),
  decorative('jp-awaji-hwy', '고베 · 아와지 · 나루토 자동차도', 'highway', AWAJI_EXPRESSWAY),
  decorative(
    'jp-akashi-kaikyo-bridge', '아카시해협대교', 'highway',
    AKASHI_KAIKYO_BRIDGE,
    { isBridge: true },
  ),
  decorative('jp-kobe-awaji-hwy', '고베 · 아와지 연결도로', 'highway', KOBE_AWAJI_LINK),

  // =========================================================================
  // Hokuriku & Chubu
  // =========================================================================
  decorative(
    'jp-hokuriku-shinkansen', '호쿠리쿠 신칸센', 'rail',
    ['tokyo', ...HOKURIKU_SHINKANSEN],
  ),
  decorative('jp-kosei-thunderbird', 'JR 고세이선 (선더버드 · 쓰루가·교토)', 'local_rail', [
    ...KOSEI_LINE, 'kyoto',
  ]),
  decorative('jp-takayama-national', '국도 41호선 · JR 다카야마 본선', 'national', TAKAYAMA_HIGHWAY),
  decorative('jp-shirakawago-hwy', '도카이호쿠리쿠 자동차도 (시라카와고·가나자와)', 'highway', SHIRAKAWAGO_HIGHWAY),
  decorative('jp-joetsu-shinkansen', '조에쓰 신칸센', 'rail', [
    'takasaki', 'echigo_yuzawa', 'nagaoka', 'niigata',
  ]),

  // =========================================================================
  // Tohoku & Hokkaido
  // =========================================================================
  decorative(
    'jp-tohoku-hokkaido-shinkansen', '도호쿠 신칸센', 'rail',
    join(TOHOKU_SHINKANSEN, TOHOKU_SHINKANSEN_NORTH, SEIKAN_APPROACH),
  ),
  decorative(
    'jp-tohoku-exp', '도호쿠 자동차도 (도쿄 · 센다이 · 모리오카 · 아오모리)', 'highway',
    join(TOHOKU_SHINKANSEN, TOHOKU_SHINKANSEN_NORTH),
  ),
  decorative('jp-joban-local-rail', 'JR 조반선 · 국도 6호선 (미토 · 이와키 · 센다이)', 'local_rail', [
    'ueno', 'mito', 'iwaki', 'sendai',
  ]),
  decorative('jp-nikko-local-rail', 'JR·도부 닛코선', 'local_rail', [
    'utsunomiya', 'nikko',
  ]),
  decorative('jp-uetsu-national', '국도 7·47호선 (야마가타 · 아키타 · 히로사키)', 'national', [
    'fukushima', 'yamagata', 'akita', 'hirosaki', 'shin_aomori',
  ]),
  decorative(
    'jp-seikan-tunnel', '세이칸 해저터널', 'rail',
    SEIKAN_TUNNEL,
    { isTunnel: true },
  ),
  decorative(
    'jp-hokkaido-shinkansen', '홋카이도 신칸센', 'rail',
    HOKKAIDO_SHINKANSEN,
  ),
  decorative('jp-hokuto-local-rail', 'JR 특급 호쿠토 · 치토세선 (하코다테·도야·삿포로)', 'local_rail', HOKUTO_LINE),
  decorative('jp-hakodate-line', 'JR 하코다테 라이너 · 오타루 쾌속', 'local_rail', [
    ...HAKODATE_BRANCH, 'mount_hakodate',
  ]),
  decorative('jp-sapporo-otaru-rail', 'JR 쾌속 에어포트 (신치토세·삿포로·오타루)', 'local_rail', [
    'cts_airport', 'sapporo', 'zenibako', 'otaru',
  ]),
  decorative('jp-hokkaido-doo-hwy', '도오 자동차도', 'highway', DOO_EXPRESSWAY),
  decorative('jp-hokkaido-doto-hwy', '도토 자동차도', 'highway', DOTO_EXPRESSWAY),
  decorative('jp-hokkaido-furano-r237', '국도 237호선 (아사히카와 · 비에이 · 후라노)', 'national', [
    'asahikawa', 'biei', 'blue_pond', 'furano',
  ]),
  decorative('jp-hokkaido-north-r40', '국도 40·39호선 (와카나이 · 아바시리)', 'national', [
    'asahikawa', 'nayoro', 'wakkanai',
  ]),
  decorative('jp-hokkaido-east-r39', '국도 39호선 (아사히카와 · 기타미 · 아바시리)', 'national', [
    'asahikawa', 'kitami', 'abashiri',
  ]),

  // =========================================================================
  // Okinawa — Expressway, Route 58 National Highway & Yui Rail
  // =========================================================================
  decorative('jp-okinawa-exp', '오키나와 자동차도 (E58)', 'highway', [
    'urasoe', 'okinawa_minami', 'ishikawa', 'ginoza', 'kyoda', 'nago',
  ]),
  decorative(
    'jp-okinawa-route-58', '국도 58호선 (오키나와 서해안 국도)', 'national',
    ['oka_airport', 'kokusai_dori', ...OKINAWA_WEST_COAST],
  ),
  decorative('jp-okinawa-yuirail', '오키나와 유이레일 (모노레일)', 'local_rail', [
    'oka_airport', 'kokusai_dori', 'urasoe',
  ]),
];

/** Authentic road shields & rail line badges shown on the 3D diorama at regional/city zoom. */
export const ROAD_RAIL_SHIELDS: RoadRailShield[] = [
  // South Korea Expressways & National Highways
  { id: 'sh-kr-1', kind: 'highway', code: '1', label: { ko: '경부고속', en: 'Expwy 1', ja: '京釜高速' }, lat: 36.52, lng: 127.68, tier: 1 },
  { id: 'sh-kr-50', kind: 'highway', code: '50', label: { ko: '영동고속', en: 'Expwy 50', ja: '嶺東高速' }, lat: 37.48, lng: 128.08, tier: 1 },
  { id: 'sh-kr-15', kind: 'highway', code: '15', label: { ko: '서해안', en: 'Expwy 15', ja: '西海岸高速' }, lat: 36.48, lng: 126.55, tier: 1 },
  { id: 'sh-kr-10', kind: 'highway', code: '10', label: { ko: '남해고속', en: 'Expwy 10', ja: '南海高速' }, lat: 35.12, lng: 128.18, tier: 1 },
  { id: 'sh-kr-r7', kind: 'national', code: '국7', label: { ko: '국도 7호선', en: 'Natl Rte 7', ja: '国道7号' }, lat: 36.82, lng: 129.42, tier: 1 },
  { id: 'sh-kr-r1', kind: 'national', code: '국1', label: { ko: '국도 1호선', en: 'Natl Rte 1', ja: '国道1号' }, lat: 35.42, lng: 126.78, tier: 2 },
  { id: 'sh-kr-1132', kind: 'national', code: '1132', label: { ko: '제주 일주도로', en: 'Jeju Ring 1132', ja: '済州一周道路' }, lat: 33.24, lng: 126.56, tier: 2 },
  // South Korea Rail & Metro
  { id: 'sh-kr-ktx', kind: 'rail', code: 'KTX', label: { ko: '경부 KTX', en: 'Gyeongbu KTX', ja: '京釜KTX' }, lat: 36.02, lng: 128.42, tier: 1 },
  { id: 'sh-kr-ktx-h', kind: 'rail', code: 'KTX', label: { ko: '호남 KTX', en: 'Honam KTX', ja: '湖南KTX' }, lat: 35.72, lng: 127.04, tier: 2 },
  { id: 'sh-kr-arex', kind: 'local_rail', code: 'AREX', label: { ko: '공항철도', en: 'AREX Rail', ja: '空港鉄道' }, lat: 37.54, lng: 126.64, tier: 2 },
  { id: 'sh-kr-seoul-m', kind: 'local_rail', code: 'M', label: { ko: '수도권 전철', en: 'Seoul Metro', ja: 'ソウル地下鉄' }, lat: 37.45, lng: 127.04, tier: 2 },
  { id: 'sh-kr-busan-m', kind: 'local_rail', code: 'M', label: { ko: '부산 도시철도', en: 'Busan Metro', ja: '釜山地下鉄' }, lat: 35.15, lng: 129.08, tier: 2 },

  // Japan Expressways
  { id: 'sh-jp-e1', kind: 'highway', code: 'E1', label: { ko: '도메이 고속', en: 'Tomei E1', ja: '東名高速' }, lat: 34.86, lng: 137.92, tier: 1 },
  { id: 'sh-jp-e2', kind: 'highway', code: 'E2', label: { ko: '산요 고속', en: 'Sanyo E2', ja: '山陽高速' }, lat: 34.55, lng: 133.48, tier: 1 },
  { id: 'sh-jp-e3', kind: 'highway', code: 'E3', label: { ko: '규슈 고속', en: 'Kyushu E3', ja: '九州道' }, lat: 32.35, lng: 130.68, tier: 1 },
  { id: 'sh-jp-e4', kind: 'highway', code: 'E4', label: { ko: '도호쿠 고속', en: 'Tohoku E4', ja: '東北道' }, lat: 39.15, lng: 141.15, tier: 1 },
  { id: 'sh-jp-e5', kind: 'highway', code: 'E5', label: { ko: '도오 고속', en: 'Do-O E5', ja: '道央道' }, lat: 43.38, lng: 141.86, tier: 1 },
  // Japan National Highways
  { id: 'sh-jp-r57', kind: 'national', code: 'R57', label: { ko: '야마나미·국57', en: 'Yamanami R57', ja: '国道57号' }, lat: 33.04, lng: 131.22, tier: 2 },
  { id: 'sh-jp-r9', kind: 'national', code: 'R9', label: { ko: '산인 국도 9호', en: 'Sanin Rte 9', ja: '国道9号' }, lat: 35.48, lng: 133.78, tier: 1 },
  { id: 'sh-jp-r41', kind: 'national', code: 'R41', label: { ko: '다카야마 국41', en: 'Takayama R41', ja: '国道41号' }, lat: 35.95, lng: 137.24, tier: 2 },
  { id: 'sh-jp-r10', kind: 'national', code: 'R10', label: { ko: '동규슈 국10', en: 'Kyushu R10', ja: '国道10号' }, lat: 32.55, lng: 131.65, tier: 2 },
  { id: 'sh-jp-r237', kind: 'national', code: 'R237', label: { ko: '비에이 국237', en: 'Furano R237', ja: '国道237号' }, lat: 43.54, lng: 142.48, tier: 2 },
  { id: 'sh-jp-r58', kind: 'national', code: 'R58', label: { ko: '오키나와 국58', en: 'Okinawa R58', ja: '国道58号' }, lat: 26.46, lng: 127.84, tier: 2 },
  // Japan Shinkansen
  { id: 'sh-jp-tokaido', kind: 'rail', code: '🚅', label: { ko: '도카이도 신칸센', en: 'Tokaido Shinkansen', ja: '東海道新幹線' }, lat: 35.06, lng: 138.45, tier: 1 },
  { id: 'sh-jp-sanyo', kind: 'rail', code: '🚅', label: { ko: '산요 신칸센', en: 'Sanyo Shinkansen', ja: '山陽新幹線' }, lat: 34.42, lng: 132.88, tier: 1 },
  { id: 'sh-jp-kyushu', kind: 'rail', code: '🚅', label: { ko: '규슈 신칸센', en: 'Kyushu Shinkansen', ja: '九州新幹線' }, lat: 33.16, lng: 130.52, tier: 2 },
  { id: 'sh-jp-hokuriku', kind: 'rail', code: '🚅', label: { ko: '호쿠리쿠 신칸센', en: 'Hokuriku Shinkansen', ja: '北陸新幹線' }, lat: 36.82, lng: 137.65, tier: 1 },
  { id: 'sh-jp-tohoku', kind: 'rail', code: '🚅', label: { ko: '도호쿠 신칸센', en: 'Tohoku Shinkansen', ja: '東北新幹線' }, lat: 37.65, lng: 140.48, tier: 1 },
  // Japan Local Rail & Metro
  { id: 'sh-jp-nex', kind: 'local_rail', code: 'JR', label: { ko: '도쿄전철·N\'EX', en: 'Tokyo Rail · N\'EX', ja: '東京電車・N\'EX' }, lat: 35.72, lng: 140.08, tier: 2 },
  { id: 'sh-jp-haruka', kind: 'local_rail', code: 'JR', label: { ko: '하루카·간사이선', en: 'Haruka · Kansai Rail', ja: 'はるか・関西線' }, lat: 34.56, lng: 135.42, tier: 2 },
  { id: 'sh-jp-yufuin', kind: 'local_rail', code: 'JR', label: { ko: '유후인노모리', en: 'Yufuin no Mori', ja: 'ゆふいんの森' }, lat: 33.30, lng: 131.02, tier: 2 },
  { id: 'sh-jp-nippo', kind: 'local_rail', code: 'JR', label: { ko: 'JR 닛포선', en: 'JR Nippo Line', ja: 'JR日豊本線' }, lat: 33.55, lng: 131.26, tier: 2 },
  { id: 'sh-jp-sap-air', kind: 'local_rail', code: 'JR', label: { ko: '쾌속 에어포트', en: 'Rapid Airport', ja: '快速エアポート' }, lat: 42.92, lng: 141.52, tier: 2 },
  { id: 'sh-jp-yuirail', kind: 'local_rail', code: '🚝', label: { ko: '유이레일', en: 'Yui Rail', ja: 'ゆいレール' }, lat: 26.22, lng: 127.69, tier: 2 },
];

/* -------------------------------------------------------------------------- */
/* Land routing                                                                */
/* -------------------------------------------------------------------------- */

/** Cost per unit of distance. Large values keep trains off roads and buses off railways. */
type KindCosts = Record<RouteEdgeKind, number>;

const RAIL_COSTS: KindCosts = { shinkansen: 1.1, rail: 1, highway: 10, road: 10 };
const SHINKANSEN_COSTS: KindCosts = { shinkansen: 1, rail: 1.3, highway: 10, road: 10 };
const ROAD_COSTS: KindCosts = { highway: 1, road: 1.15, rail: 10, shinkansen: 10 };
const WALK_COSTS: KindCosts = { road: 1, highway: 1.2, rail: 1.2, shinkansen: 1.5 };

const KIND_COSTS: Record<TransportType, KindCosts> = {
  shinkansen: SHINKANSEN_COSTS,
  train: RAIL_COSTS,
  bus: ROAD_COSTS,
  car: ROAD_COSTS,
  walk: WALK_COSTS,
  // Only reached for the drive to and from a port or airport.
  ferry: ROAD_COSTS,
  flight: ROAD_COSTS,
};

/** Edges above this cost are the wrong kind of line for the chosen transport. */
const PREFERRED_COST = 2;
/** Extra scene units a stop accepts to join the right kind of line. About 2 km. */
const WRONG_KIND_SNAP_PENALTY = 0.11;
/** Within this many degrees a leg simply follows the streets in a straight line. */
const NEIGHBORHOOD_DEGREES = 0.025;
/** The network is ignored when getting to it takes more than this share of the whole trip. */
const MAX_ACCESS_SHARE = 0.5;

interface Segment {
  a: RouteNodeId;
  b: RouteNodeId;
  start: Ground;
  end: Ground;
  length: number;
  kinds: RouteEdgeKind[];
  island: string | null;
}

const SEGMENTS: Segment[] = ROUTE_EDGES.map(({ from, to, kinds }) => {
  const start = toGround(ROUTE_NODES[from]);
  const end = toGround(ROUTE_NODES[to]);
  const [lat, lng] = ROUTE_NODES[from];
  return {
    a: from,
    b: to,
    start,
    end,
    length: Math.hypot(end[0] - start[0], end[1] - start[1]),
    kinds,
    island: islandAt(lat, lng),
  };
});

const SEGMENTS_BY_NODE = new Map<RouteNodeId, Segment[]>();
for (const segment of SEGMENTS) {
  for (const node of [segment.a, segment.b]) {
    const segments = SEGMENTS_BY_NODE.get(node);
    if (segments) segments.push(segment);
    else SEGMENTS_BY_NODE.set(node, [segment]);
  }
}

function costPerUnit(kinds: RouteEdgeKind[], costs: KindCosts): number {
  return kinds.reduce((cheapest, kind) => Math.min(cheapest, costs[kind]), Infinity);
}

interface Snap {
  segment: Segment;
  cost: number;
  /** Position along the segment, 0 at `start` and 1 at `end`. */
  t: number;
  point: Ground;
  distance: number;
}

/** Closest spot on the network, preferring lines the transport can actually use. */
function snapToNetwork([x, z]: Ground, costs: KindCosts): Snap | null {
  const { lat, lng } = sceneToLatLon(x, z);
  const island = islandAt(lat, lng);
  if (island === null) return null;

  let best: Snap | null = null;
  let bestScore = Infinity;

  for (const segment of SEGMENTS) {
    if (segment.island !== island) continue;
    const { start, end, length } = segment;
    const dx = end[0] - start[0];
    const dz = end[1] - start[1];
    const along = ((x - start[0]) * dx + (z - start[1]) * dz) / (length * length);
    const t = Math.min(1, Math.max(0, along));
    const point: Ground = [start[0] + dx * t, start[1] + dz * t];
    const distance = Math.hypot(point[0] - x, point[1] - z);
    const cost = costPerUnit(segment.kinds, costs);
    const score = distance + (cost > PREFERRED_COST ? WRONG_KIND_SNAP_PENALTY : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { segment, cost, t, point, distance };
    }
  }
  return best;
}

/** Dijkstra from one snapped spot to another. Null when they are not connected. */
function findShortestPath(from: Snap, to: Snap, costs: KindCosts): Ground[] | null {
  const distances = new Map<RouteNodeId, number>();
  const previous = new Map<RouteNodeId, RouteNodeId>();
  const settled = new Set<RouteNodeId>();

  const relax = (node: RouteNodeId, distance: number, via?: RouteNodeId) => {
    if (distance >= (distances.get(node) ?? Infinity)) return;
    distances.set(node, distance);
    if (via === undefined) previous.delete(node);
    else previous.set(node, via);
  };

  const fromCost = from.segment.length * from.cost;
  relax(from.segment.a, fromCost * from.t);
  relax(from.segment.b, fromCost * (1 - from.t));

  for (;;) {
    let current: RouteNodeId | undefined;
    let currentDistance = Infinity;
    for (const [node, distance] of distances) {
      if (!settled.has(node) && distance < currentDistance) {
        current = node;
        currentDistance = distance;
      }
    }
    if (current === undefined) break;
    settled.add(current);

    for (const { a, b, length, kinds } of SEGMENTS_BY_NODE.get(current) ?? []) {
      const cost = costPerUnit(kinds, costs);
      relax(a === current ? b : a, currentDistance + length * cost, current);
    }
  }

  const toCost = to.segment.length * to.cost;
  const viaA = (distances.get(to.segment.a) ?? Infinity) + toCost * to.t;
  const viaB = (distances.get(to.segment.b) ?? Infinity) + toCost * (1 - to.t);

  if (from.segment === to.segment && fromCost * Math.abs(from.t - to.t) <= Math.min(viaA, viaB)) {
    return [from.point, to.point];
  }
  if (!Number.isFinite(Math.min(viaA, viaB))) return null;

  const nodes: Ground[] = [];
  let node: RouteNodeId | undefined = viaA <= viaB ? to.segment.a : to.segment.b;
  while (node !== undefined) {
    nodes.unshift(toGround(ROUTE_NODES[node]));
    node = previous.get(node);
  }
  return [from.point, ...nodes, to.point];
}

function findLandPath(from: Ground, to: Ground, transport: TransportType): Ground[] {
  const direct: Ground[] = [from, to];
  const start = sceneToLatLon(...from);
  const end = sceneToLatLon(...to);
  if (Math.hypot(start.lat - end.lat, start.lng - end.lng) < NEIGHBORHOOD_DEGREES) return direct;

  const costs = KIND_COSTS[transport];
  const entry = snapToNetwork(from, costs);
  const exit = snapToNetwork(to, costs);
  if (!entry || !exit) return direct;

  const span = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (entry.distance + exit.distance > span * MAX_ACCESS_SHARE) return direct;

  const path = findShortestPath(entry, exit, costs);
  return path ? [from, ...path, to] : direct;
}

/** Cross-country routes use longer steps, which keeps their curves light. */
const MAX_LAND_WAYPOINTS = 260;

function buildLandWaypoints(from: Vec3, to: Vec3, transport: TransportType): Vec3[] {
  const path = findLandPath([from[0], from[2]], [to[0], to[2]], transport);
  if (path.length > 2) {
    const length = path
      .slice(1)
      .reduce((sum, [x, z], index) => sum + Math.hypot(x - path[index][0], z - path[index][1]), 0);
    const step = Math.max(MAX_STEP, length / MAX_LAND_WAYPOINTS);
    return withEndpoints(from, drapeOnTerrain(path, ROUTE_CLEARANCE, step), to);
  }

  // Direct legs can be tiny, so split them finer than the default step.
  const span = Math.hypot(to[0] - from[0], to[2] - from[2]);
  const step = Math.min(MAX_STEP, Math.max(span / 6, MIN_GAP * 2));
  return withEndpoints(from, drapeOnTerrain(path, WALK_CLEARANCE, step), to);
}

/* -------------------------------------------------------------------------- */
/* Airways                                                                     */
/* -------------------------------------------------------------------------- */

/** Peak height grows with the distance flown: a low hop to Jeju, a high arc to Tokyo. */
function getPeakAltitude(span: number): number {
  return Math.min(12.5, Math.max(2.8, 2.2 + span * 0.22));
}

/** Incheon departure, Korean corridor, strait east of Tsushima, approach over Hakata Bay. */
const KOREA_KYUSHU_AIRWAY: Ground[] = (
  [
    [37.12, 126.72],
    [36.35, 127.5],
    [35.8, 128.5],
    [35.25, 129.25],
    [34.55, 129.8],
    [33.98, 130.12],
    [33.67, 130.33],
  ] satisfies LatLng[]
).map(toGround);

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Airway fixes lying roughly between two places, in flying order. */
function pickAirwayFixes(from: Ground, to: Ground): Ground[] {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const span = Math.hypot(dx, dz);
  return KOREA_KYUSHU_AIRWAY.map((fix) => {
    const px = fix[0] - from[0];
    const pz = fix[1] - from[1];
    return {
      fix,
      along: (px * dx + pz * dz) / (span * span),
      aside: Math.abs(px * dz - pz * dx) / span,
    };
  })
    .filter(({ along, aside }) => along > 0.04 && along < 0.98 && aside < span * 0.2)
    .sort((a, b) => a.along - b.along)
    .map(({ fix }) => fix);
}

function isKoreaKyushuFlight(from: Ground, to: Ground): boolean {
  const [a, b] = [from, to].map((ground) => {
    const { lat, lng } = sceneToLatLon(...ground);
    return inferRegionFromLatLng(lat, lng);
  });
  return (
    (a === 'japan_kyushu' && b !== null && b.startsWith('korea')) ||
    (b === 'japan_kyushu' && a !== null && a.startsWith('korea'))
  );
}

function buildAirwayWaypoints(from: Vec3, to: Vec3): Vec3[] {
  const start: Ground = [from[0], from[2]];
  const end: Ground = [to[0], to[2]];
  const span = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (span <= MIN_GAP) return withEndpoints(from, [], to);

  let fixes = isKoreaKyushuFlight(start, end) ? pickAirwayFixes(start, end) : [];
  if (fixes.length === 0) {
    // Any other flight: a gentle bow to its own side, so return flights never overlap.
    const [dx, dz] = [end[0] - start[0], end[1] - start[1]];
    fixes = [[(start[0] + end[0]) / 2 - dz * 0.06, (start[1] + end[1]) / 2 + dx * 0.06]];
  }

  const track = new CatmullRomCurve3(
    [start, ...fixes, end].map(([x, z]) => new Vector3(x, 0, z)),
    false,
    'centripetal',
  );
  const altitude = getPeakAltitude(span);
  const samples = Math.round(Math.min(96, Math.max(40, span)));

  const between = track
    .getSpacedPoints(samples)
    .slice(1, -1)
    .map(({ x, z }, index): Vec3 => {
      const progress = (index + 1) / samples;
      const climb = smoothstep(0, 0.34, progress) * (1 - smoothstep(0.62, 1, progress));
      const ground = from[1] + (to[1] - from[1]) * progress;
      return [x, ground + (altitude - ground) * climb, z];
    });
  return withEndpoints(from, between, to);
}

/* -------------------------------------------------------------------------- */
/* Ferries                                                                     */
/* -------------------------------------------------------------------------- */

interface SeaLane {
  /** Islands at the start and end of `path`. */
  from: string;
  to: string;
  /** Port to port. */
  path: Ground[];
}

function seaLane(from: string, to: string, ...path: LatLng[]): SeaLane {
  return { from, to, path: path.map(toGround) };
}

const SEA_LANES: SeaLane[] = [
  // Busan harbour, strait east of Tsushima and Iki, then the mouth of Hakata Bay
  seaLane(
    'korea', 'japan',
    [35.1155, 129.0495], [35.06, 129.1], [34.78, 129.58], [34.3, 129.93], [33.88, 130.12],
    [33.7, 130.22], [33.638, 130.31], [33.6063, 130.3986],
  ),
  // Mokpo, west of Jindo, then Jeju harbour
  seaLane(
    'korea', 'jeju',
    [34.78, 126.383], [34.7, 126.2], [34.5, 126.02], [34.25, 126.05], [33.9, 126.3],
    [33.6, 126.5], [33.524, 126.54],
  ),
  // Busan to Hitakatsu on Tsushima
  seaLane(
    'korea', 'tsushima',
    [35.1155, 129.0495], [35.02, 129.12], [34.72, 129.53], [34.655, 129.485],
  ),
  // Hakata to Izuhara on Tsushima, passing Iki
  seaLane(
    'japan', 'tsushima',
    [33.6063, 130.3986], [33.638, 130.31], [33.7, 130.1], [33.93, 129.75], [34.18, 129.4],
    [34.195, 129.295],
  ),
  // Kagoshima, west of Amami, then Naha
  seaLane(
    'japan', 'okinawa',
    [31.59, 130.575], [31.5, 130.62], [31.35, 130.68], [31.18, 130.71], [30.8, 130.5],
    [29.3, 129.3], [28.3, 128.85], [27.2, 127.85], [26.5, 127.5], [26.22, 127.66],
  ),
];

const FERRY_SAMPLES = 36;
/** Share of the distance by which a sea lane without charted fixes curves aside. */
const FERRY_BOW = 0.08;

function sailAlong(lane: Ground[]): Vec3[] {
  return new CatmullRomCurve3(
    lane.map(([x, z]) => new Vector3(x, SEA_ROUTE_Y, z)),
    false,
    'centripetal',
  )
    .getSpacedPoints(FERRY_SAMPLES)
    .map(({ x, z }): Vec3 => [x, SEA_ROUTE_Y, z]);
}

/** Charted lane between the islands of two stops, in sailing order. */
function findSeaLane(from: Ground, to: Ground): Ground[] | null {
  const start = sceneToLatLon(...from);
  const end = sceneToLatLon(...to);
  const [a, b] = [islandAt(start.lat, start.lng), islandAt(end.lat, end.lng)];
  for (const lane of SEA_LANES) {
    if (lane.from === a && lane.to === b) return lane.path;
    if (lane.from === b && lane.to === a) return [...lane.path].reverse();
  }
  return null;
}

/** Uncharted lanes may clip a headland, where a line at sea level would vanish under the ground. */
function liftOverLand([x, y, z]: Vec3): Vec3 {
  const { lat, lng } = sceneToLatLon(x, z);
  const onLand = LANDMASSES.some((landmass) => distanceToLandmass(lat, lng, landmass) === 0);
  return [x, onLand ? getTerrainElevationAt(x, z) + ROUTE_CLEARANCE : y, z];
}

function buildFerryWaypoints(from: Vec3, to: Vec3): Vec3[] {
  const start: Ground = [from[0], from[2]];
  const end: Ground = [to[0], to[2]];
  const lane = findSeaLane(start, end);
  if (!lane) {
    const [dx, dz] = [end[0] - start[0], end[1] - start[1]];
    if (Math.hypot(dx, dz) <= MIN_GAP) return withEndpoints(from, [], to);
    const bend: Ground = [
      (start[0] + end[0]) / 2 - dz * FERRY_BOW,
      (start[1] + end[1]) / 2 + dx * FERRY_BOW,
    ];
    const track = sailAlong([start, bend, end]).slice(1, -1).map(liftOverLand);
    return withEndpoints(from, track, to);
  }

  const toPort = findLandPath(start, lane[0], 'ferry');
  const fromPort = findLandPath(lane[lane.length - 1], end, 'ferry');
  return withEndpoints(
    from,
    [
      ...drapeOnTerrain(toPort, ROUTE_CLEARANCE),
      ...sailAlong(lane),
      ...drapeOnTerrain(fromPort, ROUTE_CLEARANCE),
    ],
    to,
  );
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * True when `buildRealRouteWaypoints` draws the leg as a flight: always for flights, and for any
 * other transport but the ferry when no road or railway links the two stops.
 */
export function isAirborneLeg(
  fromCoords: [number, number, number],
  toCoords: [number, number, number],
  transport: TransportType,
): boolean {
  if (transport === 'flight') return true;
  if (transport === 'ferry') return false;
  return !areLinkedByLand([fromCoords[0], fromCoords[2]], [toCoords[0], toCoords[2]]);
}

/**
 * Scene waypoints of the real route between two stops, starting and ending exactly at them.
 * Neighbouring points are always distinct, so any curve can be built from the result.
 */
export function buildRealRouteWaypoints(
  fromCoords: [number, number, number],
  toCoords: [number, number, number],
  transport: TransportType,
): [number, number, number][] {
  if (transport === 'ferry') return buildFerryWaypoints(fromCoords, toCoords);
  if (isAirborneLeg(fromCoords, toCoords, transport)) {
    return buildAirwayWaypoints(fromCoords, toCoords);
  }
  return buildLandWaypoints(fromCoords, toCoords, transport);
}
