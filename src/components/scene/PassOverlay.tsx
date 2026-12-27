import { useEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { DECORATIVE_CORRIDORS } from '../../data/realRoutes';
import type { PassZonePolygon, TransitPass } from '../../data/transitPasses';
import type { Locale } from '../../types/trip';
import { getTerrainElevationAt, LAND_BASE_Y, latLonToXZ } from '../../utils/geo';

export interface PassOverlayProps {
  pass: TransitPass | null;
  locale: Locale;
  showLabels?: boolean;
}

/** Never intercept pointer rays meant for stops or map picking. */
const IGNORE_RAYCAST: THREE.Object3D['raycast'] = () => undefined;

const FILL_Y = LAND_BASE_Y + 0.048;
const BORDER_LIFT = 0.072;
const CORRIDOR_LIFT = 0.044;
const BORDER_STEP = 0.42;

interface BuiltZone {
  id: string;
  label: string;
  isInteroperable: boolean;
  color: string;
  fillGeo: THREE.BufferGeometry;
  borderGeos: THREE.BufferGeometry[];
  centroid: [number, number, number];
}

interface BuiltCorridor {
  id: string;
  geometry: THREE.BufferGeometry;
  isHighSpeed: boolean;
}

/** Subdivides a closed [x, z] ring and drapes it onto the terrain surface. */
function buildDrapedBorderPoints(ringXZ: [number, number][]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < ringXZ.length; i += 1) {
    const [x1, z1] = ringXZ[i];
    const [x2, z2] = ringXZ[(i + 1) % ringXZ.length];
    const dist = Math.hypot(x2 - x1, z2 - z1);
    const steps = Math.max(1, Math.ceil(dist / BORDER_STEP));
    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      const x = x1 + (x2 - x1) * t;
      const z = z1 + (z2 - z1) * t;
      out.push(new THREE.Vector3(x, getTerrainElevationAt(x, z) + BORDER_LIFT, z));
    }
  }
  return out;
}

