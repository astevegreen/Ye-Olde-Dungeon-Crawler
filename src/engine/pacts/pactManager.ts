import type { GameEngine } from '../engine';
import { getFlag, setFlag } from '../state/worldState';
import { resolveLastFloor } from '../actions/stairs';

export interface RunPactMutatorRules {
  playerMaxHpPercent?: number; // e.g. -0.25 (-25% max HP)
  playerAttackBonus?: number; // e.g. +4
  playerDefenseBonus?: number; // e.g. -2 or -4
  fovRadiusModifier?: number; // e.g. -3
  monsterDensityMultiplier?: number; // e.g. 1.5
  monsterStatMultiplier?: number; // e.g. 1.2
}

export interface RunPactRewardModifiers {
  goldMultiplier: number; // e.g. 2.0 (200% gold)
  xpMultiplier: number; // e.g. 1.75 (175% XP)
  magicFindBonus: number; // e.g. 0.2 (+20% drop chance)
}

export interface RunPactDefinition {
  id: string;
  name: string;
  description: string;
  curseDescription: string;
  rewardDescription: string;
  mutators: RunPactMutatorRules;
  rewards: Partial<RunPactRewardModifiers>;
}

/** The saved world flag that says whether `floor` was made at the pact's density. */
function madeAtDensityFlag(pactId: string, floor: number): string {
  return `pact_density_${pactId}_floor_${floor}`;
}

export class PactManager {
  private registry = new Map<string, RunPactDefinition>();
  private engine?: GameEngine;

  constructor(engine?: GameEngine, pacts?: RunPactDefinition[]) {
    this.engine = engine;
    if (pacts) {
      for (const pact of pacts) {
        this.register(pact);
      }
    }
  }

  public setEngine(engine: GameEngine): void {
    this.engine = engine;
  }

  public register(pact: RunPactDefinition): void {
    this.registry.set(pact.id, pact);
  }

  public getPact(id: string): RunPactDefinition | undefined {
    return this.registry.get(id);
  }

  public getAllPacts(): RunPactDefinition[] {
    return Array.from(this.registry.values());
  }

  public isPactActive(id: string): boolean {
    if (!this.engine?.worldState) return false;
    return getFlag(this.engine.worldState, `pact_active_${id}`);
  }

  public activatePact(id: string): boolean {
    const pact = this.registry.get(id);
    if (!pact) return false;
    if (this.engine?.worldState) {
      this.rememberFloors(pact);
      setFlag(this.engine.worldState, `pact_active_${id}`, true);
      // A pact that lowers max HP takes the excess with it.
      const player = this.engine.player;
      if (player && player.hp > player.maxHp) player.hp = player.maxHp;
      this.engine.log(`[Pact Sealed] ${pact.name}: ${pact.curseDescription}`);
      this.engine.emitDiscovery({
        type: 'pact_sealed',
        text: `Sealed Ancient Pact: ${pact.name}`,
        icon: '📜',
      });
      return true;
    }
    return false;
  }

  public deactivatePact(id: string): boolean {
    const pact = this.registry.get(id);
    if (!pact) return false;
    if (this.engine?.worldState) {
      this.rememberFloors(pact);
      setFlag(this.engine.worldState, `pact_active_${id}`, false);
      this.engine.log(`[Pact Renounced] ${pact.name} has been broken.`);
      return true;
    }
    return false;
  }

  public togglePact(id: string): boolean {
    if (this.isPactActive(id)) {
      return this.deactivatePact(id);
    } else {
      return this.activatePact(id);
    }
  }

  /**
   * Whether the pact changes how many monsters a floor is made with. Such a pact pays only on the
   * floors made at its density: those first entered while it is sealed, never the boss lair.
   */
  public isDensityPact(pact: RunPactDefinition): boolean {
    return (pact.mutators.monsterDensityMultiplier ?? 1) !== 1;
  }

  public getActivePacts(): RunPactDefinition[] {
    return this.getAllPacts().filter((p) => this.isPactActive(p.id));
  }

