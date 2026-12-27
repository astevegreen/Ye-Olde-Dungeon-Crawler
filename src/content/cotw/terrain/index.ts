import type { SpriteRecipe, TerrainArtConfig, TerrainStyle } from '../../../engine';
import { buildZoneRecipes, type ZoneArt } from './kit';
import { mix } from './pen';
import { TRAIL_RECIPES } from './trail';
import { RIME_HOLLOWS } from './zones/rimeHollows';
import { DWARVEN_WORKS } from './zones/dwarvenWorks';
import { OBSIDIAN_SIPHON } from './zones/obsidianSiphon';
import { TARNISHED_SILVER } from './zones/tarnishedSilver';
import { WORLD_BARK } from './zones/worldBark';
import { MAW_OF_MALICE } from './zones/mawOfMalice';
import { ROTTING_ROOT } from './zones/rottingRoot';
import { TOWN, TOWN_SHOP, TOWN_SMITHY, TOWN_TEMPLE, TOWN_BANK, TOWN_HOUSE, townThingRecipes } from './zones/town';

/**
 * A dungeon zone with its floor and wall edges lifted off the black of unexplored rock: as first
 * painted, explored floor stood at 1.14:1 against it, and players read rooms as void (AI playtest
 * rounds 14-15; owner, 23 Dec 2026). Each colour moves within its own zone's palette.
 */
function lifted(zone: ZoneArt): ZoneArt {
  const p = zone.pal;
  return {
    ...zone,
    pal: {
      ...p,
      floorLo: mix(p.floorLo, p.cap, 0.22),
      floor: mix(p.floor, p.cap, 0.22),
      floorHi: mix(p.floorHi, p.cap, 0.22),
      faceLo: mix(p.faceLo, p.cap, 0.25),
      face: mix(p.face, p.cap, 0.3),
      rim: mix(p.rim, '#ffffff', 0.28),
      cap: mix(p.cap, '#ffffff', 0.16),
    },
  };
}

/**
 * cotw's terrain art (ARCHITECTURE.md §3: art comes from the pack's recipes). Each zone is a
 * `ZoneArt`; the kit expands it into recipes, and `COTW_TERRAIN_ART` tells the renderer how
 * to pick among them (`atlas.terrain`).
 */
const ZONES: readonly ZoneArt[] = [
  ...[RIME_HOLLOWS, DWARVEN_WORKS, OBSIDIAN_SIPHON, TARNISHED_SILVER, WORLD_BARK, MAW_OF_MALICE, ROTTING_ROOT].map(lifted),
  TOWN,
  TOWN_SHOP,
  TOWN_SMITHY,
  TOWN_TEMPLE,
  TOWN_BANK,
  TOWN_HOUSE,
];

export const COTW_TERRAIN_SPRITES: Record<string, SpriteRecipe> = Object.assign({}, ...ZONES.map(buildZoneRecipes), townThingRecipes(), TRAIL_RECIPES);

const floorStyles: Record<string, TerrainStyle> = Object.fromEntries(ZONES.map((z) => [`floor_${z.key}`, { ...z.floor, macro: true }]));

export const COTW_TERRAIN_ART: TerrainArtConfig = {
  styles: {
    ...floorStyles,
    wall: { kind: 'wall', faces: 2 },
    water: { kind: 'area', macro: true },
    chasm: { kind: 'area', macro: true },
    // The town's cobbled lanes blend like a liquid; its fountain spans a 2x2 block.
    town_road: { kind: 'area', macro: true },
    town_fountain: { kind: 'area', macro: true },
    town_fountain_thawed: { kind: 'area', macro: true },
    town_fountain_sapped: { kind: 'area', macro: true },
  },
  contactShadows: true,
  entityShadows: true,
  torch: { radius: 8.5, color: '#ffb269', warmth: 0.65, falloff: 0.16 },
  memory: { desaturate: 0.7, flatten: 0.4, darken: 0.12, tint: '#0e1116', tintAmount: 0.08 },
  // Light sources per zone: lava, banked forge coals, sap, fungus, bile.
  emissive: {
    dwarven_works: {
      chasm: { color: '#ff8a3a', radius: 2.8, strength: 0.2 },
      grotto_hearth: { color: '#f97316', radius: 3.5, strength: 0.28 },
    },
    obsidian_siphon: {
      chasm: { color: '#ff7a2a', radius: 2.4, strength: 0.2 },
      shallow_water: { color: '#ff7a2a', radius: 1.8, strength: 0.12 },
    },
    world_bark: {
      shallow_water: { color: '#c9912f', radius: 2, strength: 0.06 },
      world_bark_campfire: { color: '#fbbf24', radius: 3.5, strength: 0.28 },
    },
    maw_of_malice: {
      chasm: { color: '#d63a4f', radius: 2, strength: 0.08 },
      shallow_water: { color: '#c0394f', radius: 1.5, strength: 0.05 },
    },
    rotting_root: {
      pillar: { color: '#a8d654', radius: 1.8, strength: 0.1 },
      shallow_water: { color: '#8fb040', radius: 1.5, strength: 0.06 },
    },
  },
};