function buildZoneMeshData(zone: PassZonePolygon, pass: TransitPass, locale: Locale): BuiltZone {
  const ringXZ = zone.points.map(([lat, lng]) => latLonToXZ(lat, lng));
  const isInteroperable = Boolean(zone.isInteroperable);
  const color = isInteroperable ? (pass.interopColor ?? pass.color) : pass.color;

  // Fill polygon: Shape lives in XY; rotating by -PI/2 around X maps (x, -z) -> (x, 0, z).
  const shape = new THREE.Shape();
  ringXZ.forEach(([x, z], idx) => {
    if (idx === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  const fillGeo = new THREE.ShapeGeometry(shape, 1);
  fillGeo.rotateX(-Math.PI / 2);

  // Draped border tubes: solid for home zone, dashed segments for interoperable zones.
  const borderPts = buildDrapedBorderPoints(ringXZ);
  const borderGeos: THREE.BufferGeometry[] = [];
  if (borderPts.length >= 3) {
    if (!isInteroperable) {
      const curve = new THREE.CatmullRomCurve3(borderPts, true, 'catmullrom', 0.2);
      const tubularSegments = Math.min(260, Math.max(48, borderPts.length * 2));
      borderGeos.push(new THREE.TubeGeometry(curve, tubularSegments, 0.082, 6, true));
    } else {
      // Dashed perimeter: take 2 steps on, 1 step off along the draped perimeter.
      const dashLen = 3;
      const gapLen = 2;
      const stride = dashLen + gapLen;
      for (let i = 0; i < borderPts.length; i += stride) {
        const segPts: THREE.Vector3[] = [];
        for (let k = 0; k <= dashLen; k += 1) {
          segPts.push(borderPts[(i + k) % borderPts.length]);
        }
        if (segPts.length >= 2) {
          const curve = new THREE.CatmullRomCurve3(segPts, false, 'catmullrom', 0.2);
          borderGeos.push(new THREE.TubeGeometry(curve, segPts.length * 2, 0.056, 5, false));
        }
      }
    }
  }

  // Centroid for floating zone label
  let cx = 0;
  let cz = 0;
  for (const [x, z] of ringXZ) {
    cx += x;
    cz += z;
  }
  cx /= Math.max(1, ringXZ.length);
  cz /= Math.max(1, ringXZ.length);
  const cy = getTerrainElevationAt(cx, cz) + 0.52;

  return {
    id: zone.id,
    label: zone.label[locale],
    isInteroperable,
    color,
    fillGeo,
    borderGeos,
    centroid: [cx, cy, cz],
  };
}

export function PassOverlay({ pass, locale, showLabels = true }: PassOverlayProps) {
  const pulseMatRefs = useRef<THREE.MeshStandardMaterial[]>([]);
  const fillMatRefs = useRef<THREE.MeshBasicMaterial[]>([]);

  const zones = useMemo<BuiltZone[]>(() => {
    if (!pass) return [];
    return pass.zones.map((zone) => buildZoneMeshData(zone, pass, locale));
  }, [pass, locale]);

  const corridors = useMemo<BuiltCorridor[]>(() => {
    if (!pass?.corridorIds?.length) return [];
    const wanted = new Set(pass.corridorIds);
    const built: BuiltCorridor[] = [];
    for (const corridor of DECORATIVE_CORRIDORS) {
      if (!wanted.has(corridor.id) || corridor.points.length < 2) continue;
      const pts = corridor.points.map(
        ([x, y, z]) => new THREE.Vector3(x, y + CORRIDOR_LIFT, z),
      );
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25);
      const isHighSpeed = corridor.kind === 'rail';
      const tubularSegments = Math.min(220, Math.max(24, pts.length * 2));
      const geometry = new THREE.TubeGeometry(
        curve,
        tubularSegments,
        isHighSpeed ? 0.088 : 0.062,
        6,
        false,
      );
      built.push({ id: corridor.id, geometry, isHighSpeed });
    }
    return built;
  }, [pass]);

  useEffect(() => {
    return () => {
      for (const zone of zones) {
        zone.fillGeo.dispose();
        for (const geo of zone.borderGeos) geo.dispose();
      }
    };
  }, [zones]);

  useEffect(() => {
    return () => {
      for (const corridor of corridors) corridor.geometry.dispose();
    };
  }, [corridors]);

  // Subtle living shimmer on covered rail lines & zone tint so the active pass stands out cleanly.
  useFrame(({ clock }) => {
    const wave = 0.5 + 0.5 * Math.sin(clock.getElapsedTime() * 2.4);
    for (const mat of pulseMatRefs.current) {
      if (mat) mat.emissiveIntensity = 0.42 + wave * 0.35;
    }
    for (const mat of fillMatRefs.current) {
      if (mat) {
        const base = (mat.userData.baseOpacity as number | undefined) ?? 0.24;
        mat.opacity = base + wave * 0.05;
      }
    }
  });

  if (!pass) return null;

  pulseMatRefs.current = [];
  fillMatRefs.current = [];

  return (
    <group name="transit-pass-overlay">
      {zones.map((zone) => {
        const baseOpacity = zone.isInteroperable ? 0.14 : 0.26;
        return (
          <group key={zone.id}>
            <mesh
              geometry={zone.fillGeo}
              position={[0, FILL_Y + (zone.isInteroperable ? -0.004 : 0), 0]}
              raycast={IGNORE_RAYCAST}
              renderOrder={2}
            >
              <meshBasicMaterial
                ref={(mat) => {
                  if (mat) {
                    mat.userData.baseOpacity = baseOpacity;
                    fillMatRefs.current.push(mat);
                  }
                }}
                color={zone.color}
                transparent
                opacity={baseOpacity}
                depthWrite={false}
                side={THREE.DoubleSide}
                polygonOffset
                polygonOffsetFactor={-2}
                polygonOffsetUnits={-2}
              />
            </mesh>

            {zone.borderGeos.map((geo, idx) => (
              <mesh key={`${zone.id}-b-${idx}`} geometry={geo} raycast={IGNORE_RAYCAST} renderOrder={4}>
                <meshStandardMaterial
                  ref={(mat) => {
                    if (mat && !zone.isInteroperable) pulseMatRefs.current.push(mat);
                  }}
                  color={zone.color}
                  emissive={zone.color}
                  emissiveIntensity={zone.isInteroperable ? 0.32 : 0.55}
                  roughness={0.35}
                  metalness={0.05}
                  transparent={zone.isInteroperable}
                  opacity={zone.isInteroperable ? 0.8 : 1}
                />
              </mesh>
            ))}

            {showLabels && (
              <Html
                position={zone.centroid}
                center
                zIndexRange={[10, 0]}
                style={{ pointerEvents: 'none' }}
              >
                <div
                  className="pointer-events-none flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold whitespace-nowrap shadow-md backdrop-blur-md select-none"
                  style={{
                    backgroundColor: zone.isInteroperable
                      ? 'rgba(255,255,255,0.88)'
                      : 'rgba(15,23,42,0.86)',
                    borderColor: zone.color,
                    borderStyle: zone.isInteroperable ? 'dashed' : 'solid',
                    color: zone.isInteroperable ? '#1e293b' : '#ffffff',
                  }}
                >
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: zone.color }}
                  />
                  <span>{zone.label}</span>
                </div>
              </Html>
            )}
          </group>
        );
      })}

      {corridors.map((corridor) => (
        <mesh
          key={`pass-line-${corridor.id}`}
          geometry={corridor.geometry}
          raycast={IGNORE_RAYCAST}
          renderOrder={5}
        >
          <meshStandardMaterial
            ref={(mat) => {
              if (mat) pulseMatRefs.current.push(mat);
            }}
            color={pass.color}
            emissive={pass.color}
            emissiveIntensity={corridor.isHighSpeed ? 0.72 : 0.5}
            roughness={0.25}
            metalness={0.1}
          />
        </mesh>
      ))}
    </group>
  );
}
