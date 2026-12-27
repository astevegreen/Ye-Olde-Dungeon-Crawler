import type { GameContentManifest } from '../../engine';
import { COTW_MONSTERS } from './monsters';
import { COTW_ITEMS } from './items';
import { COTW_SPELLS } from './spells';
import { COTW_WAVE_ONE_SURFACES } from './waveOneSpells';
import { COTW_WAVE_TWO_HANDLERS, COTW_WAVE_TWO_SURFACES, FYLGJA_BURST_STATUS, MIRED_STATUS, RIME_SHATTER_STATUS } from './waveTwoSpells';
import { COTW_TOWN } from './town';
import { COTW_QUEST } from './quest';
import { COTW_ATLAS_THEME } from './atlas';
import { COTW_STARTER_KIT } from './character';
import { COTW_MAGIC } from './magic';
import { COTW_DEEPEST_FLOOR_COUNTER, DEEPEST_FLOOR_HOOK } from './spellTablets';
import { COTW_AFFINITY_MATRIX } from './elements';
import { COTW_EQUIPMENT_SLOTS } from './slots';
import { COTW_THEME_TOKENS } from './theme';
import {
  COTW_VAULTS,
  DWARVEN_HEARTH_FLOOR,
  DWARVEN_HEARTH_VAULT_ID,
  CHARIOT_FORGE_VAULT_ID,
  BILE_SUMP_VAULT_ID,
  MARROW_OSSUARY_VAULT_ID,
  CHARIOT_FORGE_FLOOR,
  WORLD_BARK_FLOOR,
  WORLD_BARK_VAULT_ID,
  URDR_POOL_VAULT_ID,
  URDR_POOL_FLOOR,
  VERDANDI_LOOM_VAULT_ID,
  VERDANDI_LOOM_FLOOR,
  RATATOSKR_ROOST_VAULT_ID,
  RATATOSKR_ROOST_FLOOR,
  SKULD_MIRROR_VAULT_ID,
  SKULD_MIRROR_FLOOR,
} from './vaults';
import { COTW_BOSS_SPRITES, COTW_COMPANION_SPRITES, COTW_FAMILY_SPRITES, COTW_HERO_SPRITE, COTW_ITEM_AURAS, COTW_ITEM_PIXEL_SPRITES, COTW_SPRITE_RECIPES, COTW_TOWNSFOLK_SPRITES, COTW_FIXTURE_ART, COTW_PORTRAITS, COTW_UI_PIXEL_ICONS } from './sprites';
import { COTW_SCREEN_ART } from './screens';
import { COTW_CHOICES } from './choices';
import { COTW_SPELL_FX } from './fx';
import { COTW_PACTS } from './pacts';
import { COTW_RENOWN_MILESTONES, COTW_RENOWN_TITLES } from './renown';
import { COTW_OBJECTIVES, SHOP_VISIT_HOOK } from './objectives';
import { COTW_COMPANIONS } from './companions';
import { GIANT_BLOOD_STATUS, giantBloodHandler, GIANT_BLOOD_BOOTSTRAP_HOOK } from './giantBlood';
import { FLOOR21, FLOOR21_PYLON_VAULT_ID, ZEALOT_LEADER_TRIGGER } from './siphonPylon';
import { FLOOR30 } from './bileSump';
import { COTW_DARKNESS_HANDLERS, COTW_DARKNESS_HOOK, DARKNESS_STATUS, EMBOLDENED_STATUS, TORCHLIT_STATUS } from './darkness';
import { BURNING_STATUS, burningHandler } from './burning';
import { COTW_MONSTER_SCALING } from './monsterScaling';
import { COTW_PROGRESSION } from './progression';
import { COTW_COMBAT } from './combat';
import { COTW_ATTRIBUTE_MILESTONES } from './milestones';
import { COTW_FAMILY_PERKS, COTW_LEVEL_MILESTONES, COTW_MILESTONE_PERKS, COTW_PERKS } from './perks';
import { COTW_COINAGE } from './coinage';
import { COTW_ITEM_FAMILIES } from './itemFamilies';
import { COTW_LOOT_RATES } from './loot';
import { OATH_HOLD_HOOK, OATH_SIDE_HOOK, OATH_TRIGGER, TEAR_LEFT_BEHIND_HOOK } from './oath';
import { HEARTH_COLD_HOOK } from './hearthCold';
import { ALTAR_MARKS, HOSTAGE_VILLAGERS, SIPHON_GIFT_TRIGGERS, SIPHON_RITUAL_FLOOR, SIPHON_RITUAL_HOOKS, SIPHON_TIMED_EVENT, SIPHON_VAULT_ID } from './hostageRitual';
import { COTW_HOMECOMING_HOOK } from './homecoming';
import { GUDRUN, TRAIL_FLOOR, TRAIL_HOOK, TRAIL_VAULT_ID } from './trailOfTheTaken';
import { COTW_PROLOGUE, COVEN_CHANNELER_STRATEGY, PROLOGUE_HOOKS, PROLOGUE_TIMED_EVENT } from './prologue';
import { COTW_TILES } from './tiles';
import { WARDED_THRALL_HOOK } from './wardedThrall';
import { COTW_TOWN_FURNISHING_HOOK } from './townFurnishings';
import { COTW_TOWN_STAGES_HOOK } from './townStages';
import { COTW_HREFNA_HOOK } from './hrefna';
import { COTW_FLOOR_HAZARDS, COTW_ROOM_DECORATION } from './floorBands';
import { COTW_FLOOR_LAYOUTS, COTW_FLOOR_SIZE } from './floorLayouts';
import { COTW_MONSTER_CATEGORIES } from './monsterCategories';
import { COTW_FACTIONS, COTW_MERCHANT_PRICING, COTW_TEMPLE_MET_HOOK } from './factions';
import { COTW_FIRST_TIME_HINTS, MEGIN_GLOSS_HOOK } from './hints';
import { COTW_RELIC_HOOK } from './relic';
import {
  COTW_FIRST_ALTAR_RITE_HOOK,
  COTW_FIRST_STONE_READ_CATCH_UP_HOOK,
  COTW_FIRST_STONE_READ_HOOK,
  COTW_FIRST_VOID_DEBT_HOOK,
  COTW_VOID_DEBT_BEFORE_HOOK,
  FIRST_STONE_READ_TRACKED_FLAG,
} from './firstSpell';
import { IRON_CLANS_BARROW_PLACEMENTS, IRON_CLANS_HOOKS, IVALDA } from './ironClans';
import { SKALDIC_RUNESTONE_LORE } from './runestones';
import { ROT_FIXED_TILE_PLACEMENTS, ROT_HOOKS, ROT_MARKS, ROT_SCRIPTED_VAULT_PLACEMENTS, ROT_TRACKED_MILESTONES } from './rot';
import {
  VIDNIR_DEFEATED_TRIGGER,
  COTW_ZONE_VIGNETTES_HOOK,
  COTW_SVART_TAUNT_HOOK,
  COTW_TOWN_REACTIVE_HOOK,
  COTW_COMPANION_BARKS_HOOK,
  COTW_NORN_CHOICES_HOOK,
} from './narrative';

