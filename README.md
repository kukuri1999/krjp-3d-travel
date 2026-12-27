# 한·일 3D 여행 디오라마 플래너 · 日韓 3D 旅行ジオラマプランナー

[![Live on Cloudflare Workers](https://img.shields.io/badge/Live-krjp--3d--travel.kukuri1999.workers.dev-F38020?logo=cloudflare&logoColor=white)](https://krjp-3d-travel.kukuri1999.workers.dev/)

대한민국 전역과 일본 전역을 구글 지도(Web Mercator) 기준 **Natural Earth 1:10m 실제 해안선 3D 미니어처 디오라마**로 구현하고, 실제 도로·철도(KTX·신칸센)·항공·페리 경로에 따라 여행 일정을 자유롭게 편집·재생·공유할 수 있는 양방향 여행 플래너입니다.

> **Live Demo**: https://krjp-3d-travel.kukuri1999.workers.dev/

## 주요 기능

- **실시간 1시간 단위 날씨 & 3D 기상 이펙트**: MET Norway (`CC BY 4.0`, 상업용 무료 허용) 기반 한국·일본 8대 권역 1시간 단위 48시간 예보, 1시간 슬라이더·자동 재생, 3D 비·폭우·눈·진눈깨비·안개·뇌우(번개) 파티클 및 수동 날씨 체험 모드, 타임라인 일정 카드 날씨 배지
- **이중 뷰 모드 (3D 디오라마 ↔ 상세 거리 지도)**: 전체 조망·비행 항로·3D 랜드마크는 3D 디오라마로 보고, 지역 내부 동선은 실제 도로·역명·건물이 표시되는 인터랙티브 상세 지도(Leaflet + OpenStreetMap / 일본 국토지리원 GSI 표준·항공사진, 방향 화살표, 구간 거리·소요시간 배지, 단계별 `이전/다음` 동선 네비게이터)로 1클릭 전환
- **한국·일본 전체 영토 3D 디오라마**: 대한민국(본토·영종도·강화도·백령도·제주도·마라도·울릉도·독도 동도/서도 등)과 일본(홋카이도·혼슈·시코쿠·규슈·아와지섬·사도섬·대마도·오키나와·미야코·이시가키 등) 49개 폴리곤 및 39개 한/일 지도 라벨(`지도 표기` 토글 지원)
- **끊김 없는 전국 메인 도로·철도망 & 실제 경로 탐색**: 자체 내장 542개 노드·668개 구간의 KTX·신칸센·고속도로·교량·해저터널(영종대교·서해대교·세토대교·아카시해협대교·간몬/세이칸 터널) 및 14개 공항 3D 항공 항로
- **항공편·호텔 전용 마법사 & 실시간 한·일 장소 검색**: 공항 출·도착 2구간 자동 생성, OpenStreetMap Nominatim 실시간 장소 검색, 83개 내장 프리셋, 3D 지도 직접 위치 찍기, 사용자 호텔 3D 건물 표시
- **빈 기본 플래너 + 지역별 대표 9종 템플릿**: 규슈 · 도쿄/간토 · 오사카/교토/나라 · 홋카이도 · 오키나와 · 나고야/주부 · 서울/수도권 · 부산/경주 · 제주도 대표 일정 1클릭 시작
- **한국어 / 日本語 완전 이중언어 지원**: UI 전체, 3D 지도 라벨, 템플릿, 구글 지도 길찾기 링크(`hl=ko` / `hl=ja`) 즉시 전환
- **로그인 없는 브라우저 저장 + URL 공유**: `localStorage` 자동 저장, JSON 내보내기/불러오기, Cloudflare Workers + KV 축약 URL(`/s/:id`, 1년 보관)과 QR 코드 1클릭 공유, 서버에 연결할 수 없을 때는 `lz-string` 압축 `#share=...` 링크로 자동 대체, 메모·예약번호 제외 옵션(기존 일정 보호 미리보기/저장 선택 지원)

## 기술 스택

- **Frontend**: React 18, TypeScript, Vite 6, Tailwind CSS v4
- **3D Graphics**: Three.js, `@react-three/fiber`, `@react-three/drei`
- **Geo & Routing**: Natural Earth 1:10m (`world-atlas`), Web Mercator projection, Dijkstra multi-modal routing, OpenStreetMap Nominatim
- **Hosting & API**: Cloudflare Workers (`worker/index.ts`, `wrangler.jsonc`) — 정적 파일, 축약 URL API(`/api/share`), MET Norway 날씨 프록시(`/api/weather`)
- **Sharing**: Cloudflare KV short URLs (`/s/:id`, 1년 보관) + `lz-string` URL hash fallback (Zero login)

## 로컬 실행

```bash
npm install
npm run dev
```

## 프로덕션 빌드

```bash
npm run build
npm run preview
```
