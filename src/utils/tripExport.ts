import QRCode from 'qrcode';
import { getDayColor, TRANSPORT_META } from '../data/presets';
import { localizedLabel, translate } from '../i18n/translations';
import type { Locale, TripData } from '../types/trip';
import { buildGoogleMapsPlaceUrl } from './geo';
import { formatJPY, formatKRW, sortItemsByDayAndOrder, toJPY, toKRW } from './storage';
import { getItemLatLng } from './streetRouting';

export interface ExportOptions {
  omitMemos?: boolean;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function addDaysIso(isoDate: string, offsetDays: number): string {
  const base = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return '';
  base.setUTCDate(base.getUTCDate() + offsetDays);
  return base.toISOString().slice(0, 10);
}

function getEffectiveStartDate(trip: TripData): { date: string; isFallback: boolean } {
  if (trip.startDate && /^\d{4}-\d{2}-\d{2}$/.test(trip.startDate)) {
    return { date: trip.startDate, isFallback: false };
  }
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return { date: tomorrow.toISOString().slice(0, 10), isFallback: true };
}

function formatDayDateLabel(startDate: string, day: number, locale: Locale): string {
  if (!startDate) return '';
  const iso = addDaysIso(startDate, day - 1);
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  }).format(d);
}

function parseMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function slugifyFileName(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 48);
  return cleaned || 'tabiorama-trip';
}

/* -------------------------------------------------------------------------- */
/* 1. Messenger / KakaoTalk / LINE / Notion Rich Text Summary                  */
/* -------------------------------------------------------------------------- */

const TEXT_LABELS: Record<
  Locale,
  {
    reservations: string;
    budget: string;
    perPerson: string;
    openInApp: string;
    noStops: string;
    nights: (n: number) => string;
  }
> = {
  ko: {
    reservations: '✈️ 항공 · 🏨 숙소 요약',
    budget: '💰 예상 총예산',
    perPerson: '1인당',
    openInApp: '🌏 3D 지도·상세 동선 보기 (Tabiorama)',
    noStops: '(등록된 일정 없음)',
    nights: (n) => `${n}박`,
  },
  en: {
    reservations: '✈️ Flights & 🏨 Hotels',
    budget: '💰 Est. Total Budget',
    perPerson: 'Per person',
    openInApp: '🌏 Open Interactive 3D Map & Route (Tabiorama)',
    noStops: '(No stops yet)',
    nights: (n) => (n === 1 ? '1 night' : `${n} nights`),
  },
  ja: {
    reservations: '✈️ フライト・🏨 ホテルまとめ',
    budget: '💰 予算目安',
    perPerson: '1人あたり',
    openInApp: '🌏 3Dマップ・詳細ルートを見る (Tabiorama)',
    noStops: '（予定なし）',
    nights: (n) => `${n}泊`,
  },
};