export const cotwManifest: GameContentManifest = {
  id: 'cotw',
  name: 'Castle of the Winds',
  description: 'Classic Norse-themed roguelike fantasy adventure in Midgard.',
  branding: {
    hallOfFameName: 'Hall of Valhalla',
    hallOfFameShortName: 'Valhalla',
    worldName: 'Midgard',
    victoryTitle: 'Victory in Midgard!',
    victoryBanner: 'The Hearth-Tear is home, and the root is answered!',
    fallenBanner: 'Your soul departs Midgard, and the Norns cut your thread.',
    xpName: 'Megin',
    // Seiðr: the Norse practice of magic, the spell resource under the blue orb.
    manaName: 'Seiðr',
    healthGlyph: 'ᚦ',
    manaGlyph: 'ᚨ',
    ornament: 'ᚠ ᚢ ᚦ ᚨ ᚱ ᚲ',
    loreTitle: 'Carved Verses',
    loreVerseLabel: 'Saga',
    loreNoteLabel: 'Rune-lore',
  },
  tiles: COTW_TILES,
  monsters: COTW_MONSTERS,
  items: COTW_ITEMS,
  spells: COTW_SPELLS,
  surfaceBehaviours: {
    surfaces: { ...COTW_WAVE_ONE_SURFACES.surfaces, ...COTW_WAVE_TWO_SURFACES.surfaces },
    gases: { ...COTW_WAVE_ONE_SURFACES.gases, ...COTW_WAVE_TWO_SURFACES.gases },
  },
  town: COTW_TOWN,
  quest: COTW_QUEST,
  atlas: COTW_ATLAS_THEME,
  starterKit: COTW_STARTER_KIT,
  affinityMatrix: COTW_AFFINITY_MATRIX,
  equipmentSlots: COTW_EQUIPMENT_SLOTS,
  theme: COTW_THEME_TOKENS,
  vaults: COTW_VAULTS,
  spriteRecipes: COTW_SPRITE_RECIPES,
  pixelSprites: { ...COTW_FAMILY_SPRITES, ...COTW_BOSS_SPRITES, ...COTW_COMPANION_SPRITES, ...COTW_TOWNSFOLK_SPRITES, ...COTW_ITEM_PIXEL_SPRITES, ...COTW_UI_PIXEL_ICONS },
  itemAuras: COTW_ITEM_AURAS,
  heroSprite: COTW_HERO_SPRITE,
  spellFx: COTW_SPELL_FX,
  fixtureArt: COTW_FIXTURE_ART,
  portraits: COTW_PORTRAITS,
  screenArt: COTW_SCREEN_ART,
  presetNames: ['Sven', 'Astrid', 'Bjorn', 'Freya'],
  choices: COTW_CHOICES,
  magic: COTW_MAGIC,
  pacts: COTW_PACTS,
  // Pacts are sworn with Sage Mimir, as Odin pledged an eye at Mímir's well for wisdom.
  pactKeeperNpcId: 'npc-sage',
  // Mimir's closing saying when his run advice finds nothing to warn of; flavour only, no rule.
  // Two echo the Hávamál (stanzas 10 and 76).
  advisorQuotes: [
    '"The Allfather paid an eye at my well for wisdom. Forethought costs you far less."',
    '"Cattle die, kinsmen die, you too shall die; but a name won well in the deep never dies."',
    '"No better burden bears a wanderer than wit, and none worse than a pack too heavy to run with."',
    '"Seiðr is borrowed breath. Spend it as a miser spends silver, and the deep will not keep you."',
    '"The Norns spin for the bold and the wary alike; only the careless find their thread cut short."',
  ],
  firstTimeHints: COTW_FIRST_TIME_HINTS,
  // F1's Spellbook and aiming cards: how Seiðr comes back (resting, the temple, potions) and
  // where spells come from (learningStones.ts, killRites.ts, Astrid's tablets).
  helpNotes: {
    spellbook:
      'Seiðr returns as you rest, at the Temple of Thor and from Seiðr potions. Spells come from broken runestones (bring each the shard a monster of its floor holds), kill rites, and Astrid’s tablets for a stone you missed.',
    targeting: 'Seiðr returns by resting, at the Temple of Thor and from Seiðr potions; new spells come from broken runestones, kill rites and Astrid’s rune tablets.',
  },
  traps: [
    { type: 'pit', name: 'Hidden Pit', damage: 10, disarmDifficulty: 12, minFloor: 1 },
    { type: 'arrow', name: 'Tripwire Dart Trap', damage: 8, disarmDifficulty: 14, minFloor: 3 },
    { type: 'teleport', name: 'Teleportation Rune', damage: 0, disarmDifficulty: 15, minFloor: 8 },
    { type: 'alarm', name: 'Brass Alarm Trap', damage: 0, disarmDifficulty: 10, minFloor: 5 },
  ],
  // Unlock depths set by the owner (2026-10-07): pits from 1, darts from 3, alarms from 5,
  // teleport runes from 8.
  // Traps per generated floor, by band: the table the trap generator shipped with (55b7ccc),
  // which the owner chose to keep on 2026-10-07. The town, the prologue and the boss lair get
  // none.
  trapPlacement: {
    perFloor: [
      { minFloor: 1, min: 0, max: 1 },
      { minFloor: 5, min: 1, max: 2 },
      { minFloor: 10, min: 1, max: 3 },
      { minFloor: 25, min: 2, max: 4 },
    ],
  },
  // Each riddle stands in for its milestone in the Story until it is achieved.
  // Riddles: Claude's wording at the owner's request, checked against what each milestone
  // actually takes (2026-10-02). The owner may still reword any of them.
  trackedMilestones: [
    { flag: 'relic_recovered', label: 'Hearth-Tear Reclaimed', description: 'Took back the stolen shard of Sól’s sun-chariot from the Sun-Chariot Warden.', icon: '☀️', riddle: 'Where the coven forges stolen sunfire, a burning keeper holds a shard of the sun. Take it back.' },
    { flag: 'nidhogg_slain', label: 'Níðhögg Slain', description: 'Struck down Níðhögg at the root of Yggdrasil, and split the World Tree.', icon: '👑', riddle: 'At the root’s last ring the corpse-gnawer feeds. A blade can end it, if you will pay what ending costs.', riddleAfterFlag: 'vidnir_slain' },
    { flag: 'tyr_purified', label: 'Altar of Tyr Cleansed', description: 'Purified the defiled altar on Floor 3 with an oath and a solemn sacrifice.', icon: '⚖️', riddle: 'Thrice below, the oath-god’s stone stands fouled. He gave a hand; it asks a gift of yours.' },
    { flag: 'oath_resolved', label: "The Matriarch's Blood-Oath", description: 'Struck a lasting bargain with a troll-wife matriarch to sever the siphon on the village.', icon: '🩸', riddle: 'With the sun-shard won back, a troll-mother bargains in blood. Hot or cold, her price is kept forever.' },
    { flag: 'nidhogg_root_sealed', label: 'The Root Sealed', description: 'Drove Níðhögg from the rotting root of Yggdrasil without ending it.', icon: '🌳', riddle: 'Not every wyrm need die. Wound the gnawer until it turns tail, then give chase, and it may slink back to the dark.', riddleAfterFlag: 'vidnir_slain' },
    { flag: 'savior_of_jarnvidr', label: 'Savior of Járnviðr', description: 'Rescued all four captive villagers from the sacrificial blood siphon.', icon: '🛡️', riddle: 'Four of the village bleed to feed an iron wood. Reach them all before the bowl runs full.' },
    { flag: 'blood_tainted_hero', label: 'The Blood-Tainted', description: 'Gave all four captives to the Siphon Altar.', icon: '🩸', riddle: 'A book of red letters opens only while the innocent bleed. To read it is to wear it.' },
    { flag: 'vidnir_slain', label: "The Wyrm's Fate Revealed", description: 'Learned from the dying herald Víðnir that slaying Níðhögg will split Yggdrasil and trigger Ragnarök, while driving it off will seal the root.', icon: '🐉', riddle: 'At the wyrm’s maw a herald keeps its master’s secret, and speaks it only dying.' },
    { flag: 'dwarven_hearth_rested', label: 'Dwarven Hearth Respite', description: 'Found solace in the secluded thermal grotto behind the rushing cascade.', icon: '♨️', riddle: 'Behind falling water in the smiths’ halls, old coals still keep a warm place to sleep.' },
    { flag: 'world_bark_hearth_rested', label: 'Heartwood Sanctuary', description: 'Rested in the peaceful hollow among the ancient roots of Yggdrasil.', icon: '🌳', riddle: 'Inside the world-tree’s bark an amber fire burns. Sit by it, and the roots keep watch.' },
    { flag: 'urdr_pool_resolved', label: "Urðr's Judgment", description: 'Answered for past deeds at the sacred Well of Urðr.', icon: '🌊', riddle: 'Where mercury pools below the works, the first Norn remembers all you have spared or spent.' },
    { flag: 'verdandi_loom_resolved', label: "Verðandi's Weave", description: 'Chose a strand of fate upon Verðandi’s Loom.', icon: '🕸️', riddle: 'On the living bark a shuttle flies, measuring the rot against the wood.' },
    { flag: 'ratatoskr_roost_resolved', label: 'Roost of Ratatoskr', description: 'Humored the cosmic messenger upon the World-Bark.', icon: '🐿️', riddle: 'Between root and bough scuttles a sharp tongue with news of two worlds.' },
    { flag: 'skuld_mirror_resolved', label: "Skuld's Portent", description: 'Gazed upon the final hour in Skuld’s Mirror.', icon: '🪞', riddle: 'Before the heartwood, a dark glass shows what shall be when dragon meets blade.' },
    // Act II, The Rot Below (rot.ts).
    ...ROT_TRACKED_MILESTONES,
  ],
  // The runestones' verses and rune-lore, kept in the Story's Carved Verses once read.
  loreEntries: SKALDIC_RUNESTONE_LORE,
  renownMilestones: COTW_RENOWN_MILESTONES,
  renownTitles: COTW_RENOWN_TITLES,
  objectives: COTW_OBJECTIVES,
  companions: COTW_COMPANIONS,
  monsterScaling: COTW_MONSTER_SCALING,
  progressionConfig: COTW_PROGRESSION,
  combatConfig: COTW_COMBAT,
  coinage: COTW_COINAGE,
  itemFamilies: COTW_ITEM_FAMILIES,
  loot: COTW_LOOT_RATES,
  actionHooks: [
    GIANT_BLOOD_BOOTSTRAP_HOOK,
    COTW_DARKNESS_HOOK,
    MEGIN_GLOSS_HOOK,
    ...PROLOGUE_HOOKS,
    SHOP_VISIT_HOOK,
    ...SIPHON_RITUAL_HOOKS,
    COTW_HOMECOMING_HOOK,
    DEEPEST_FLOOR_HOOK,
    COTW_ZONE_VIGNETTES_HOOK,
    TRAIL_HOOK,
    WARDED_THRALL_HOOK,
    COTW_SVART_TAUNT_HOOK,
    OATH_SIDE_HOOK,
    COTW_TOWN_REACTIVE_HOOK,
    HEARTH_COLD_HOOK,
    COTW_COMPANION_BARKS_HOOK,
    COTW_NORN_CHOICES_HOOK,
    COTW_TOWN_FURNISHING_HOOK,
    COTW_TOWN_STAGES_HOOK,
    COTW_TEMPLE_MET_HOOK,
    COTW_RELIC_HOOK,
    OATH_HOLD_HOOK,
    TEAR_LEFT_BEHIND_HOOK,
    ...IRON_CLANS_HOOKS,
    COTW_FIRST_STONE_READ_HOOK,
    COTW_FIRST_STONE_READ_CATCH_UP_HOOK,
    COTW_VOID_DEBT_BEFORE_HOOK,
    COTW_FIRST_VOID_DEBT_HOOK,
    COTW_FIRST_ALTAR_RITE_HOOK,
    // After the teaching hooks, so she answers to what this action taught.
    COTW_HREFNA_HOOK,
    ...ROT_HOOKS,
  ],
  storyChoiceTriggers: [OATH_TRIGGER, ZEALOT_LEADER_TRIGGER, VIDNIR_DEFEATED_TRIGGER, ...SIPHON_GIFT_TRIGGERS],
  attributeMilestones: COTW_ATTRIBUTE_MILESTONES,
  levelMilestones: COTW_LEVEL_MILESTONES,
  perks: [...COTW_PERKS, ...COTW_MILESTONE_PERKS, ...COTW_FAMILY_PERKS],
  monsterCategories: COTW_MONSTER_CATEGORIES,
  timedEvents: [PROLOGUE_TIMED_EVENT, SIPHON_TIMED_EVENT],
  // The night raid a new hero begins with (prologue.ts).
  prologue: COTW_PROLOGUE,
  aiStrategies: { [COVEN_CHANNELER_STRATEGY.id]: COVEN_CHANNELER_STRATEGY },
  bossFleeResolutions: [
    {
      monsterDefinitionId: 'nidhogg',
      fleeTurnsRequired: 5,
      fleeBeginMessage: 'Níðhögg reels, cornered and bleeding. Stay your blade and let it run five turns, and it will flee for good.',
      sealedFlag: 'nidhogg_root_sealed',
      portalTileId: 'gateway_home',
      portalMessage: 'Where Níðhögg fled, the gnawed root knits closed and a path of light opens toward home. Step onto it to go back to Bjarnarhaven.',
    },
  ],
  initialWorldState: {
    flags: { [FIRST_STONE_READ_TRACKED_FLAG]: true },
    counters: {},
    factions: {
      townsfolk: 10,
      temple_standing: 0,
      iron_clans: -15,
      sap_tappers: 0,
    },
  },
  factions: COTW_FACTIONS,
  deepestFloorCounter: COTW_DEEPEST_FLOOR_COUNTER,
  heroMarks: [...ALTAR_MARKS, ...ROT_MARKS],
  statusEffects: [
    {
      id: 'poison',
      name: 'Poison',
      tickMessage: '{name} suffers periodic poison damage!',
      expireMessage: 'The poison has run its course in {name}.',
    },
    {
      id: 'paralysis',
      name: 'Paralysis',
      expireMessage: '{name} is no longer paralyzed.',
    },
    {
      id: 'slow',
      name: 'Slow',
      expireMessage: "{name}'s sluggishness fades and speed normalizes.",
    },
    {
      id: 'haste',
      name: 'Haste',
      expireMessage: "{name}'s supernatural haste subsides.",
    },
    {
      id: 'blindness',
      name: 'Blindness',
      expireMessage: "{name}'s vision returns!",
    },
    {
      id: 'stunned',
      name: 'Stunned',
      expireMessage: '{name} recovers from the stunning blow and regains composure.',
    },
    {
      id: 'pacified',
      name: 'Grið',
      applyMessage: '{name} lays down its arms.',
    },
    {
      id: 'rises_when_slain',
      name: 'Draugr-call',
      applyMessage: 'A death-curse settles on {name}.',
    },
    {
      id: GIANT_BLOOD_STATUS,
      name: "Giant's Blood",
      hudColor: '#38bdf8',
    },
    {
      id: BURNING_STATUS,
      name: 'Burning',
    },
    {
      id: DARKNESS_STATUS,
      name: 'Darkness',
    },
    {
      id: TORCHLIT_STATUS,
      name: 'Torchlit',
    },
    {
      id: EMBOLDENED_STATUS,
      name: 'Emboldened',
    },
    { id: MIRED_STATUS, name: 'Mired' },
    { id: FYLGJA_BURST_STATUS, name: 'Fetch' },
    { id: RIME_SHATTER_STATUS, name: 'Rime-bound' },
  ],
  statusHandlers: {
    [GIANT_BLOOD_STATUS]: giantBloodHandler,
    [BURNING_STATUS]: burningHandler,
    ...COTW_DARKNESS_HANDLERS,
    ...COTW_WAVE_TWO_HANDLERS,
  },
  fixedTilePlacements: [
    {
      floor: 3,
      tileId: 'altar_tyr',
      placement: 'middle_room_center',
      requiresChoiceId: 'altar_tyr',
    },
    ...IRON_CLANS_BARROW_PLACEMENTS,
    // Runic spell altars (COTW_MAGIC.altars): one every few floors; four are Hel's, one per sealed corner
    { floor: 4, tileId: 'galdr_altar_tyr', placement: 'middle_room_center' },
    { floor: 7, tileId: 'galdr_altar_hel', placement: 'middle_room_center' },
    { floor: 11, tileId: 'galdr_altar_odin', placement: 'middle_room_center' },
    { floor: 15, tileId: 'galdr_altar_loki', placement: 'middle_room_center' },
    { floor: 19, tileId: 'galdr_altar_hel', placement: 'middle_room_center' },
    { floor: 23, tileId: 'galdr_altar_tyr', placement: 'middle_room_center' },
    { floor: 27, tileId: 'galdr_altar_odin', placement: 'middle_room_center' },
    { floor: 31, tileId: 'galdr_altar_hel', placement: 'middle_room_center' },
    { floor: 35, tileId: 'galdr_altar_loki', placement: 'middle_room_center' },
    { floor: 39, tileId: 'galdr_altar_tyr', placement: 'middle_room_center' },
    { floor: 43, tileId: 'galdr_altar_hel', placement: 'middle_room_center' },
    { floor: 47, tileId: 'galdr_altar_odin', placement: 'middle_room_center' },
    ...ROT_FIXED_TILE_PLACEMENTS,
  ],
  runeOfReturn: {
    attunementNpcId: 'npc-rune-smith',
    trackNames: {
      celerity: 'Channel Celerity',
      weave: 'Steadfast Weave',
      mobility: 'Unbound Casting',
    },
    acquisition: {
      floor: 5,
      vaultId: 'floor5_rune_vault',
    },
    whereaboutsHint: 'an ancient ice vault on Floor 5 guarded by Gálmr the Frost-Warden',
  },
  scriptedVaultPlacements: [
    // Gudrun behind the blank wall, at the end of the drag marks (trailOfTheTaken.ts).
    { floor: TRAIL_FLOOR, vaultId: TRAIL_VAULT_ID, npcs: [GUDRUN] },
    {
      floor: SIPHON_RITUAL_FLOOR,
      vaultId: SIPHON_VAULT_ID,
      npcs: HOSTAGE_VILLAGERS,
    },
    // The pylon that drinks floor 21's light (siphonPylon.ts, tracker 5.4).
    { floor: FLOOR21, vaultId: FLOOR21_PYLON_VAULT_ID },
    // Svartr, the Taproot Matriarch: guaranteed on floor 36 (her fall draws Víðnir's taunt, narrative.ts).
    { floor: 36, vaultId: 'floor36_matriarch_hollow' },
    // The Sun-Chariot Warden and the Hearth-Tear: the end of Act 1, once, on floor 25.
    { floor: CHARIOT_FORGE_FLOOR, vaultId: CHARIOT_FORGE_VAULT_ID },
    // Víðnir and the shed fang: guaranteed on floor 45, not a chance draw from the vault pool.
    { floor: 45, vaultId: 'floor45_fang_vault' },
    // Gloom-Tarr in the Silver Veins' flooded Bile-Sump, its breath darkening floor 30 (bileSump.ts).
    { floor: FLOOR30, vaultId: BILE_SUMP_VAULT_ID },
    // Sköll in the Marrow Ossuary.
    { floor: 47, vaultId: MARROW_OSSUARY_VAULT_ID },
    // Act 1 Campfire Grotto: The Dwarven Hearth Grotto on floor 13
    // Ivalda, the last forge-keeper of the Iron Clans (ironClans.ts), keeps its coals.
    { floor: DWARVEN_HEARTH_FLOOR, vaultId: DWARVEN_HEARTH_VAULT_ID, npcs: [IVALDA] },
    // Act 2 Campfire Grotto: The Heartwood Knothole on floor 37
    { floor: WORLD_BARK_FLOOR, vaultId: WORLD_BARK_VAULT_ID },
    // Act 2 Nornic Reliquaries & Mythic Encounters
    { floor: URDR_POOL_FLOOR, vaultId: URDR_POOL_VAULT_ID },
    { floor: VERDANDI_LOOM_FLOOR, vaultId: VERDANDI_LOOM_VAULT_ID },
    { floor: RATATOSKR_ROOST_FLOOR, vaultId: RATATOSKR_ROOST_VAULT_ID },
    { floor: SKULD_MIRROR_FLOOR, vaultId: SKULD_MIRROR_VAULT_ID },
    ...ROT_SCRIPTED_VAULT_PLACEMENTS,
  ],
  // Townsfolk standing moves shop prices (hostage ritual outcome, story choices).
  roomDecoration: COTW_ROOM_DECORATION,
  floorHazards: COTW_FLOOR_HAZARDS,
  floorLayouts: COTW_FLOOR_LAYOUTS,
  floorSize: COTW_FLOOR_SIZE,
  merchantPricing: COTW_MERCHANT_PRICING,
};

export {
  COTW_MONSTERS,
  COTW_ITEMS,
  COTW_SPELLS,
  COTW_TOWN,
  COTW_QUEST,
  COTW_ATLAS_THEME,
  COTW_STARTER_KIT,
  COTW_AFFINITY_MATRIX,
  COTW_EQUIPMENT_SLOTS,
  COTW_VAULTS,
  COTW_SPRITE_RECIPES,
  COTW_TILES,
  COTW_CHOICES,
  URDR_POOL_VAULT_ID,
  URDR_POOL_FLOOR,
  VERDANDI_LOOM_VAULT_ID,
  VERDANDI_LOOM_FLOOR,
  RATATOSKR_ROOST_VAULT_ID,
  RATATOSKR_ROOST_FLOOR,
  SKULD_MIRROR_VAULT_ID,
  SKULD_MIRROR_FLOOR,
};

