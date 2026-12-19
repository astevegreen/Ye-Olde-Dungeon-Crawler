/**
 * Bug-report replay (ARCHITECTURE.md §2, ADR-0007).
 *
 * `handlePlayerAction` records every player action with its scalar parameters into the
 * flight recorder's trail, after a checkpoint save taken at an action boundary: the
 * first action on an engine, floor entry, every 250 actions, after a dialog choice or a
 * command-bus command that changes state without a player action (a trade, a sort, a
 * split, a pact, a town service, a companion call), after any `engine.diagnostics`
 * call, and before an action that finds the monsters' moves still put off by a dialog. One already due is taken when the replay data is read; it also carries F2 god
 * mode, which no save does. Checkpoint + trail replay deterministically through
 * `loadReplayState()`/`replayActionTrail()`, from F2 or headlessly with
 * `npm run replay:report -- <file>`.
 *
 * Every game input first persists the replay data to browser storage
 * (`src/ui/sessionGuard.ts`) and a clean exit clears it, so a session that hung is
 * offered as a pre-filled report on the next launch. Level-up allocation and
 * mastery-perk picks change state outside both and are not replayed. A dialog choice is
 * kept out of the trail; the checkpoint taken after it carries its outcome. Every action
 * the game issues has a builder below or is monster-only (`replayBuilders.test.ts`).
 */
import type { Action } from '../actions/action';
import type { GameEngine } from '../engine';
import type { GameContentManifest } from '../types/manifest';
import type { CharacterProfile, SaveData } from '../storage/types';
import type { Item, EquipmentSlot } from '../items/item';
import type { WandItem, ScrollItem, PotionItem } from '../items/consumables';
import type { Container } from '../items/container';
import { deserializeGame } from '../storage/serializer';
import { classifyLoadError, migrateForLoad, SaveLoadError, type LoadOutcome } from '../storage/loadResult';
import { CURRENT_SCHEMA_VERSION } from '../storage/migrator';
import { getItemById } from '../items/itemIndex';
import { MovementAction } from '../actions/movement';
import { WaitAction } from '../actions/wait';
import { ClimbStairsAction } from '../actions/stairs';
import { SearchAction } from '../actions/search';
import { RestTurnAction } from '../actions/autoRest';
import { DisarmTrapAction } from '../actions/disarm';
import { OpenDoorAction, CloseDoorAction, SmartCloseDoorAction, BashDoorAction } from '../actions/door';
import {
  PickUpAction,
  DropAction,
  EquipAction,
  UnequipAction,
  QuickLootAction,
  LootFromContainerAction,
  StoreInContainerAction,
  LootAllFromContainerAction,
  isLeftBehind,
} from '../actions/inventory-actions';
import { MeleeAttackAction } from '../actions/combat';
import {
  CastSpellAction,
  ZapWandAction,
  ReadScrollAction,
  DrinkPotionAction,
  PlaceGrimoireSpellAction,
  ForgetSpellAction,
  AcceptSpellOfferAction,
  ClaimForgeOfferAction,
  PickGrimoireStatAction,
} from '../actions/spell-actions';
import { IdentifyAction } from '../actions/identificationActions';
import { PerformAltarRiteAction } from '../magic/altars';
import { ReadLearningStoneAction } from '../magic/learningStones';
import { ChannelRuneOfReturnAction } from '../magic/runeOfReturn';
import { UseCompanionSkillAction } from '../actions/companionSkill';
import type { ReplayCheckpoint, ReplayData, TrailEntry, TrailValue } from './types';

type Params = Record<string, TrailValue>;
type Builder = (engine: GameEngine, p: Params) => Action | null;