/** Generates a clean, emoji-formatted text itinerary ready to paste in KakaoTalk / LINE / Notion. */
export function formatTripAsText(
  trip: TripData,
  locale: Locale,
  shareUrl: string,
  options: ExportOptions = {},
): string {
  const { omitMemos = false } = options;
  const labels = TEXT_LABELS[locale];
  const sorted = sortItemsByDayAndOrder(trip.items);
  const travelers = trip.travelers ?? 1;
  const duration =
    trip.dayCount === 1
      ? translate(locale, 'trip.dayTrip')
      : translate(locale, 'trip.duration', { nights: trip.dayCount - 1, days: trip.dayCount });

  const lines: string[] = [];
  lines.push(`🗺️ ${trip.title}`);
  if (trip.subtitle) lines.push(trip.subtitle);

  const dateLine =
    trip.startDate || trip.endDate
      ? `${trip.startDate.replaceAll('-', '.')} ~ ${trip.endDate.replaceAll('-', '.')}`
      : translate(locale, 'trip.dateUndecided');
  lines.push(
    `📅 ${dateLine} · ${duration} · ${translate(locale, 'budget.travelerUnit', { count: travelers })}`,
  );

  // Flights & Hotels quick summary
  const flights = sorted.filter((i) => i.flightMeta);
  const hotels = sorted.filter((i) => i.hotelMeta || i.category === 'hotel');
  if (flights.length > 0 || hotels.length > 0) {
    lines.push('');
    lines.push(labels.reservations);
    for (const f of flights) {
      const m = f.flightMeta!;
      const code = [m.departureCode, m.arrivalCode].filter(Boolean).join('→');
      const name = [m.airline, m.flightNumber].filter(Boolean).join(' ');
      const timeRange = [m.departureTime, f.time].filter(Boolean).join('~');
      lines.push(`• Day ${f.day} ✈️ ${name || f.title}${code ? ` (${code})` : ''}${timeRange ? ` ${timeRange}` : ''}`);
    }
    for (const h of hotels) {
      const m = h.hotelMeta;
      const metaBits = [
        m?.nights ? labels.nights(m.nights) : '',
        m?.checkIn ? `CI ${m.checkIn}` : '',
        !omitMemos && m?.confirmationCode ? `#${m.confirmationCode}` : '',
      ].filter(Boolean);
      lines.push(`• Day ${h.day} 🏨 ${h.locationName}${metaBits.length ? ` (${metaBits.join(' · ')})` : ''}`);
    }
  }

  // Day-by-day schedule
  for (let day = 1; day <= trip.dayCount; day += 1) {
    const dayStops = sorted.filter((item) => item.day === day);
    const theme = trip.dayThemes?.[day];
    const dateLabel = formatDayDateLabel(trip.startDate, day, locale);
    const dayHeader = [
      `Day ${day}`,
      dateLabel,
      theme,
    ]
      .filter(Boolean)
      .join(' · ');
    lines.push('');
    lines.push(`━━ ${dayHeader} ━━`);
    if (dayStops.length === 0) {
      lines.push(`  ${labels.noStops}`);
      continue;
    }
    for (const stop of dayStops) {
      const timeStr = stop.time || translate(locale, 'item.timeUndecided');
      const tEmoji = TRANSPORT_META[stop.transport].emoji;
      const costStr =
        stop.cost > 0
          ? ` (${stop.currency === 'JPY' ? formatJPY(stop.cost) : formatKRW(stop.cost)})`
          : '';
      lines.push(`${timeStr} ${tEmoji} ${stop.title} — ${stop.locationName}${costStr}`);
      if (!omitMemos && stop.routeSummary) {
        lines.push(`   ↳ ${stop.routeSummary}`);
      }
      if (!omitMemos && stop.memo) {
        const singleLineMemo = stop.memo.replace(/\s+/g, ' ').trim().slice(0, 120);
        if (singleLineMemo) lines.push(`   📝 ${singleLineMemo}`);
      }
    }
  }

  // Budget summary
  const totalKRW = sorted.reduce(
    (sum, item) => sum + toKRW(item.cost, item.currency, trip.exchangeRate),
    0,
  );
  if (totalKRW > 0) {
    const totalJPY = toJPY(totalKRW, 'KRW', trip.exchangeRate);
    lines.push('');
    const perPersonStr =
      travelers > 1 ? ` / ${labels.perPerson} ${formatKRW(totalKRW / travelers)}` : '';
    lines.push(`${labels.budget}: ${formatKRW(totalKRW)} (≈ ${formatJPY(totalJPY)})${perPersonStr}`);
  }

  if (shareUrl) {
    lines.push('');
    lines.push(`${labels.openInApp}`);
    lines.push(shareUrl);
  }

  return lines.join('\n');
}

/* -------------------------------------------------------------------------- */
/* 2. RFC-5545 iCalendar (.ics) Export (Apple / Google / Samsung Calendar)     */
/* -------------------------------------------------------------------------- */

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Folds long lines to <= 74 characters per RFC-5545. */
function foldIcsLine(line: string): string {
  if (line.length <= 74) return line;
  const chunks: string[] = [];
  let remaining = line;
  while (remaining.length > 74) {
    chunks.push(remaining.slice(0, 74));
    remaining = ' ' + remaining.slice(74);
  }
  if (remaining.length > 0) chunks.push(remaining);
  return chunks.join('\r\n');
}

function formatIcsLocalDateTime(isoDate: string, minutesFromMidnight: number): string {
  const extraDays = Math.floor(minutesFromMidnight / 1440);
  const modMin = ((minutesFromMidnight % 1440) + 1440) % 1440;
  const actualIso = extraDays === 0 ? isoDate : addDaysIso(isoDate, extraDays);
  const hh = String(Math.floor(modMin / 60)).padStart(2, '0');
  const mm = String(modMin % 60).padStart(2, '0');
  return `${actualIso.replaceAll('-', '')}T${hh}${mm}00`;
}

