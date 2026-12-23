import type { TileDefinition } from '../../engine';
import { SKALDIC_RUNESTONE_TILES } from './runestones';
import { IRON_CLANS_BARROW_TILES } from './ironClans';
import { SIPHON_CORE_TILE_DEFINITION } from './siphonPylon';
import { ROT_TILES } from './rot';
import { TRAIL_TILES } from './trailOfTheTaken';

/** Bjarnarhaven's lanes and street furniture (townLayout.ts). */
const townThing = (type: string, name: string, glyph: string, description: string): TileDefinition => ({
  type,
  name,
  passable: false,
  walkable: false,
  transparent: true,
  blocksProjectiles: false,
  glyph,
  description,
});

/**
 * Castle of the Winds campaign-specific tile definitions (ARCHITECTURE.md §3).
 * Extracted from engine built-in TILES so the core engine remains completely pack-neutral.
 */
export const COTW_TILES: TileDefinition[] = [
  ...TRAIL_TILES,
  {
    type: 'town_road',
    name: 'Cobbled Lane',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: ',',
    description: 'Frost-heaved cobbles, swept clear of the worst of the snow.',
  },
  townThing('town_pine', 'Snow-laden Pine', 'T', 'A dark pine bowed under its load of snow.'),
  townThing('town_fountain', 'Frozen Fountain', 'F', 'The plaza fountain, frozen solid beneath a carved raven.'),
  townThing('town_statue', 'Statue of a Hero', 'A', 'A weathered stone warrior, hammer raised against the long winter.'),
  townThing('town_hay_cart', 'Hay Cart', 'H', 'A farm cart heaped with hay for the stables.'),
  townThing('town_goods_cart', 'Goods Cart', 'C', "A trader's cart stacked with crates and sacks."),
  townThing('town_barrels', 'Barrels', 'O', 'Iron-hooped barrels of ale, salt fish and pitch.'),
  townThing('town_woodpile', 'Woodpile', 'L', 'Split logs stacked for the hearths.'),
  townThing('town_market_stall', 'Market Stall', 'M', 'A market stall under a faded striped awning.'),
  // One tell per service, beside the one who sells it (N14, tracker 4.9; townLayout.ts TOWN_FURNISHINGS).
  townThing('town_crates', 'Stacked Crates', 'X', "Olaf's stock: rope, lamp oil, salt and bread, crated and chalked with prices."),
  townThing('town_anvil', 'Anvil', 'N', "Gunther's anvil, ringing still from the last blade. He will raise your steel a step here."),
  townThing('town_rune_stone', 'Rune-Carving Stone', 'Q', "Thrain's carving stone, its face scored with half-cut runes of return."),
  townThing('town_cauldron', 'Cauldron', 'U', "Astrid's cauldron, simmering something green over a peat fire."),
  townThing('town_shrine', "Thor's Altar", 'Y', "A stone altar under Thor's hammer. Torvald heals and cleanses here, and takes cursed things as offerings."),
  townThing('town_lectern', 'Lectern and Tomes', 'K', "Mimir's lectern, piled with tomes on things found in the dark and the beasts that dwell there."),
  townThing('town_strongbox', 'Strongbox', 'V', "Haakon's iron-bound strongbox, where coin of every metal is weighed and changed."),
  townThing('town_kennel', 'Kennel', 'D', "Ranvild's kennel of wolfhounds, straw-floored and loud. Companions are revived and taught here."),
  // The town as Act 2 changes it (townStages.ts): the Thaw, the Roots, the Herald, the altar and the oath.
  townThing('town_fountain_thawed', 'Plaza Fountain', 'F', 'The plaza fountain, running again beneath its carved raven. Steam lifts off the water.'),
  townThing('town_fountain_sapped', 'Sap-Fouled Fountain', 'F', 'The fountain still runs, but black sap threads the water and stains the basin like old blood.'),
  townThing('town_stall_open', 'Market Stall', 'M', 'A market stall with its awning up and its board laid with fish, wool and dried apples.'),
  townThing('town_toppled_cart', 'Overturned Cart', 'H', 'The hay cart, thrown on its side by a tremor, its load spilled in the snow.'),
  townThing('town_world_roots', 'Black Roots', 'R', 'Roots as thick as a man, black and wet, broken up through the cobbles from somewhere far below.'),
  townThing('town_laden_cart', 'Laden Cart', 'C', 'A cart packed for the road: bedding, a chest, a spinning wheel lashed on top.'),
  townThing('town_ward_stone', 'Ward-Stone', 'W', "One of Father Torvald's ward-stones, cut with Thor's hammer and smeared with holy oil."),
  townThing('town_weapon_rack', 'Weapon Rack', 'I', 'Spears and axes racked for the muster. Every hand in Bjarnarhaven that can hold one has drawn one.'),
  townThing('town_memorial_stone', 'Memorial Stone', 'S', 'A small standing stone cut with a name, for one who did not come home from the Siphon Altar.'),
  townThing('town_sol_brazier', "Sól's Brazier", 'B', 'A brazier kept burning for Sól, lit the day word came that the hero broke the troll-wife’s oath and took the fire.'),
  townThing('town_thrym_shrine', "Thrym's Frost-Shrine", 'J', 'A cairn of rime-crusted stones for Thrym, raised the day word came that the hero honored the troll-wife’s oath and took the cold.'),
  {
    type: 'town_tremor_crack',
    name: 'Tremor Crack',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '%',
    description: 'The frozen ground split by a tremor from far below. Warm air sighs out of it.',
  },
  {
    type: 'town_black_sap',
    name: 'Black Sap',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '~',
    description: 'Black sap welling up between the stones, smelling of rot and old wood.',
  },
  {
    // Opens where Níðhögg falls: the way into Ragnarök (quest.ts, ending 'ragnarok').
    type: 'gateway_valhalla',
    name: 'The Split Root',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '▲',
    description: 'Where Níðhögg fell, the World Root has split open onto fire and storm. Step through, and the age of the gods ends.',
    interactionHandlerId: 'quest_victory_portal',
    visual: 'portal',
  },
  {
    // Opens where Níðhögg is driven off: the way home (index.ts bossFleeResolutions, ending 'sealed').
    type: 'gateway_home',
    name: 'The Path of Light',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '▲',
    description: 'The gnawed root has knit closed, and a path of warm light runs up toward Bjarnarhaven. Step through to go home.',
    interactionHandlerId: 'quest_victory_portal',
    visual: 'portal',
  },
  {
    type: 'altar_tyr',
    sacred: true,
    name: 'Ancient Altar of Tyr',
    passable: true,
    walkable: true,
    transparent: true,
    // Drawn as an altar fixture, like the rune altars below; the glyph is Tyr's rune.
    visual: 'altar',
    glyph: 'ᛏ',
    description: 'A weathered runic altar consecrated to Tyr, god of justice. Blood-stained defilement clings to the ancient runes.',
    interactionHandlerId: 'altar_tyr',
    landmarkLabel: 'Altar of Tyr',
  },
  {
    // Stamped by the floor-22 siphon vault's layout legend (hostageRitual.ts).
    type: 'siphon_altar',
    name: 'Siphon Altar of Járnviðr',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '_',
    description: 'An ancient obsidian altar marked with blood runes, its grooves pooled with dark vitriol.',
    interactionHandlerId: 'blood_altar_ritual',
    landmarkLabel: 'Siphon Altar',
  },
  {
    // A learning stone (COTW_MAGIC.learningStones): set a carrier's shard in it to learn a spell.
    type: 'broken_runestone',
    sacred: true,
    name: 'Broken Runestone',
    passable: true,
    walkable: true,
    transparent: true,
    visual: 'altar',
    glyph: 'ᛉ',
    description: 'A runestone split across its face. A splinter is missing from the break, and it hums as if it were close.',
    landmarkLabel: 'Broken Runestone ᛉ',
  },
  {
    // Spell altar (COTW_MAGIC.altars): one rite, then spent.
    type: 'galdr_altar_tyr',
    sacred: true,
    name: "Tyr's Oath-Stone",
    passable: true,
    walkable: true,
    transparent: true,
    visual: 'altar',
    glyph: 'ᛏ',
    description: 'A runestone carved with a wolf and a severed hand. It hums with oaths.',
    interactionHandlerId: 'galdr_altar_tyr',
    landmarkLabel: "Tyr's Oath-Stone ᛏ",
  },
  {
    // Spell altar (COTW_MAGIC.altars): one rite, then spent.
    type: 'galdr_altar_odin',
    sacred: true,
    name: "Odin's Gallows-Stone",
    passable: true,
    walkable: true,
    transparent: true,
    visual: 'altar',
    glyph: 'ᚨ',
    description: 'A gallows-shaped stone hung with nine rotted cords.',
    interactionHandlerId: 'galdr_altar_odin',
    landmarkLabel: "Odin's Gallows-Stone ᚨ",
  },
  {
    // Spell altar (COTW_MAGIC.altars): one rite, then spent.
    type: 'galdr_altar_hel',
    name: "Hel's Grave-Altar",
    passable: true,
    walkable: true,
    transparent: true,
    visual: 'altar',
    glyph: 'ᛉ',
    description: 'A half-buried altar, one side living stone, the other cold and black.',
    interactionHandlerId: 'galdr_altar_hel',
    landmarkLabel: "Hel's Grave-Altar ᛉ",
  },
  {
    // Spell altar (COTW_MAGIC.altars): one rite, then spent.
    type: 'galdr_altar_loki',
    name: "Loki's Cairn",
    passable: true,
    walkable: true,
    transparent: true,
    visual: 'altar',
    glyph: 'ᛚ',
    description: 'A leaning cairn that is never quite the same shape twice.',
    interactionHandlerId: 'galdr_altar_loki',
    landmarkLabel: "Loki's Cairn ᛚ",
  },
  ...SKALDIC_RUNESTONE_TILES,
  ...IRON_CLANS_BARROW_TILES,

  // --- Act 1 Campfire Grotto: The Dwarven Hearth Grotto (Floor 13) ---
  {
    type: 'dwarven_cascade_veil',
    name: 'Subterranean Cascade',
    passable: true,
    walkable: true,
    transparent: false,
    glyph: '≈',
    description:
      'A rushing veil of cold mountain runoff pouring from a fissure in the rock. The spray obscures the passage behind it.',
  },
  {
    type: 'grotto_hearth',
    name: 'Dwarven Hearth',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '♨',
    landmarkLabel: 'Dwarven Hearth',
    description:
      'An ancient iron-banded stone hearth glowing with banked geothermal embers. The radiating warmth soothes tired bones and dispels the dungeon chill.',
    interactionHandlerId: 'choice_dwarven_hearth',
  },
  {
    type: 'grotto_mineral_spring',
    name: 'Thermal Mountain Spring',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '~',
    description:
      'A bubbling pool of crystal-clear mineral water. Wisps of steam rise gently into the quiet air.',
    interactionHandlerId: 'choice_dwarven_spring',
  },
  {
    type: 'grotto_stone_bench',
    name: 'Carved Basalt Bench',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: 'π',
    description:
      'A low bench carved directly into the basalt wall, polished smooth by centuries of miners resting in peace.',
  },
  {
    type: 'grotto_supplies',
    name: 'Wayfarer Supplies',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '⌂',
    description:
      'A weathered copper kettle, dried mountain herbs, and a bundle of dry kindling left behind for weary travelers.',
  },

  // --- Act 2 Campfire Grotto: The Heartwood Knothole (Floor 37) ---
  {
    type: 'root_curtain_veil',
    name: 'Woven Root Curtain',
    passable: true,
    walkable: true,
    transparent: false,
    glyph: '}',
    description:
      'A dense curtain of hanging tree rootlets, woven lianas, and weeping amber bark. The fibrous tendrils yield easily to a gentle push.',
  },
  {
    type: 'world_bark_campfire',
    name: 'Amber Peat Fire',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '♨',
    landmarkLabel: 'Amber Hearth',
    description:
      'A low campfire of fragrant dried peat and pine resin glowing within a ring of smooth river stones. It crackles softly, driving away the creeping blight.',
    interactionHandlerId: 'choice_world_bark_hearth',
  },
  {
    type: 'world_bark_sap_pool',
    name: 'Living Sap Font',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '~',
    description:
      'A natural hollow in the heartwood catching slow, golden droplets of uncorrupted Yggdrasil sap. The liquid gleams with gentle warmth.',
    interactionHandlerId: 'choice_world_bark_font',
  },
  {
    type: 'world_bark_moss_bed',
    name: 'Star-Lichen Bed',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '≈',
    description:
      'A thick, springy bed of emerald moss and luminescent star-lichen. It yields gently underfoot, smelling of rain and fresh soil.',
  },
  {
    type: 'world_bark_chimes',
    name: 'Carved Root Talismans',
    passable: true,
    walkable: true,
    transparent: true,
    glyph: '♪',
    description:
      'Polished alder chimes and woven bark talismans hung on fine sinew. They chime in gentle, rhythmic tones whenever the cavern breathes.',
  },
  // Floor 21's drinking pylon (siphonPylon.ts): shattering it relights the floor.
  SIPHON_CORE_TILE_DEFINITION,

  // --- Act 2 Nornic Reliquaries & Mythic Encounters ---
  {
    type: 'urdr_pool',
    name: "Urðr's Pool",
    passable: true,
    walkable: true,
    transparent: true,
    visual: 'altar',
    glyph: 'ᚢ',
    landmarkLabel: "Urðr's Pool",
    description:
      'A subterranean basin of silver-rimmed holy water fed by the sacred Well of Urðr at the roots of Yggdrasil. The past ripples across its mirrored surface.',
    interactionHandlerId: 'urdr_pool_choice',
  },
  {
    type: 'verdandi_loom',
    name: "Verðandi's Loom",
    passable: true,
    walkable: true,
    transparent: true,
    visual: 'altar',
    glyph: 'ᚹ',
    landmarkLabel: "Verðandi's Loom",
    description:
      'An ancient vertical warp-weighted loom woven directly out of living heartwood branches. The shuttle moves with the rhythmic heartbeat of Midgard.',
    interactionHandlerId: 'verdandi_loom_choice',
  },
  {
    type: 'ratatoskr_perch',
    name: 'Roost of Ratatoskr',
    passable: true,
    walkable: true,
    transparent: true,
    visual: 'altar',
    glyph: 'ᚱ',
    landmarkLabel: 'Roost of Ratatoskr',
    description:
      'A cozy hollow in the colossal trunk lined with lichen, pine-nuts, and polished pebbles. The cosmic squirrel’s chattering echoes from within.',
    interactionHandlerId: 'ratatoskr_roost_choice',
  },
  {
    type: 'skuld_mirror',
    name: "Skuld's Mirror",
    passable: true,
    walkable: true,
    transparent: true,
    visual: 'altar',
    glyph: 'ᛋ',
    landmarkLabel: "Skuld's Mirror",
    description:
      'A towering frame of frost-carved bone enclosing a polished pool of dark volcanic glass. The portents of what shall be churn within its obsidian depth.',
    interactionHandlerId: 'skuld_mirror_choice',
  },
  ...ROT_TILES,
];