const num = (p: Params, k: string): number | undefined => (typeof p[k] === 'number' ? (p[k] as number) : undefined);
const str = (p: Params, k: string): string | undefined => (typeof p[k] === 'string' ? (p[k] as string) : undefined);
const bool = (p: Params, k: string): boolean => p[k] === true;
function item<T extends Item = Item>(p: Params, k: string): T | null {
  const id = str(p, k);
  return id ? ((getItemById(id) as T | undefined) ?? null) : null;
}
/** An item to spend: one on a floor the hero has left, which an old report may name, is refused (§6). */
function spendable<T extends Item>(engine: GameEngine, p: Params, k: string): T | null {
  const it = item<T>(p, k);
  return it && !isLeftBehind(engine, it) ? it : null;
}
/** An item id the entry names that no longer resolves: the replay has diverged. */
const lost = (p: Params, k: string): boolean => str(p, k) !== undefined && item(p, k) === null;

/**
 * How to rebuild each replayable player action from its trail entry (`describeAction`
 * output). An action missing here stops the replay: skipping it would desynchronize
 * everything after it. `replayBuilders.test.ts` fails when a player action has none.
 */
const BUILDERS: Record<string, Builder> = {
  MovementAction: (e, p) => new MovementAction(e.player, num(p, 'dx') ?? 0, num(p, 'dy') ?? 0, bool(p, 'passingThrough')),
  WaitAction: (e) => new WaitAction(e.player),
  ClimbStairsAction: (e) => new ClimbStairsAction(e.player),
  SearchAction: (e, p) => new SearchAction(e.player, e.rng, num(p, 'radius') ?? 2),
  RestTurnAction: (e) => new RestTurnAction(e.player),
  ChannelRuneOfReturnAction: (e) => new ChannelRuneOfReturnAction(e.player),
  UseCompanionSkillAction: (e, p) => {
    const skillId = str(p, 'skillId');
    return skillId ? new UseCompanionSkillAction(e.player, skillId) : null;
  },
  DisarmTrapAction: (e, p) => new DisarmTrapAction(e.player, num(p, 'targetX'), num(p, 'targetY')),
  OpenDoorAction: (e, p) => new OpenDoorAction(e.player, num(p, 'x') ?? 0, num(p, 'y') ?? 0),
  CloseDoorAction: (e, p) => new CloseDoorAction(e.player, num(p, 'x') ?? 0, num(p, 'y') ?? 0),
  BashDoorAction: (e, p) => new BashDoorAction(e.player, num(p, 'x') ?? 0, num(p, 'y') ?? 0),
  SmartCloseDoorAction: (e, p) => {
    const d = p.direction;
    const direction =
      d && typeof d === 'object' && typeof d.dx === 'number' && typeof d.dy === 'number' ? { dx: d.dx, dy: d.dy } : undefined;
    return new SmartCloseDoorAction(e.player, direction);
  },
  PickUpAction: (e, p) => (lost(p, 'itemId') ? null : new PickUpAction(e.player, str(p, 'itemId'), bool(p, 'freeAction'))),
  DropAction: (e, p) => {
    const it = item(p, 'itemId');
    const source = str(p, 'source') === 'paperdoll' ? 'paperdoll' : 'pack';
    return it ? new DropAction(e.player, it, source, str(p, 'slot') as EquipmentSlot | undefined) : null;
  },
  EquipAction: (e, p) => {
    const id = str(p, 'itemId');
    return id && !lost(p, 'itemId') ? new EquipAction(e.player, id, str(p, 'targetSlot') as EquipmentSlot | undefined) : null;
  },
  UnequipAction: (e, p) => {
    const slot = str(p, 'slot');
    return slot ? new UnequipAction(e.player, slot as EquipmentSlot) : null;
  },
  QuickLootAction: (e) => new QuickLootAction(e.player),
  LootFromContainerAction: (e, p) => {
    const c = item<Container>(p, 'containerId');
    const it = item(p, 'itemId');
    return c && it ? new LootFromContainerAction(e.player, c, it) : null;
  },
  StoreInContainerAction: (e, p) => {
    const c = item<Container>(p, 'containerId');
    const it = item(p, 'itemId');
    return c && it ? new StoreInContainerAction(e.player, c, it) : null;
  },
  LootAllFromContainerAction: (e, p) => {
    const c = item<Container>(p, 'containerId');
    return c ? new LootAllFromContainerAction(e.player, c) : null;
  },
  MeleeAttackAction: (e, p) => {
    const id = str(p, 'defenderId');
    const defender = id ? e.map.getEntityById(id) : null;
    return defender
      ? new MeleeAttackAction(e.player, defender, { followUp: bool(p, 'followUp'), damageShare: num(p, 'damageShare') })
      : null;
  },
  CastSpellAction: (e, p) => {
    const spellId = str(p, 'spellId');
    return spellId
      ? new CastSpellAction(
          e.player,
          spellId,
          num(p, 'targetX') ?? e.player.x,
          num(p, 'targetY') ?? e.player.y,
          str(p, 'itemTargetId'),
          bool(p, 'freeCast')
        )
      : null;
  },
  PlaceGrimoireSpellAction: (e, p) => {
    const spellId = str(p, 'spellId');
    const grimoireId = str(p, 'grimoireId');
    const x = num(p, 'x');
    const y = num(p, 'y');
    return spellId && grimoireId && x !== undefined && y !== undefined
      ? new PlaceGrimoireSpellAction(e.player, spellId, grimoireId, x, y)
      : null;
  },
  AcceptSpellOfferAction: (e, p) => {
    const spellId = str(p, 'spellId');
    return spellId ? new AcceptSpellOfferAction(e.player, spellId) : null;
  },
  ClaimForgeOfferAction: (e, p) => {
    const offerIndex = num(p, 'offerIndex');
    const spellId = str(p, 'spellId');
    const element = str(p, 'element');
    return offerIndex !== undefined && spellId && element ? new ClaimForgeOfferAction(e.player, offerIndex, spellId, element) : null;
  },
  ForgetSpellAction: (e, p) => {
    const spellId = str(p, 'spellId');
    return spellId ? new ForgetSpellAction(e.player, spellId) : null;
  },
  PickGrimoireStatAction: (e, p) => {
    const grimoireId = str(p, 'grimoireId');
    const axis = str(p, 'axis');
    const statId = str(p, 'statId');
    return grimoireId && statId && (axis === 'x' || axis === 'y') ? new PickGrimoireStatAction(e.player, grimoireId, axis, statId) : null;
  },
  // No spell id is the shard's rune.
  ReadLearningStoneAction: (e, p) => new ReadLearningStoneAction(e.player, str(p, 'spellId') ?? null),
  PerformAltarRiteAction: (e, p) => {
    const altarId = str(p, 'altarId');
    const offeringId = str(p, 'offeringId');
    const offeringKind = str(p, 'offeringKind');
    const s = p.slot as { grimoireId?: unknown; x?: unknown; y?: unknown } | undefined;
    const slot = s && typeof s.grimoireId === 'string' && typeof s.x === 'number' && typeof s.y === 'number' ? { grimoireId: s.grimoireId, x: s.x, y: s.y } : undefined;
    const r = p.restat as Record<string, unknown> | undefined;
    const statOf = (axis: 'x' | 'y') => (typeof r?.[axis] === 'string' ? (r[axis] as string) : undefined);
    const restat = r && typeof r.grimoireId === 'string' ? { grimoireId: r.grimoireId, stats: { x: statOf('x'), y: statOf('y') } } : undefined;
    const kind = offeringKind === 'spell' || offeringKind === 'essence' ? offeringKind : undefined;
    return altarId
      ? new PerformAltarRiteAction(e.player, altarId, num(p, 'x') ?? 0, num(p, 'y') ?? 0, {
          offeringKind: kind,
          offeringId,
          slot,
          targetSpellId: str(p, 'targetSpellId'),
          restat,
        })
      : null;
  },
  ZapWandAction: (e, p) => {
    const wand = spendable<WandItem>(e, p, 'wandId');
    return wand ? new ZapWandAction(e.player, wand, num(p, 'targetX') ?? 0, num(p, 'targetY') ?? 0) : null;
  },
  ReadScrollAction: (e, p) => {
    const scroll = spendable<ScrollItem>(e, p, 'scrollId');
    return scroll
      ? new ReadScrollAction(e.player, scroll, num(p, 'targetX') ?? 0, num(p, 'targetY') ?? 0, str(p, 'itemTargetId'))
      : null;
  },
  DrinkPotionAction: (e, p) => {
    const potion = spendable<PotionItem>(e, p, 'potionId');
    return potion ? new DrinkPotionAction(e.player, potion) : null;
  },
  IdentifyAction: (e, p) => {
    const id = str(p, 'itemOrId') ?? str(p, 'itemOrIdId');
    return id ? new IdentifyAction(e.player, id) : null;
  },
};

