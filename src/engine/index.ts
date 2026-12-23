// Core Types & Manifest
export * from './types';
export * from './types/manifest';
export * from './types/monsterScaling';
export * from './types/engineContext';
export * from './types/choice';
export * from './types/effects';
export * from './types/theme';

// Grid, Map, and Spatial
export * from './grid/tile';
export * from './grid/map';
export * from './spatial/collisionSolver';

// Entities
export * from './entities/entity';
export * from './entities/actor';
export * from './entities/player';
export * from './entities/monster';
export * from './entities/npc';
export * from './entities/companion';

// Actions
export * from './actions/action';
export * from './actions/actionPipeline';
export * from './actions/movement';
export * from './actions/combat';
export * from './combat/attributeScaling';
export * from './items/wornModifiers';
export * from './actions/door';
export * from './actions/wait';
export * from './actions/inventory-actions';
export * from './actions/spell-actions';
export * from './actions/stairs';
export * from './actions/search';
export * from './actions/disarm';
export * from './dungeon/trapSense';
export * from './dungeon/traps';
export * from './actions/autoRest';
export * from './actions/choiceAction';
export * from './actions/identificationActions';
export * from './items/breakCurses';

// Items & Containers
export * from './items/item';
export * from './items/modifiers';
export * from './items/modifierRoller';
export * from './items/container';
export * from './items/itemIndex';
export * from './items/factory';
export * from './items/consumables';
export * from './items/identification';

// Inventory & Encumbrance
export * from './inventory/encumbrance';
export * from './inventory/paperdoll';
export * from './inventory/inventory-manager';

// Scheduler & Engine Core
export * from './scheduler';
export * from './engine';
export * from './events';
export * from './state/worldState';
export * from './commands/commandBus';

// Dungeon Generation & Spawners
export * from './dungeon/prng';
export * from './dungeon/dungeon-generator';
export * from './dungeon/wandering-spawner';
export * from './dungeon/spawner';
export * from './dungeon/lootSpawner';
export * from './dungeon/vaultStamp';

// Field of View
export * from './fov/types';
export * from './fov/shadowcasting';
export * from './fov/fov-manager';
export * from './fov/echolocation';
export * from './fov/sensing';

// Combat, Death, & Physics
export * from './combat/impulse';
export * from './combat/deathResolver';
export * from './combat/mitigationPipeline';
export * from './combat/radialAuraFilter';

// World & Floor Management
export * from './world/floorManager';

// Magic, Spells, and Elements
export * from './magic/types';
export * from './magic/elements';
export * from './magic/spellRegistry';
export * from './magic/spellPipeline';
export { effectiveManaCost, effectiveSpellPower, heroCastPreview } from './magic/castNumbers';
export { castGeometry, castReaches } from './magic/castTrace';
export { pendingBlasts } from './magic/delayedBlast';
export * from './magic/targeting';
export * from './magic/runeOfReturn';
export * from './magic/manaOverflow';
export * from './magic/magicConfig';
export * from './magic/killRites';
export * from './magic/altars';
export { learningStoneCard, learningStoneMarks, learningStoneTarget, ReadLearningStoneAction } from './magic/learningStones';
export type { LearningStoneCard } from './magic/learningStones';
export { spellCatalog } from './magic/spellCatalog';
export type { SpellCatalogEntry } from './magic/spellCatalog';
export { forgedElements, forgedTitle, forgePairKey, grimoireCells, grimoireAxes, isSlotDoubled, pendingStatPicks, slotAdditions, slotStatSteps, spellAt, statPickFor } from './magic/grimoires';
export type { GrimoireSlotRef, GrimoireState } from './magic/grimoires';
export type { ResolvedCast } from './magic/neighbourLending';

// Surfaces & Elemental Reactions
export * from './surfaces/surfaceGrid';
export type { SurfaceBehaviourTable } from './surfaces/surfaceBehaviours';

// Hook Engine
export * from './hooks/hookDispatcher';

// AI, Intent, & Pathfinding
export * from './ai/intent';
export * from './ai/pathfinding';
export * from './pathfinding/astar';
export * from './ai/behaviorTree';
export * from './ai/aiRegistry';
export * from './ai/aiBehaviorRegistry';

// Character & Rolling
export * from './character/types';
export * from './character/characterRoller';

// Inspection
export * from './inspect/types';
export * from './inspect/inspector';

// Status Afflictions
export * from './status/types';
export * from './status/statusManager';
export * from './status/statusHandlers';
export * from './status/statusName';

// Bestiary
export * from './bestiary/monsterDefinitions';

// Stats & Calculations
export * from './stats/attributeCalculator';

// Predicates
export * from './predicates/predicateEvaluator';

// Pacts & Run Mutators
export * from './pacts/pactManager';

// Storage, Serialization, & Migrations
export * from './storage/types';
export * from './storage/serializer';
export * from './storage/migrator';
export * from './storage/compaction';
export * from './storage/profile-manager';
export * from './storage/autosaveManager';
export * from './storage/continueTarget';
export * from './storage/loadResult';
export * from './storage/asyncStore';
export * from './storage/bulkArchive';
export * from './storage/saveTransfer';

// Quest & Game State Progression
export * from './quest/types';
export * from './quest/gameStateManager';
export * from './quest/dungeonArc';
export * from './quest/timedEvents';
export * from './quest/objectives';
export * from './quest/prologue';
export * from './quest/endingNarrative';

// Economy, Merchants, & Services
export * from './economy/types';
export * from './economy/currency';
export * from './economy/merchant';
export * from './economy/services';
export * from './economy/smith';
export * from './economy/lore';

// Town
export * from './town/townMap';

// Hall of Fame & Sharing
export * from './hallOfFame/leaderboard';

// Compendium & Advisory
export * from './compendium/types';
export * from './compendium/compendiumManager';
export * from './compendium/trophies';
export * from './advisory/runAdvisor';


// Run Telemetry & Death Analytics
export * from './analytics/deathEnvelope';

// Debug & Flight Recorder
export * from './debug/types';
export * from './debug/flightRecorder';
export { loadReplayState, replayActionTrail } from './debug/replay';
export * from './storage/safeJson';

// Renown & Meta-Progression
export * from './renown/renownLedger';

// Per-Engine Registries
export * from './registries';
export * from './stairKeys';