/** Builds an RFC-5545 `.ics` file in Asia/Seoul (+09:00, identical to JST year-round). */
export function buildTripIcs(
  trip: TripData,
  locale: Locale,
  shareUrl: string,
  options: ExportOptions = {},
): { content: string; usedFallbackDate: boolean } {
  const { omitMemos = false } = options;
  const { date: startDate, isFallback } = getEffectiveStartDate(trip);
  const sorted = sortItemsByDayAndOrder(trip.items);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Tabiorama//KR-JP 3D Travel Planner//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(trip.title)}`,
    'X-WR-TIMEZONE:Asia/Seoul',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Seoul',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0900',
    'TZOFFSETTO:+0900',
    'TZNAME:KST',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  sorted.forEach((item, index) => {
    const dayIso = addDaysIso(startDate, item.day - 1);
    const nextSameDay = sorted[index + 1]?.day === item.day ? sorted[index + 1] : undefined;
    const itemMin = parseMinutes(item.time);
    const [lat, lng] = getItemLatLng(item);
    const mapsUrl = buildGoogleMapsPlaceUrl(item.googleQuery || item.locationName, lat, lng, locale);

    const descParts: string[] = [];
    descParts.push(
      `${TRANSPORT_META[item.transport].emoji} ${item.routeSummary || localizedLabel(TRANSPORT_META[item.transport], locale)}`,
    );
    if (item.flightMeta) {
      const fm = item.flightMeta;
      const route = [fm.departureCode, fm.arrivalCode].filter(Boolean).join(' → ');
      const info = [fm.airline, fm.flightNumber, route, fm.terminal && `T${fm.terminal.replace(/^T/i, '')}`]
        .filter(Boolean)
        .join(' · ');
      if (info) descParts.push(`✈️ ${info}`);
    }
    if (item.hotelMeta) {
      const hm = item.hotelMeta;
      if (hm.checkIn || hm.checkOut) {
        descParts.push(`🏨 Check-in ${hm.checkIn || '-'} / Check-out ${hm.checkOut || '-'}`);
      }
      if (!omitMemos && hm.confirmationCode) descParts.push(`Ref: ${hm.confirmationCode}`);
      if (!omitMemos && hm.address) descParts.push(`Address: ${hm.address}`);
    }
    if (item.cost > 0) {
      descParts.push(
        `💰 ${item.currency === 'JPY' ? formatJPY(item.cost) : formatKRW(item.cost)}`,
      );
    }
    if (!omitMemos && item.memo) descParts.push(item.memo);
    descParts.push(`Maps: ${mapsUrl}`);
    if (shareUrl) descParts.push(`Tabiorama: ${shareUrl}`);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${item.id}-${index}@tabiorama`);
    lines.push(`DTSTAMP:${stamp}`);

    if (itemMin !== null) {
      let startMin = itemMin;
      let endMin = itemMin + 60;

      // Flights with departureTime span from departure to arrival.
      const depMin = item.flightMeta?.departureTime ? parseMinutes(item.flightMeta.departureTime) : null;
      if (depMin !== null && depMin < itemMin && itemMin - depMin <= 720) {
        startMin = depMin;
        endMin = itemMin;
      } else if (nextSameDay) {
        const nextMin = parseMinutes(nextSameDay.time);
        if (nextMin !== null && nextMin > startMin) {
          endMin = Math.min(startMin + 150, Math.max(startMin + 30, nextMin));
        }
      }

      lines.push(`DTSTART;TZID=Asia/Seoul:${formatIcsLocalDateTime(dayIso, startMin)}`);
      lines.push(`DTEND;TZID=Asia/Seoul:${formatIcsLocalDateTime(dayIso, endMin)}`);
    } else {
      const nextDayIso = addDaysIso(dayIso, 1);
      lines.push(`DTSTART;VALUE=DATE:${dayIso.replaceAll('-', '')}`);
      lines.push(`DTEND;VALUE=DATE:${nextDayIso.replaceAll('-', '')}`);
    }

    lines.push(`SUMMARY:${escapeIcsText(`[Day ${item.day}] ${item.title}`)}`);
    lines.push(`LOCATION:${escapeIcsText(item.locationName)}`);
    lines.push(`GEO:${lat.toFixed(5)};${lng.toFixed(5)}`);
    lines.push(`URL:${mapsUrl}`);
    lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return {
    content: lines.map(foldIcsLine).join('\r\n') + '\r\n',
    usedFallbackDate: isFallback,
  };
}

export function downloadTripIcs(
  trip: TripData,
  locale: Locale,
  shareUrl: string,
  options: ExportOptions = {},
): { usedFallbackDate: boolean } {
  const { content, usedFallbackDate } = buildTripIcs(trip, locale, shareUrl, options);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slugifyFileName(trip.title)}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { usedFallbackDate };
}

/* -------------------------------------------------------------------------- */
/* 3. Visual Share Card PNG Generator (1080 × 1350, pure HTML5 Canvas)         */
/* -------------------------------------------------------------------------- */

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return cut + '…';
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Renders a 1080×1350 visual trip card with route preview, day highlights, budget, and QR code. */
export async function renderTripShareCardPng(
  trip: TripData,
  locale: Locale,
  shareUrl: string,
): Promise<string> {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const fontStack =
    '"Pretendard Variable", "Pretendard JP Variable", "Pretendard", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const sorted = sortItemsByDayAndOrder(trip.items);
  const travelers = trip.travelers ?? 1;
  const totalKRW = sorted.reduce(
    (sum, item) => sum + toKRW(item.cost, item.currency, trip.exchangeRate),
    0,
  );
  const totalJPY = toJPY(totalKRW, 'KRW', trip.exchangeRate);

  // 1. Background
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#f8fafc');
  bgGrad.addColorStop(1, '#eef2ff');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Hero Header Banner
  const heroGrad = ctx.createLinearGradient(0, 0, W, 320);
  heroGrad.addColorStop(0, '#0f172a');
  heroGrad.addColorStop(0.55, '#0c4a6e');
  heroGrad.addColorStop(1, '#be123c');
  ctx.fillStyle = heroGrad;
  ctx.fillRect(0, 0, W, 310);

  // Subtle decorative glow circles
  ctx.save();
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.beginPath();
  ctx.arc(W - 140, 80, 210, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(251, 113, 133, 0.14)';
  ctx.beginPath();
  ctx.arc(160, 270, 170, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Brand pill
  drawRoundedRect(ctx, 56, 44, 290, 40, 20);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fill();
  ctx.fillStyle = '#e0f2fe';
  ctx.font = `700 18px ${fontStack}`;
  ctx.fillText('🌏 TABIORAMA · KR·JP 3D', 76, 70);

  // Trip title
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 50px ${fontStack}`;
  ctx.fillText(truncateText(ctx, trip.title, W - 112), 56, 152);

  if (trip.subtitle) {
    ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
    ctx.font = `500 24px ${fontStack}`;
    ctx.fillText(truncateText(ctx, trip.subtitle, W - 112), 56, 198);
  }

  // Metadata pills (Dates, Duration, Stops, Travelers)
  const duration =
    trip.dayCount === 1
      ? translate(locale, 'trip.dayTrip')
      : translate(locale, 'trip.duration', { nights: trip.dayCount - 1, days: trip.dayCount });
  const dateText =
    trip.startDate || trip.endDate
      ? `${trip.startDate.replaceAll('-', '.')} ~ ${trip.endDate.replaceAll('-', '.')}`
      : translate(locale, 'trip.dateUndecided');

  const chips = [
    `📅 ${dateText}`,
    `⏱ ${duration}`,
    `📍 ${translate(locale, 'day.itemCount', { count: sorted.length })}`,
    `👥 ${translate(locale, 'budget.travelerUnit', { count: travelers })}`,
  ];
  let chipX = 56;
  ctx.font = `700 20px ${fontStack}`;
  for (const chip of chips) {
    const chipW = ctx.measureText(chip).width + 32;
    if (chipX + chipW > W - 56) break;
    drawRoundedRect(ctx, chipX, 232, chipW, 42, 21);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(chip, chipX + 16, 260);
    chipX += chipW + 12;
  }

  // 3. Stylized Route Path Card
  const mapX = 56;
  const mapY = 340;
  const mapW = W - 112;
  const mapH = 290;
  drawRoundedRect(ctx, mapX, mapY, mapW, mapH, 28);
  const mapGrad = ctx.createLinearGradient(mapX, mapY, mapX + mapW, mapY + mapH);
  mapGrad.addColorStop(0, '#0f172a');
  mapGrad.addColorStop(1, '#1e3a5f');
  ctx.fillStyle = mapGrad;
  ctx.fill();

  // Subtle coordinate grid lines
  ctx.save();
  drawRoundedRect(ctx, mapX, mapY, mapW, mapH, 28);
  ctx.clip();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  for (let gx = mapX + 60; gx < mapX + mapW; gx += 64) {
    ctx.beginPath();
    ctx.moveTo(gx, mapY);
    ctx.lineTo(gx, mapY + mapH);
    ctx.stroke();
  }
  for (let gy = mapY + 50; gy < mapY + mapH; gy += 58) {
    ctx.beginPath();
    ctx.moveTo(mapX, gy);
    ctx.lineTo(mapX + mapW, gy);
    ctx.stroke();
  }

  if (sorted.length > 0) {
    const pts = sorted.map((item) => {
      const [lat, lng] = getItemLatLng(item);
      return { item, lat, lng };
    });
    const lats = pts.map((p) => p.lat);
    const lngs = pts.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const spanLat = Math.max(0.08, maxLat - minLat);
    const spanLng = Math.max(0.12, maxLng - minLng);

    const padX = 76;
    const padY = 58;
    const project = (lat: number, lng: number): [number, number] => [
      mapX + padX + ((lng - minLng) / spanLng) * (mapW - padX * 2),
      mapY + mapH - padY - ((lat - minLat) / spanLat) * (mapH - padY * 2),
    ];

    const screenPts = pts.map((p) => ({ ...p, xy: project(p.lat, p.lng) }));

    // Draw route segments colored by day
    for (let i = 1; i < screenPts.length; i += 1) {
      const [x1, y1] = screenPts[i - 1].xy;
      const [x2, y2] = screenPts[i].xy;
      const color = getDayColor(screenPts[i].item.day);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = screenPts[i].item.transport === 'flight' ? 3.5 : 5;
      if (screenPts[i].item.transport === 'flight') ctx.setLineDash([10, 8]);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }

    // Draw pins + deduplicated city labels
    const labeledSpots: [number, number][] = [];
    for (let i = 0; i < screenPts.length; i += 1) {
      const [px, py] = screenPts[i].xy;
      const color = getDayColor(screenPts[i].item.day);
      const isEndpoint = i === 0 || i === screenPts.length - 1;
      ctx.beginPath();
      ctx.arc(px, py, isEndpoint ? 10 : 6.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      const tooClose = labeledSpots.some(([lx, ly]) => Math.hypot(lx - px, ly - py) < 95);
      if (!tooClose && labeledSpots.length < 7) {
        labeledSpots.push([px, py]);
        ctx.font = `700 17px ${fontStack}`;
        const label = truncateText(ctx, screenPts[i].item.locationName, 160);
        const tw = ctx.measureText(label).width;
        const bx = Math.min(mapX + mapW - tw - 24, Math.max(mapX + 16, px - tw / 2 - 8));
        const by = py > mapY + 60 ? py - 38 : py + 16;
        drawRoundedRect(ctx, bx, by, tw + 16, 26, 13);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(label, bx + 8, by + 18);
      }
    }
  }
  ctx.restore();

  // 4. Day-by-Day Highlights Grid
  const gridTop = 656;
  const maxDaysShown = Math.min(trip.dayCount, 6);
  const cols = maxDaysShown <= 3 ? 1 : 2;
  const rows = Math.ceil(maxDaysShown / cols);
  const gap = 18;
  const cardW = cols === 1 ? W - 112 : (W - 112 - gap) / 2;
  const availH = 420;
  const cardH = Math.min(132, (availH - gap * (rows - 1)) / Math.max(1, rows));

  for (let idx = 0; idx < maxDaysShown; idx += 1) {
    const day = idx + 1;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = 56 + col * (cardW + gap);
    const cy = gridTop + row * (cardH + gap);

    drawRoundedRect(ctx, cx, cy, cardW, cardH, 20);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.stroke();

    const dayColor = getDayColor(day);
    drawRoundedRect(ctx, cx + 16, cy + 16, 76, 30, 12);
    ctx.fillStyle = dayColor;
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 17px ${fontStack}`;
    ctx.fillText(`Day ${day}`, cx + 28, cy + 37);

    const theme = trip.dayThemes?.[day] || formatDayDateLabel(trip.startDate, day, locale);
    if (theme) {
      ctx.fillStyle = '#334155';
      ctx.font = `700 19px ${fontStack}`;
      ctx.fillText(truncateText(ctx, theme, cardW - 122), cx + 104, cy + 38);
    }

    const dayStops = sorted.filter((s) => s.day === day);
    const routeLine =
      dayStops.length > 0
        ? dayStops
            .map((s) => s.locationName)
            .filter((name, i, arr) => i === 0 || arr[i - 1] !== name)
            .slice(0, 5)
            .join(' → ')
        : TEXT_LABELS[locale].noStops;

    ctx.fillStyle = '#475569';
    ctx.font = `600 19px ${fontStack}`;
    ctx.fillText(truncateText(ctx, routeLine, cardW - 36), cx + 18, cy + 84);

    if (dayStops.length > 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = `500 16px ${fontStack}`;
      const sub = `${dayStops[0].time || '--:--'} ~ ${dayStops.at(-1)?.time || '--:--'} · ${translate(locale, 'day.itemCount', { count: dayStops.length })}`;
      ctx.fillText(truncateText(ctx, sub, cardW - 36), cx + 18, cy + cardH - 18);
    }
  }

  if (trip.dayCount > maxDaysShown) {
    ctx.fillStyle = '#64748b';
    ctx.font = `700 18px ${fontStack}`;
    ctx.fillText(`+${trip.dayCount - maxDaysShown} more days in Tabiorama`, 56, gridTop + availH + 26);
  }

  // 5. Footer: Budget + Scannable QR Code
  const footY = H - 220;
  drawRoundedRect(ctx, 56, footY, W - 112, 168, 26);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.font = `700 19px ${fontStack}`;
  ctx.fillText(translate(locale, 'budget.total'), 86, footY + 46);

  ctx.fillStyle = '#0f172a';
  ctx.font = `800 40px ${fontStack}`;
  ctx.fillText(totalKRW > 0 ? formatKRW(totalKRW) : translate(locale, 'item.free'), 86, footY + 96);

  if (totalKRW > 0) {
    ctx.fillStyle = '#475569';
    ctx.font = `600 20px ${fontStack}`;
    const subBudget =
      travelers > 1
        ? `≈ ${formatJPY(totalJPY)} · ${translate(locale, 'budget.perPerson')} ${formatKRW(totalKRW / travelers)}`
        : `≈ ${formatJPY(totalJPY)}`;
    ctx.fillText(truncateText(ctx, subBudget, 640), 86, footY + 134);
  } else {
    ctx.fillStyle = '#64748b';
    ctx.font = `600 18px ${fontStack}`;
    ctx.fillText('https://go.tabiorama.workers.dev', 86, footY + 134);
  }

  // Embed QR code if URL fits comfortably
  if (shareUrl && shareUrl.length <= 2600) {
    try {
      const qrDataUrl = await QRCode.toDataURL(shareUrl, {
        width: 260,
        margin: 1,
        errorCorrectionLevel: 'L',
      });
      const qrImg = await loadImage(qrDataUrl);
      ctx.drawImage(qrImg, W - 56 - 152, footY + 18, 132, 132);
    } catch {
      // Skip QR if generation fails.
    }
  }

  return canvas.toDataURL('image/png');
}

export async function downloadTripShareCardPng(
  trip: TripData,
  locale: Locale,
  shareUrl: string,
): Promise<void> {
  const dataUrl = await renderTripShareCardPng(trip, locale, shareUrl);
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${slugifyFileName(trip.title)}-card.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/* -------------------------------------------------------------------------- */
/* 4. Shareable Tabiorama JSON File (.json) + Native OS File Share             */
/* -------------------------------------------------------------------------- */

function sanitizeTripForFileShare(trip: TripData, omitMemos: boolean): TripData {
  if (!omitMemos) return trip;
  return {
    ...trip,
    items: trip.items.map((item) => ({
      ...item,
      memo: '',
      hotelMeta: item.hotelMeta && {
        ...item.hotelMeta,
        address: undefined,
        confirmationCode: undefined,
      },
    })),
  };
}

/** Builds a clean, shareable Tabiorama `.json` File object (optionally stripped of private memos). */
export function buildTripJsonFile(trip: TripData, options: ExportOptions = {}): File {
  const sanitized = sanitizeTripForFileShare(trip, Boolean(options.omitMemos));
  const json = JSON.stringify(sanitized, null, 2);
  const fileName = `${slugifyFileName(trip.title)}.tabiorama.json`;
  return new File([json], fileName, { type: 'application/json' });
}

export function canNativeShareFile(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export function downloadFileBlob(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads a shareable `.tabiorama.json` file. */
export function downloadTripJsonFile(trip: TripData, options: ExportOptions = {}): void {
  downloadFileBlob(buildTripJsonFile(trip, options));
}

/** Opens the OS file-sharing sheet (e.g., KakaoTalk, LINE, AirDrop) or falls back to download. */
export async function shareTripJsonFile(
  trip: TripData,
  options: ExportOptions = {},
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = buildTripJsonFile(trip, options);
  if (canNativeShareFile(file) && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: trip.title,
        files: [file],
      });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }
  downloadFileBlob(file);
  return 'downloaded';
}