/** Rebuilds a trail entry as an action for `engine`, or null if it can't be. */
export function rebuildAction(engine: GameEngine, entry: TrailEntry): Action | null {
  const build = BUILDERS[entry.action];
  return build ? build(engine, entry.params) : null;
}

export interface ReplayResult {
  replayed: number;
  total: number;
  /** Set when the replay stopped early; everything from this entry on was not replayed. */
  stoppedAt?: { seq: number; action: string; reason: string };
}

/**
 * Replays a trail through `handlePlayerAction`, in order. Stops at the first entry it
 * can't rebuild, since every later action would then run against the wrong state.
 */
export function replayActionTrail(engine: GameEngine, trail: readonly TrailEntry[]): ReplayResult {
  let replayed = 0;
  for (const entry of trail) {
    // Actions after the hero's death are recorded too; handlePlayerAction ignores them
    // in both the original run and this one, so they replay as no-ops.
    const action = rebuildAction(engine, entry);
    if (!action) {
      const reason = BUILDERS[entry.action]
        ? 'an item or entity it names is gone, or on a floor the hero has left (the replay has diverged)'
        : 'no replay builder for this action type (add one in src/engine/debug/replay.ts)';
      return { replayed, total: trail.length, stoppedAt: { seq: entry.seq, action: entry.action, reason } };
    }
    engine.handlePlayerAction(action);
    replayed++;
  }
  return { replayed, total: trail.length };
}

