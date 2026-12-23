import type { TrapType } from '../types/manifest';
import type { Entity } from '../entities/entity';
import type { GameEngine } from '../engine';
import { Player } from '../entities/player';
import { Monster } from '../entities/monster';
import { harm } from '../combat/deathResolver';
import { TILES } from '../grid/tile';
import { wearsFlag } from '../items/wornModifiers';
import { SpawnSiteFilter } from './spawnSites';
import { CombatLogger } from '../logging/combatLogger';
import { setDown } from './landing';
import { trapDodgeChance } from './trapSense';

export interface TrapOptions {
  id: string;
  definitionId?: string;
  type: TrapType;
  x: number;
  y: number;
  revealed?: boolean;
  triggered?: boolean;
  disarmed?: boolean;
  damage?: number;
  concealment?: number;
  disarmDifficulty?: number;
  customMessage?: string;
}

/**
 * Mutable runtime instance of a dungeon trap.
 * References an immutable definition ID, strictly maintaining Definition vs. Instance separation.
 */
export class TrapInstance {
  public readonly id: string;
  public readonly definitionId: string;
  public readonly type: TrapType;
  public x: number;
  public y: number;
  public revealed: boolean;
  public triggered: boolean = false;
  public disarmed: boolean = false;
  public damage: number;
  public concealment: number;
  public disarmDifficulty: number;
  public customMessage?: string;

  constructor(options: TrapOptions) {
    this.id = options.id;
    this.definitionId = options.definitionId ?? options.type;
    this.type = options.type;
    this.x = options.x;
    this.y = options.y;
    this.revealed = options.revealed ?? false;
    this.triggered = options.triggered ?? false;
    this.disarmed = options.disarmed ?? false;
    this.concealment = options.concealment ?? 14;
    this.disarmDifficulty = options.disarmDifficulty ?? 14;
    this.customMessage = options.customMessage;

    switch (options.type) {
      case 'pit':
        this.damage = options.damage ?? 10;
        break;
      case 'arrow':
        this.damage = options.damage ?? 8;
        break;
      case 'teleport':
      case 'alarm':
      default:
        this.damage = options.damage ?? 0;
        break;
    }
  }

  /**
   * Triggers trap when stepped on. Only a trap the hero springs or sees sprung is logged and
   * revealed: a line, or a trap on the map, from out of sight would tell the player a trap and a
   * monster are there (trap review T2). One sprung unseen stays hidden until found.
   */
  public trigger(entity: Entity, engine: GameEngine): string {
    if (this.disarmed) {
      return `The disabled ${this.type} trap clicks harmlessly under ${entity.name}.`;
    }
    const known = this.revealed;
    const seen = CombatLogger.isVisibleToPlayer(engine, entity);
    const tell = (message: string) => {
      if (seen) engine.log(message);
    };
    if (seen) {
      this.revealed = true;
      if (engine.map.getTile(this.x, this.y)?.type !== 'trap') engine.map.setTile(this.x, this.y, TILES.TRAP);
    }
    // Trap-Dancer: the trap never springs under the bearer, which sees it for what it is.
    if (wearsFlag(entity, 'trapImmune')) {
      const message = `${entity.name} dances lightly over a ${this.type} trap.`;
      tell(message);
      return message;
    }
    // A nimble hero may leap clear (Dexterity). An alarm's tripwire still sounds.
    if (entity instanceof Player && this.type !== 'alarm' && engine.prng.next() < trapDodgeChance(entity)) {
      this.revealed = true;
      if (engine.map.getTile(this.x, this.y)?.type !== 'trap') engine.map.setTile(this.x, this.y, TILES.TRAP);
      const message = `${entity.name} leaps clear as the ${this.type} trap springs!`;
      engine.log(message);
      return message;
    }

    this.triggered = true;

    let message = '';

    switch (this.type) {
      // A trap kills whatever springs it, hero or creature: the death resolves either way.
      case 'pit': {
        const actualDmg = this.damage;
        message =
          this.customMessage ??
          `${known ? 'The' : 'A hidden'} pit trap opens beneath ${entity.name}'s feet! ${entity.name} takes ${actualDmg} damage!`;
        harm(engine, entity, actualDmg, 'a pit trap', { line: seen ? () => message : undefined });
        break;
      }

      case 'arrow': {
        const actualDmg = this.damage;
        message =
          this.customMessage ??
          `A pressure plate clicks! A dart springs from the wall hitting ${entity.name} for ${actualDmg} damage!`;
        harm(engine, entity, actualDmg, 'a dart trap', { line: seen ? () => message : undefined });
        break;
      }

      case 'teleport': {
        // A random free tile the mover could walk to from the trap without a secret door:
        // never a sealed vault cage, a chasm island or a secret cache, where it could not
        // walk out again (a hero there is stuck), never a staircase, and never another armed
        // rune, which would carry it on without end.
        const { map } = engine;
        const armedRune = (x: number, y: number) => {
          const trap = map.getTrapAt(x, y);
          return trap?.type === 'teleport' && !trap.disarmed;
        };
        const validCoords = new SpawnSiteFilter(map, { anchor: { x: this.x, y: this.y }, minDistance: 1 })
          .sites()
          .filter((p) => !armedRune(p.x, p.y));
        const carried = validCoords.length > 0;

        if (carried) {
          const dest = engine.prng.choice(validCoords);
          map.moveEntity(entity, dest.x, dest.y);
          if (entity instanceof Player) {
            engine.updateFov();
          }
          message =
            this.customMessage ??
            `A teleport glyph flares violently! ${entity.name} vanishes and reappears elsewhere in the dungeon!`;
        } else {
          message = `A teleport glyph sparkles feebly, but the air remains stable.`;
        }
        tell(message);
        // Told first: what waits where it comes down happens after the vanishing.
        if (carried) setDown(engine, entity);
        break;
      }

      case 'alarm': {
        let awakened = 0;
        for (const ent of engine.map.getAllEntities()) {
          if (ent instanceof Monster && ent.faction === 'hostile') {
            if (ent.aiState === 'sleeping') awakened++;
            ent.alert();
          }
        }
        message =
          this.customMessage ??
          `An alarm tripwire snaps! A shrill brass horn echoes through the dungeon (${awakened} monsters alert)!`;
        tell(message);
        break;
      }
    }

    return message;
  }

  /** The chance, 0 to 1, that `player` disarms the trap: the odds of `disarm`'s roll. */
  public disarmChance(player: Player): number {
    const lowest = this.disarmDifficulty - Math.floor(player.dexterity / 3);
    return Math.min(1, Math.max(0, (21 - lowest) / 20));
  }

  /**
   * Attempts to disarm the trap by the player.
   */
  public disarm(player: Player, engine: GameEngine): { success: boolean; message: string } {
    if (this.disarmed) {
      return { success: true, message: 'This trap is already disarmed.' };
    }

    // A Dexterity roll: steady hands jam the trigger.
    const d20 = engine.prng.nextInt(1, 20);
    const roll = d20 + Math.floor(player.dexterity / 3);
    if (roll >= this.disarmDifficulty) {
      this.disarmed = true;
      this.revealed = true;
      const msg = `You carefully jam the trigger mechanism of the ${this.type} trap. It is now safely disarmed!`;
      engine.log(msg);
      return { success: true, message: msg };
    } else {
      // Failed attempt triggers the trap. Said first, or the trap's own line reads as a second trap.
      engine.log(`Your tools slip on the ${this.type} trap!`);
      const triggerMsg = this.trigger(player, engine);
      return {
        success: false,
        message: `Your tools slip! ${triggerMsg}`,
      };
    }
  }
}
