import type { GameEngine } from '../engine';
import type { Player } from '../entities/player';
import { offerProgressChoices } from './progressOffer';
import { choiceWindowOpen, meetTile, meetTileAfterHold } from './tileMeeting';
import { enterClimbsStairs } from '../stairKeys';

/** The portal ends the run the way the fight did: whichever ending is eligible here. */
function enterVictoryPortal(engine: GameEngine): void {
  engine.log('*** You step into the shimmering victory portal! ***');
  const endingId = engine.gameState?.checkVictoryEligible(engine);
  engine.gameState?.triggerVictory(engine, undefined, endingId === 'default' ? undefined : endingId);
  const returnPos = engine.manifest?.quest?.townReturnPosition ?? engine.manifest?.town?.playerSpawn ?? { x: 5, y: 5 };
  engine.changeFloor(0, returnPos);
}

/**
 * What the tile under the hero offers: stairs, the victory portal, else a stone, an altar or a
 * choice. True when it opened a choice. A held hero is asked nothing: see `meetTileAfterHold`.
 * Only a step enters the portal, a fling at its end included: any other landing comes in the
 * middle of a spell or a blow, which must not go on in town.
 */
function meetTileUnder(engine: GameEngine, hero: Player, held: boolean, stepped: boolean, quiet: boolean): boolean {
  const tile = engine.map.getTile(hero.x, hero.y);
  const handlerId = tile?.interactionHandlerId ?? tile?.type;
  if (handlerId === 'stairs_down' || tile?.isStairsDown) {
    engine.log(`You stand upon stairs leading down. Press '>'${enterClimbsStairs(engine) ? ' or [Enter]' : ''} to descend.`);
  } else if (handlerId === 'stairs_up' || tile?.isStairsUp) {
    engine.log(`You stand upon stairs leading up. Press '>'${enterClimbsStairs(engine) ? ' or [Enter]' : ''} to ascend.`);
  } else if (handlerId === 'quest_victory_portal') {
    if (stepped) enterVictoryPortal(engine);
  } else if (quiet) {
    // A window already waits: the tile is not met again until the hero steps onto it.
  } else if (held) {
    meetTileAfterHold(hero);
  } else {
    return meetTile(engine, hero);
  }
  return false;
}

/**
 * The hero has come to rest, however: a step (and the ice slide or fling it set off), or a
 * landing (`setDown`: a blink, a teleport, a swap, a rune's exit). Reads where the hero stands
 * now. The tile speaks first, then the progress choices: one window at most, and none while one
 * already waits (a slip aside in the monsters' turn, a surge's throw after a blink), which a
 * second would replace.
 */
export function arrive(engine: GameEngine, hero: Player, stepped: boolean): void {
  const held = hero.statusManager.isHeld();
  const quiet = choiceWindowOpen(engine);
  const choiceOpened = meetTileUnder(engine, hero, held, stepped, quiet);
  // A held hero is offered progress choices on the next step.
  if (!held && !quiet) offerProgressChoices(engine, hero, choiceOpened);
}