  /**
   * Before a density pact is sealed or renounced: every floor already made and not yet marked was
   * made with the pact as it stands now, so mark it so. An unmarked floor therefore always reads
   * as the pact stands, which also covers a save from before floors were marked.
   */
  private rememberFloors(pact: RunPactDefinition): void {
    if (!this.engine || !this.isDensityPact(pact)) return;
    const sealed = this.isPactActive(pact.id);
    for (const floor of this.engine.getVisitedFloors()) {
      const flag = madeAtDensityFlag(pact.id, floor);
      if (this.engine.worldState.flags[flag] === undefined) setFlag(this.engine.worldState, flag, sealed);
    }
  }

  /** Whether `floor` was made at this pact's density. The town and the boss lair never are. */
  private madeAtDensity(pact: RunPactDefinition, floor: number): boolean {
    if (!this.engine || !this.isDensityPact(pact) || floor < 1 || floor >= resolveLastFloor(this.engine)) return false;
    return this.engine.worldState.flags[madeAtDensityFlag(pact.id, floor)] ?? this.isPactActive(pact.id);
  }

  /**
   * How many times the ordinary number of monsters `floor` was made with, and so refills to. It
   * is the floor's own: renouncing the pact later does not change it.
   */
  public floorDensity(floor: number): number {
    return this.getAllPacts()
      .filter((pact) => this.madeAtDensity(pact, floor))
      .reduce((density, pact) => density * pact.mutators.monsterDensityMultiplier!, 1);
  }

  public getAggregatedMutators(): RunPactMutatorRules {
    const active = this.getActivePacts();
    const result: RunPactMutatorRules = {
      playerMaxHpPercent: 0,
      playerAttackBonus: 0,
      playerDefenseBonus: 0,
      fovRadiusModifier: 0,
      monsterDensityMultiplier: 1.0,
      monsterStatMultiplier: 1.0,
    };

    for (const pact of active) {
      if (pact.mutators.playerMaxHpPercent) {
        result.playerMaxHpPercent! += pact.mutators.playerMaxHpPercent;
      }
      if (pact.mutators.playerAttackBonus) {
        result.playerAttackBonus! += pact.mutators.playerAttackBonus;
      }
      if (pact.mutators.playerDefenseBonus) {
        result.playerDefenseBonus! += pact.mutators.playerDefenseBonus;
      }
      if (pact.mutators.fovRadiusModifier) {
        result.fovRadiusModifier! += pact.mutators.fovRadiusModifier;
      }
      if (pact.mutators.monsterDensityMultiplier) {
        result.monsterDensityMultiplier! *= pact.mutators.monsterDensityMultiplier;
      }
      if (pact.mutators.monsterStatMultiplier) {
        result.monsterStatMultiplier! *= pact.mutators.monsterStatMultiplier;
      }
    }

    return result;
  }

  /**
   * The sealed pacts' rewards together; given a `floor`, what a kill there pays: a pact that
   * changes density pays only on a floor made at its density, so floor 0 (the town, never so
   * made) gives what is paid everywhere.
   */
  public getAggregatedRewards(floor?: number): RunPactRewardModifiers {
    const active = this.getActivePacts().filter(
      (pact) => floor === undefined || !this.isDensityPact(pact) || this.madeAtDensity(pact, floor)
    );
    let goldMult = 1.0;
    let xpMult = 1.0;
    let magicFind = 0.0;

    for (const pact of active) {
      if (pact.rewards.goldMultiplier) {
        goldMult *= pact.rewards.goldMultiplier;
      }
      if (pact.rewards.xpMultiplier) {
        xpMult *= pact.rewards.xpMultiplier;
      }
      if (pact.rewards.magicFindBonus) {
        magicFind += pact.rewards.magicFindBonus;
      }
    }

    return {
      goldMultiplier: goldMult,
      xpMultiplier: xpMult,
      magicFindBonus: magicFind,
    };
  }
}
