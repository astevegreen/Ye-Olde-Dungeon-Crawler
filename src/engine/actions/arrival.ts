import type { GameEngine } from '../engine';
import type { Player } from '../entities/player';
import { offerProgressChoices } from './progressOffer';
import { meetTile, meetTileAfterHold } from './tileMeeting';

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
 * Only a step enters the portal: a landing comes in the middle of a spell or a blow, which must
 * not go on in town.
 */
function meetTileUnder(engine: GameEngine, hero: Player, held: boolean, stepped: boolean): boolean {
  const tile = engine.map.getTile(hero.x, hero.y);
  const handlerId = tile?.interactionHandlerId ?? tile?.type;
  if (handlerId === 'stairs_down' || tile?.isStairsDown) {
    engine.log("You stand upon stairs leading down. Press '>' or [Enter] to descend.");
  } else if (handlerId === 'stairs_up' || tile?.isStairsUp) {
    engine.log("You stand upon stairs leading up. Press '>' or [Enter] to ascend.");
  } else if (handlerId === 'quest_victory_portal') {
    if (stepped) enterVictoryPortal(engine);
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
 * now. The tile speaks first, then the progress choices, one window at most.
 */
export function arrive(engine: GameEngine, hero: Player, stepped: boolean): void {
  const held = hero.statusManager.isHeld();
  const choiceOpened = meetTileUnder(engine, hero, held, stepped);
  // A held hero is offered progress choices on the next step.
  if (!held) offerProgressChoices(engine, hero, choiceOpened);
}