export type ReplaySource = 'replay-checkpoint' | 'state-snapshot' | 'save';

export interface LoadedReplayState {
  engine: GameEngine;
  profile: CharacterProfile;
  source: ReplaySource;
  /** The actions to replay onto `engine`; empty unless `source` is `replay-checkpoint`. */
  trail: TrailEntry[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function isReplayData(value: unknown): value is ReplayData {
  const r = asRecord(value);
  return !!r && !!asRecord(r.checkpoint) && Array.isArray(r.trail) && !!asRecord(asRecord(r.checkpoint)?.save);
}

function isSaveLike(value: unknown): boolean {
  const r = asRecord(value);
  return !!r && !!asRecord(r.player) && !!asRecord(r.map);
}

/** Every JSON value in `text`: the whole text, or each ```json fenced block of a Markdown report. */
function parseCandidates(text: string): unknown[] {
  const trimmed = text.trim();
  try {
    return [JSON.parse(trimmed)];
  } catch {
    const out: unknown[] = [];
    for (const match of trimmed.matchAll(/```json\s*\n([\s\S]*?)\n```/g)) {
      try {
        out.push(JSON.parse(match[1]));
      } catch {
        // not JSON; keep looking
      }
    }
    return out;
  }
}

interface Payload {
  source: ReplaySource;
  save: unknown;
  trail: TrailEntry[];
  godMode?: boolean;
  /** Set for replay data: the checkpoint declares the format its save was written in. */
  checkpoint?: ReplayCheckpoint;
}

/** Finds the most replayable payload: replay data first, then a snapshot, then a save. */
function pickPayload(candidates: unknown[]): Payload | null {
  for (const c of candidates) {
    const r = asRecord(c);
    const replay = isReplayData(c) ? c : isReplayData(asRecord(r?.reproduction)?.replay) ? (asRecord(r?.reproduction)?.replay as ReplayData) : null;
    if (replay) {
      const { checkpoint } = replay;
      return { source: 'replay-checkpoint', save: checkpoint.save, trail: replay.trail, godMode: checkpoint.godMode === true, checkpoint };
    }
  }
  for (const c of candidates) {
    const snapshot = asRecord(c)?.stateSnapshot;
    if (isSaveLike(snapshot) || isSaveLike(asRecord(snapshot)?.data)) return { source: 'state-snapshot', save: snapshot, trail: [] };
  }
  for (const c of candidates) {
    const r = asRecord(c);
    if (isSaveLike(c) || (typeof r?.schemaVersion === 'number' && isSaveLike(r.data))) {
      return { source: 'save', save: c, trail: [] };
    }
  }
  return null;
}

/**
 * A checkpoint's save in an envelope of the format it declares, so `migrateForLoad` gates it
 * like any stored save (§5): below the floor or newer than this engine, it is refused, never
 * decoded as this build's format. A checkpoint that declares none predates the stamp.
 */
function checkpointEnvelope(checkpoint: ReplayCheckpoint, manifest?: GameContentManifest): Record<string, unknown> {
  if (!('schemaVersion' in checkpoint)) {
    throw new SaveLoadError(
      'migration-failed',
      `The replay checkpoint names no save format: it was made by a build older than this one (format ${CURRENT_SCHEMA_VERSION}).`
    );
  }
  return { schemaVersion: checkpoint.schemaVersion, contentManifestId: manifest?.id ?? '', timestamp: 0, data: checkpoint.save };
}

/**
 * A report-time snapshot or a save file, gated like a checkpoint: it loads only in an envelope
 * that names its format. A bare save names none (a report from a build before the stamp), so it
 * is refused rather than decoded as this build's format.
 */
function saveEnvelope(save: unknown): Record<string, unknown> {
  const envelope = asRecord(save);
  if (envelope && 'schemaVersion' in envelope && isSaveLike(envelope.data)) return envelope;
  throw new SaveLoadError(
    'migration-failed',
    `The save names no save format: it was made by a build older than this one (format ${CURRENT_SCHEMA_VERSION}).`
  );
}

/**
 * Loads the game a bug report describes, from a diagnostic package (.json), a copied
 * Markdown report, a bare replay block, or a save file. A replay checkpoint wins over
 * the report-time snapshot, since checkpoint + trail reproduces how the state was
 * reached. The caller replays `trail` (see `replayActionTrail`) if it wants to. A checkpoint
 * from another save format is refused with its `LoadFailure` reason, as a stored save is.
 */
export function loadReplayState(text: string, manifest?: GameContentManifest): LoadOutcome<LoadedReplayState> {
  const payload = pickPayload(parseCandidates(text));
  if (!payload) {
    return {
      ok: false,
      reason: 'corrupt',
      message: 'No replay data, state snapshot, or save was found in that text.',
    };
  }
  try {
    const envelope = payload.checkpoint ? checkpointEnvelope(payload.checkpoint, manifest) : saveEnvelope(payload.save);
    const saveData = migrateForLoad(envelope).data as SaveData;
    const { engine, profile } = deserializeGame(saveData, manifest);
    // A loaded hero is topped up to a full turn. A checkpoint taken while a dialog had put the
    // monsters' moves off holds less, and those moves come before the hero's next action.
    const saved = Number(saveData.player?.energy);
    if (payload.checkpoint && Number.isFinite(saved) && saved < engine.player.energy) engine.player.energy = saved;
    // God mode is no part of a save; the checkpoint carries it, or the replayed hero is mortal.
    if (payload.godMode) engine.player.isInvulnerable = true;
    return { ok: true, value: { engine, profile, source: payload.source, trail: payload.trail } };
  } catch (err) {
    return classifyLoadError(err);
  }
}
